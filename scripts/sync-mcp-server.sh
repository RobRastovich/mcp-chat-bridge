#!/bin/bash
# Usage: ./scripts/sync-mcp-server.sh [--deploy]
#   --deploy   also runs sam build && sam deploy after syncing

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BRIDGE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

# ── Server definitions ────────────────────────────────────────────────────────
# Add new entries here when adding more MCP servers.
# Format: "source_dir|dest_name"
MCP_SERVERS=(
  "/Users/rastovich/land-finance-app/mcp-server|land-finance"
)
# ─────────────────────────────────────────────────────────────────────────────

CHANGED=0

for entry in "${MCP_SERVERS[@]}"; do
  SRC="${entry%%|*}"
  NAME="${entry##*|}"
  DEST="$BRIDGE_DIR/mcp-servers/$NAME"

  echo "→ Syncing $NAME from $SRC"

  if [ ! -d "$SRC" ]; then
    echo "  ✗ Source not found: $SRC"
    exit 1
  fi

  mkdir -p "$DEST/src"

  # Sync src/index.js
  if ! diff -q "$SRC/src/index.js" "$DEST/src/index.js" &>/dev/null; then
    cp "$SRC/src/index.js" "$DEST/src/index.js"
    echo "  ✓ Updated src/index.js"
    CHANGED=1
  else
    echo "  · src/index.js unchanged"
  fi

  # Sync package.json
  if ! diff -q "$SRC/package.json" "$DEST/package.json" &>/dev/null; then
    cp "$SRC/package.json" "$DEST/package.json"
    echo "  ✓ Updated package.json"
    CHANGED=1
  else
    echo "  · package.json unchanged"
  fi

  # Sync README.md if it exists
  if [ -f "$SRC/README.md" ]; then
    if ! diff -q "$SRC/README.md" "$DEST/README.md" &>/dev/null 2>&1; then
      cp "$SRC/README.md" "$DEST/README.md"
      echo "  ✓ Updated README.md"
    else
      echo "  · README.md unchanged"
    fi
  fi
done

# Check for new npm dependencies needed by the updated MCP servers
echo ""
echo "→ Checking for missing npm dependencies..."
MISSING=0
for entry in "${MCP_SERVERS[@]}"; do
  SRC="${entry%%|*}"
  if [ -f "$SRC/package.json" ]; then
    DEPS=$(node -e "
      const pkg = JSON.parse(require('fs').readFileSync('$SRC/package.json','utf8'));
      const rootPkg = JSON.parse(require('fs').readFileSync('$BRIDGE_DIR/package.json','utf8'));
      const allDeps = {...rootPkg.dependencies, ...rootPkg.devDependencies};
      const missing = Object.keys(pkg.dependencies || {}).filter(d => !allDeps[d]);
      console.log(missing.join(' '));
    ")
    if [ -n "$DEPS" ]; then
      echo "  ! New dependencies found: $DEPS"
      echo "  → Installing..."
      npm install $DEPS --prefix "$BRIDGE_DIR"
      CHANGED=1
      MISSING=1
    fi
  fi
done
if [ "$MISSING" -eq 0 ]; then
  echo "  · All dependencies satisfied"
fi

# Git commit if anything changed
if [ "$CHANGED" -eq 1 ]; then
  echo ""
  echo "→ Committing changes..."
  git -C "$BRIDGE_DIR" add .
  git -C "$BRIDGE_DIR" commit -m "chore: sync MCP servers from source"
  echo "  ✓ Committed"
else
  echo ""
  echo "· Nothing changed, skipping commit"
fi

# Deploy if requested
if [ "${1}" == "--deploy" ]; then
  echo ""
  echo "→ Building and deploying..."
  cd "$BRIDGE_DIR"
  sam build && sam deploy
  echo "  ✓ Deployed"
fi

echo ""
echo "Done."
