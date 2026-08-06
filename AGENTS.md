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
Built Remote client: dist/remote-figma-client.js
Remote Figma Skill: skills/remote-figma/SKILL.md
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

`code.js` runs directly as the Figma plugin main runtime. While the plugin remains open, `ui.html` retries a late managed relay with capped backoff. Manual Disconnect and fatal plugin/protocol conflicts suppress retries until the user reconnects or reloads the plugin. `manifest.json` retains `documentAccess: "dynamic-page"`. Do not add a plugin bundler unless the user explicitly approves an architecture change.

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

## Remote Figma Session

When a web ChatGPT session uses Remote instead of a native MCP host, read and follow `skills/remote-figma/SKILL.md` and `skills/remote-figma/TOOL_GUIDE.md` before touching Figma.

**명시적 강제 트리거 (`figma-skill`)**: If the user includes `figma-skill` in a request to read, create, modify, delete, or verify the current Figma document, treat that request itself as permission to start or reuse the Remote Figma session. Do not require a separate `Figma 작업 시작`, `@Remote`, repository path, or additional confirmation. Read both Skill documents first, reuse the active Figma session PID when present, otherwise start the dedicated client, and continue through the requested Figma operation in the same turn.

- Start `dist/remote-figma-client.js` through Remote and retain its PID for the explicit user-owned Figma session.
- Do not send raw MCP JSON-RPC or run `dist/server.js` directly from the agent workflow.
- Use the Remote client's `tools` and `describe` actions instead of guessing tool names or searching source code.
- Keep the same process alive across natural-language design requests until the user explicitly ends the Figma session.
- Use the Remote client's `end` action and verify child closure before force termination.

## Figma Workflow

1. The user opens the target file in Figma Desktop and runs the Lazy Figma MCP development plugin.
2. Start or reuse the explicit Remote Figma session. The dedicated client initializes MCP, caches the live tool catalog, and calls `prepare_figma`.
3. The plugin retries automatically if the managed relay starts after the plugin. Ask for manual Connect only after confirming automatic retry is disabled or a fatal state requires user action.
4. Stop and ask the user to leave only one plugin open if a plugin conflict is reported. Never replace another active lease.
5. Use `get_selection`, `read_my_design`, `get_node_info`, or `get_nodes_info` before modifying existing nodes.
6. Call `get_document_info` when page-aware context is needed and reuse returned page IDs.
7. Create parents first, wait for returned node IDs, and use those IDs as `parentId` for visually contained children.
8. Send dependent Figma writes sequentially even though the Remote client also serializes commands.
9. Prefer batch tools for repeated text, deletion, and annotation operations when their live schemas fit the task.
10. Use `switch_page` only when the visible canvas should change.
11. Read created or modified nodes again. For screen-level changes, export through the Remote client's `export` action and distinguish file export from actual visual inspection.
12. Do not end the Remote Figma session after each task. End only when the user explicitly requests Figma session termination.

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
