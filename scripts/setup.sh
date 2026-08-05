#!/bin/bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUN_BIN="$(command -v bun)"
SERVER_PATH="$PROJECT_ROOT/dist/server.js"

cd "$PROJECT_ROOT"
bun install --frozen-lockfile
bun run build

MCP_CONFIG=$(cat <<JSON
{
  "mcpServers": {
    "lazy-figma-mcp": {
      "command": "$BUN_BIN",
      "args": [
        "run",
        "$SERVER_PATH"
      ]
    }
  }
}
JSON
)

mkdir -p .cursor
printf '%s\n' "$MCP_CONFIG" > .cursor/mcp.json
printf '%s\n' "$MCP_CONFIG" > .mcp.json

echo "✓ Local MCP server built and configured"
echo "  Server: $SERVER_PATH"
