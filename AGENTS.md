# AGENTS.md

This file describes repository-specific rules for agents working on Lazy Figma MCP.

## Project Overview

Lazy Figma MCP connects an MCP client to the currently open Figma Desktop document.

```text
MCP client <-> stdio MCP server <-> managed WebSocket relay <-> Figma plugin <-> Figma document
```

## Repository Paths

All paths are relative to the checked-out repository root. The checkout location is not fixed.

```text
MCP source: src/mcp_server
Figma plugin: src/plugin
Figma manifest: src/plugin/manifest.json
Built MCP entry: dist/server.js
Built relay daemon: dist/relay-daemon.js
Manual relay diagnostic: bun socket
```

## Build and Test Commands

Run from the repository root unless stated otherwise.

```bash
bun install --frozen-lockfile
bun test
bun run build
bun run security:check
```

Run `bun socket` only when manually diagnosing the relay or legacy protocol. Normal Figma work uses the managed relay started by the MCP server.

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

### Managed WebSocket Relay (`src/socket.ts`, `src/relay-daemon.ts`)

Binds to `127.0.0.1:3055` by default. The MCP server discovers or starts one per-user relay daemon, registers presence, and obtains a lease for the single connected Figma plugin. Input parsing, rate limits, connection limits, payload limits, and loopback policy are defined in `src/socket-security.ts` and `src/mcp_server/channel-security.ts`.

### Figma Plugin (`src/plugin`)

`code.js` runs directly as the Figma plugin main runtime. `ui.html` automatically attempts one relay connection when the plugin starts and leaves `Connect` as the manual retry. `manifest.json` retains `documentAccess: "dynamic-page"`. Do not add a plugin bundler unless the user explicitly approves an architecture change.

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
- Keep public setup paths portable and document user-specific absolute paths only as clearly labeled examples.

## Figma Workflow

1. The user opens the target file in Figma Desktop and runs the Lazy Figma MCP development plugin.
2. Call `prepare_figma` before any design tool. It prepares the managed relay, checks the single plugin, acquires the internal lease, and verifies a document roundtrip.
3. If the plugin's first automatic connection already failed, ask the user to press `Connect` once and retry `prepare_figma`.
4. Stop and ask the user to leave only one plugin open if a plugin conflict is reported.
5. Use `get_selection` or `read_my_design` before modifying existing nodes.
6. Call `get_document_info` when page-aware context is needed and reuse returned page IDs.
7. Prefer batch tools for repeated text, deletion, and annotation operations.
8. Use `switch_page` only when the visible canvas should change.
9. Read created or modified nodes again to verify the result.

Do not use a terminal to discover the relay channel, read a channel from Figma UI, or ask the user to copy one.

## Verification Evidence

Distinguish these results in completion reports:

- dependency audit
- unit/integration tests
- root tsup build
- nested TypeScript build
- MCP stdio startup
- managed relay startup and shutdown
- actual Figma Desktop roundtrip

Do not claim a manual Figma roundtrip unless it was performed with the current manifest, current built server, and current SHA.
