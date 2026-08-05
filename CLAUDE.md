# CLAUDE.md

Use `AGENTS.md` as the primary repository guide.

## Lazy Figma MCP Quick Reference

```text
Repository: Z:\workspace\lazy-figma-mcp
MCP source: src\mcp_server
Figma plugin: src\plugin
Figma manifest: src\plugin\manifest.json
Built MCP server: dist\server.js
Relay: bun socket
```

Build and verify from the repository root:

```bash
bun install --frozen-lockfile
bun run security:check
```

Verify the nested TypeScript package when its manifest or source changes:

```bash
cd src/mcp_server
bun install --frozen-lockfile
bun run build
bun audit
```

Runtime sequence:

1. Start `bun socket`.
2. Run the Lazy Figma MCP development plugin in Figma Desktop.
3. Join the displayed channel with `join_channel`.
4. Call `get_document_info` before page-aware operations.

Keep stdout reserved for MCP protocol traffic, preserve the local-only relay default, and rebuild `dist/server.js` after MCP source changes. Refer to `USAGE.md` for the fixed personal setup and troubleshooting procedure.
