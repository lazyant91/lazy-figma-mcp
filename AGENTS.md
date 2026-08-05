# AGENTS.md

This file describes repository-specific rules for agents working on Lazy Figma MCP.

## Project Overview

Lazy Figma MCP connects an MCP client to the currently open Figma Desktop document.

```text
MCP client <-> stdio MCP server <-> WebSocket relay <-> Figma plugin <-> Figma document
```

Canonical local paths:

```text
Repository: Z:\workspace\lazy-figma-mcp
MCP source: src\mcp_server
Figma plugin: src\plugin
Built MCP entry: dist\server.js
Figma manifest: src\plugin\manifest.json
Relay command: bun socket
```

## Build and Test Commands

Run from the repository root unless stated otherwise.

```bash
bun install --frozen-lockfile
bun test
bun run build
bun run security:check
bun socket
```

Nested MCP TypeScript package:

```bash
cd src/mcp_server
bun install --frozen-lockfile
bun run build
bun audit
```

`bun run security:check` runs both dependency audits, the complete Bun test suite, and the root tsup build.

## Architecture

### MCP Server (`src/mcp_server/server.ts`)

Implements the MCP tools and prompts through `@modelcontextprotocol/sdk`. It communicates with the MCP client over stdio and the relay over WebSocket. Stdout is reserved for MCP protocol messages; logs must go to stderr.

### WebSocket Relay (`src/socket.ts`)

Binds to `127.0.0.1:3055` by default and routes messages between two peers in a random channel. Input parsing, rate limits, connection limits, payload limits, and loopback policy are defined in `src/socket-security.ts` and `src/mcp_server/channel-security.ts`.

### Figma Plugin (`src/plugin`)

`code.js` runs directly as the Figma plugin main runtime. `ui.html` manages the relay connection and displays the channel. `manifest.json` retains `documentAccess: "dynamic-page"`. Do not add a plugin bundler unless the user explicitly approves an architecture change.

### Page Context

The plugin indexes lightweight metadata for every page and loads page contents only when a tool needs them. Background page reads and writes should not switch the visible Figma page. `switch_page`, cross-page focus, and supported selection flows may change the visible page deliberately.

## Working Rules

- Work on a feature branch, not directly on `main`.
- Inspect the current branch, HEAD, remotes, worktrees, and status before changes.
- Preserve existing user changes and running processes.
- Do not add GitHub Actions unless the user asks.
- Use tests before implementation for behavior, path, and configuration changes.
- Run relevant tests after every change and the complete gate before claiming completion.
- Rebuild `dist/server.js` after MCP source changes.
- Restart the MCP client process after rebuilding; a running process continues using the old bundle.
- Do not change the plugin ID, MCP tool contracts, relay protocol, or security limits without explicit scope approval.
- Keep the fixed local operating paths documented in `USAGE.md`.

## Figma Workflow

1. Start the relay with `bun socket`.
2. Run the Lazy Figma MCP development plugin in Figma Desktop.
3. Call `join_channel` with the channel shown by the plugin.
4. Call `get_document_info` before page-aware work.
5. Use `get_selection` or `read_my_design` before modifying existing nodes.
6. Prefer batch tools for repeated text, deletion, and annotation operations.
7. Use `switch_page` only when the visible canvas should change.

## Verification Evidence

Distinguish these results in completion reports:

- dependency audit
- unit/integration tests
- root tsup build
- nested TypeScript build
- MCP stdio startup
- relay startup
- actual Figma Desktop roundtrip

Do not claim a manual Figma roundtrip unless it was performed with the current manifest, current built server, and current SHA.
