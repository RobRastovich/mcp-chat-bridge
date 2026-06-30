# MCP Chat Bridge — Architecture & Integration Guide

## Overview

MCP Chat Bridge is a serverless backend that connects any frontend to any number of MCP (Model Context Protocol) servers via Anthropic Claude. It acts as a stateless relay: the frontend sends a conversation, the bridge spawns the appropriate MCP server, Claude orchestrates tool calls against it, and the final response is returned.

```
Frontend App
     │
     │  POST /api/chat
     │  { mcpServerId, userToken, messages }
     ▼
API Gateway (mwoadamzw3)
     │
     ▼
Lambda: mcp-chat-bridge          (512 MB, 120s timeout)
     │
     ├── MCP Registry             reads MCP_SERVER_* env vars
     │
     ├── spawn child process      node mcp-servers/<name>/src/index.js
     │       │  stdio transport
     │       ▼
     │   MCP Server               lists tools, handles tool calls
     │       │  HTTP + Bearer token
     │       ▼
     │   Backend API              your app's REST API
     │
     └── Anthropic Claude API     orchestrates tool calls, produces reply
```

---

## Infrastructure

| Resource | Value |
|---|---|
| API Gateway | `https://mwoadamzw3.execute-api.us-west-2.amazonaws.com/Prod` |
| Lambda Function | `mcp-chat-bridge-McpChatBridgeFunction-gUsyv2EFgdUc` |
| Region | `us-west-2` |
| Runtime | Node.js 20.x |
| Memory | 512 MB |
| Timeout | 120 seconds |
| IaC | AWS SAM (`template.yaml`) |

### Why 512 MB?

The Lambda spawns two Node.js processes: the bridge itself and the MCP server child process. At 128 MB the combined memory pressure caused severe slowdown, pushing total request time beyond API Gateway's hard 29-second limit. At 512 MB the full round-trip (cold start + MCP connect + API call + Claude) completes in ~7 seconds.

---

## Request Lifecycle

1. **Frontend** sends `POST /api/chat` with:
   ```json
   {
     "mcpServerId": "land_finance",
     "userToken": "<jwt>",
     "messages": [{ "role": "user", "content": "List all communities" }]
   }
   ```

2. **Lambda handler** (`src/lambda.js`) receives the request via `serverless-http`.

3. **MCP Registry** (`src/mcp-registry.js`) looks up `mcpServerId` in the registry built from `MCP_SERVER_*` environment variables.

4. **Chat Engine** (`src/chat-engine.js`) spawns the MCP server as a stdio child process, injecting:
   - The env vars defined in the registry config's `env` field
   - The `userToken` into the env var named by `userTokenEnvVar`

5. **MCP Server** starts, connects via stdio, and exposes its tools to the bridge via `client.listTools()`.

6. **Claude** (`claude-sonnet-4-5-20250929`) receives the messages and tool list. It decides which tools to call, calls them via `mcpClient.callTool()`, and loops until it produces a final text response (max 10 iterations).

7. **Response** `{ role: "assistant", content: "..." }` is returned to the frontend.

8. **MCP server process** is closed after each request. The bridge is fully stateless — no session state is maintained between requests.

---

## MCP Server Registry

MCP servers are registered via environment variables on the Lambda. Each variable follows the pattern:

```
MCP_SERVER_<ID>=<JSON config>
```

The `<ID>` (uppercased) becomes the `mcpServerId` that frontends reference (lowercased). For example, `MCP_SERVER_LAND_FINANCE` registers the server with id `land_finance`.

### Config Schema

```json
{
  "name": "Human-readable name",
  "description": "What this server does",
  "command": "node",
  "args": ["relative/path/to/mcp-server/src/index.js"],
  "env": {
    "MY_API_ENDPOINT": "https://api.example.com"
  },
  "userTokenEnvVar": "MY_API_TOKEN"
}
```

| Field | Required | Description |
|---|---|---|
| `name` | Yes | Display name shown by `/api/mcp-servers` |
| `description` | No | Human description |
| `command` | Yes | Executable to spawn (`node`, `python3`, etc.) |
| `args` | Yes | Arguments to the command — use paths relative to the Lambda package root |
| `env` | No | Static env vars passed to the child process |
| `userTokenEnvVar` | No | The env var name that receives the per-request `userToken` from the frontend |

