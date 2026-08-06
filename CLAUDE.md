# CLAUDE.md

Use `AGENTS.md` as the primary repository guide.

## Lazy Figma MCP Quick Reference

All paths are relative to the checked-out repository root.

```text
MCP source: src/mcp_server
Figma plugin: src/plugin
Figma manifest: src/plugin/manifest.json
Built MCP server: dist/server.js
Built relay daemon: dist/relay-daemon.js
Built Remote client: dist/remote-figma-client.js
Remote Figma Skill: skills/remote-figma/SKILL.md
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

1. The user opens the target file and runs the Lazy Figma MCP development plugin in Figma Desktop.
2. The plugin retries automatically while waiting for a late managed relay.
3. Native MCP hosts call `prepare_figma`. Web ChatGPT Remote sessions follow `skills/remote-figma/SKILL.md` and keep one `dist/remote-figma-client.js` process until explicit session end.
4. Read the existing design before modifying it, create parents before children, and read changed nodes again for verification.

Do not extract or request a relay channel. Keep stdout reserved for MCP protocol traffic, preserve the local-only relay default, and rebuild `dist/server.js` after MCP source changes. Refer to `USAGE.md` for portable setup and troubleshooting.
