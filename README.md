# MCP Chat Bridge

A standalone, generic chat backend that connects any frontend to any MCP server via Anthropic Claude.

## How it works

```text
Any frontend app
       ↓
  Chat Widget
       ↓
MCP Chat Bridge
       ↓
  Anthropic Claude
       ↓
  MCP Server (registered)
       ↓
  App's backend API
```

The bridge is **MCP-server-agnostic**. You register MCP servers in the bridge, and the frontend just says which one to use.

## Features

- Generic `/api/chat` endpoint — any frontend can use it
- MCP server registry via environment variables
- Per-request user token passing (e.g. JWT)
- Health check and MCP server listing endpoints
- Runs locally as Express or deploys as AWS Lambda

## Quick start (local)

```bash
npm install
cp .env.example .env
# Edit .env and set ANTHROPIC_API_KEY + MCP_SERVER_* entries
npm start
```

The server runs on `http://localhost:4001`.

## Registering an MCP server

Add a JSON blob to `.env` using the prefix `MCP_SERVER_`:

```bash
MCP_SERVER_LAND_FINANCE='{
  "name": "Land Finance",
  "description": "Land development finance app",
  "command": "node",
  "args": ["/path/to/land-finance-app/mcp-server/src/index.js"],
  "env": { "LAND_FINANCE_API_ENDPOINT": "http://localhost:4000" },
  "userTokenEnvVar": "LAND_FINANCE_API_TOKEN"
}'
```

Fields:
- `command` / `args`: how to spawn the MCP server (stdio)
- `env`: environment variables passed to the MCP server
- `userTokenEnvVar`: the env var name where the frontend's user token should be injected

## Calling the bridge

```bash
curl -X POST http://localhost:4001/api/chat \
  -H "Content-Type: application/json" \
  -d '{
    "mcpServerId": "land_finance",
    "userToken": "eyJhbG...",
    "messages": [{ "role": "user", "content": "List all communities" }]
  }'
```

## Deploy to AWS Lambda

```bash
npm install
sam build
sam deploy --guided
```

Pass the Anthropic API key during deploy. After deploy, add MCP server entries via the Lambda environment variables in the AWS console.

## Frontend integration

Embed the chat widget and point it at the bridge:

```jsx
<ChatWidget
  chatApiEndpoint="https://your-api-gateway-url.amazonaws.com/prod"
  mcpServerId="land_finance"
  getUserToken={() => localStorage.getItem('token')}
/>
```

## Project structure

```
mcp-chat-bridge/
├── src/
│   ├── server.js        # Express server (local dev)
│   ├── lambda.js        # AWS Lambda handler
│   ├── chat-engine.js   # Anthropic + MCP orchestration
│   └── mcp-registry.js  # MCP server registry
├── template.yaml        # AWS SAM / CloudFormation
├── .env.example         # Local env template
└── package.json
```

## Security notes

- The Anthropic API key is server-side only.
- The MCP server registry is server-side only.
- The frontend sends the end-user token per request, so MCP server actions are scoped to that user.
- For untrusted/public use, rely on the registry model (not client-provided command configs).