### Current Registered Servers

| ID | Name | Backend |
|---|---|---|
| `land_finance` | Land Finance | `https://lpu3ijs3si.execute-api.us-west-2.amazonaws.com/prod` |

---

## Adding a New MCP Server

### Step 1: Build the MCP Server

Create a stdio MCP server using the `@modelcontextprotocol/sdk` package. Place it in this repo under:

```
mcp-servers/<your-server-name>/
├── package.json
└── src/
    └── index.js
```

The server must:
- Use `StdioServerTransport` from `@modelcontextprotocol/sdk/server/stdio.js`
- Read its backend API URL and auth token from environment variables
- Export tools via `server.tool(...)`

See `mcp-servers/land-finance/src/index.js` as a reference implementation.

### Step 2: Add Dependencies to Root `package.json`

The MCP server shares the root Lambda package. Any npm packages it needs that aren't already in `package.json` must be added:

```bash
# From the repo root
npm install <package-name>
```

Common dependencies already available: `@modelcontextprotocol/sdk`, `zod`.

### Step 3: Register in `template.yaml`

Add a SAM parameter for any new config values (API endpoint, etc.) and add the `MCP_SERVER_*` env var:

```yaml
Parameters:
  MyAppApiEndpoint:
    Type: String
    Description: My App API endpoint URL
    Default: https://your-api.execute-api.us-west-2.amazonaws.com/prod

Resources:
  McpChatBridgeFunction:
    ...
    Environment:
      Variables:
        ...
        MCP_SERVER_MY_APP: !Sub >-
          {"name":"My App","description":"...","command":"node",
          "args":["mcp-servers/my-app/src/index.js"],
          "env":{"MY_APP_API_ENDPOINT":"${MyAppApiEndpoint}"},
          "userTokenEnvVar":"MY_APP_API_TOKEN"}
```

### Step 4: Register in `samconfig.toml`

Add the parameter override so it's pinned on deploy:

```toml
parameter_overrides = "... MyAppApiEndpoint=\"https://your-api.example.com/prod\""
```

### Step 5: Deploy

```bash
sam build && sam deploy
```

Verify registration:

```bash
curl https://mwoadamzw3.execute-api.us-west-2.amazonaws.com/Prod/health
# → { "mcp_servers": ["land_finance", "my_app"] }
```

### Step 6: Use in the Frontend

```js
fetch('https://mwoadamzw3.execute-api.us-west-2.amazonaws.com/Prod/api/chat', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    mcpServerId: 'my_app',
    userToken: localStorage.getItem('token'),
    messages: [{ role: 'user', content: 'Hello' }],
  }),
});
```

---

## API Reference

### `GET /health`

Returns bridge status and registered MCP server IDs.

```json
{
  "status": "ok",
  "anthropic_configured": true,
  "mcp_servers": ["land_finance"]
}
```

### `GET /api/mcp-servers`

Returns full registry listing.

```json
{
  "servers": [
    { "id": "land_finance", "name": "Land Finance", "description": "..." }
  ]
}
```

### `POST /api/chat`

Main chat endpoint.

**Request:**
```json
{
  "mcpServerId": "land_finance",
  "userToken": "<optional jwt>",
  "systemPrompt": "<optional override>",
  "messages": [
    { "role": "user", "content": "List all communities" }
  ]
}
```

**Response:**
```json
{
  "role": "assistant",
  "content": "Here are the communities: ..."
}
```

The `messages` array must be the **full conversation history** on every request — the bridge is stateless.

---

## Security Notes

- The Anthropic API key is server-side only, never exposed to the frontend.
- The MCP server registry is server-side only. Frontends can only reference servers by ID, not configure them.
- `userToken` is forwarded to the MCP server as an env var (e.g. `LAND_FINANCE_API_TOKEN`), scoping all tool calls to that user's permissions in the backend.
- For public-facing deployments, consider adding an API Gateway usage plan or Cognito authorizer to the bridge endpoints.
- The JWT_SECRET for the Land Finance backend must be kept in sync between the backend Lambda and the issuing auth service.
