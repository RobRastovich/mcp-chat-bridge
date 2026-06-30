# MCP Server Sync Workflow

## Overview

MCP servers live in their own application repos (e.g. `land-finance-app/mcp-server`) and are **bundled into this repo** for deployment to Lambda. The sync script keeps the bundled copies up to date whenever the source changes.

---

## Scripts

| Command | What it does |
|---|---|
| `npm run sync` | Copies changed files, installs new deps, commits. Does **not** deploy. |
| `npm run sync:deploy` | Same as `sync`, then runs `sam build && sam deploy`. |

---

## When to Run

### `npm run sync`

Run this when you have made changes to an MCP server in its source repo and want to stage the update in the bridge repo **without deploying yet** — for example, when you want to review the diff or batch multiple MCP server updates before a single deploy.

**Typical situations:**
- You updated tool logic in `land-finance-app/mcp-server/src/index.js`
- You added or removed a tool from an MCP server
- You changed an MCP server's dependencies
- You want to verify what changed before going live

After running `sync`, review the git diff, then deploy manually when ready:

```bash
npm run sync
git diff HEAD~1   # review what changed
sam build && sam deploy
```

---

### `npm run sync:deploy`

Run this when you are confident the MCP server changes are ready to go live immediately.

**Typical situations:**
- You fixed a bug in an MCP server tool and want it live right away
- You are the only developer and have already tested locally
- You are in a rapid iteration cycle and want to skip the review step

```bash
npm run sync:deploy
```

This is equivalent to:

```bash
npm run sync
sam build
sam deploy
```

---

## What the Script Does

1. **Compares** each MCP server's source files against the bundled copy using `diff`
2. **Copies** only the files that have changed (`src/index.js`, `package.json`, `README.md`)
3. **Detects** any new npm dependencies in the updated `package.json` that are not yet in the root `package.json`
4. **Installs** any missing dependencies via `npm install`
5. **Commits** all changes with the message `chore: sync MCP servers from source` (skipped if nothing changed)
6. **Deploys** (only with `--deploy` / `sync:deploy`)

---

## Adding a New MCP Server to the Sync

When you create a new MCP server in another repo and want it synced automatically, add an entry to the `MCP_SERVERS` array in `scripts/sync-mcp-server.sh`:

```bash
MCP_SERVERS=(
  "/Users/rastovich/land-finance-app/mcp-server|land-finance"
  "/Users/rastovich/my-new-app/mcp-server|my-new-app"   # ← add this line
)
```

Format: `"<absolute path to MCP server root>|<bundle name>"`

The bundle name becomes the folder under `mcp-servers/` and determines the `mcpServerId` used by frontends (lowercased, hyphens become underscores — e.g. `my-new-app` → `my_new_app`).

You will also need to register the new server in `template.yaml` and `samconfig.toml`. See [ARCHITECTURE.md](../ARCHITECTURE.md#adding-a-new-mcp-server) for the full steps.

---

## Source of Truth

| What | Where |
|---|---|
| MCP server source code | `land-finance-app/mcp-server/src/index.js` |
| Bundled copy (deployed) | `mcp-chat-bridge/mcp-servers/land-finance/src/index.js` |
| Sync script | `mcp-chat-bridge/scripts/sync-mcp-server.sh` |

**Always edit the MCP server in its source repo**, not the bundled copy. The bundled copy will be overwritten on the next sync.
