# Remote Figma Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a reliable Remote-owned Figma session client, self-contained agent Skill, and automatic plugin reconnection workflow.

**Architecture:** A long-running newline-JSON CLI uses the official MCP SDK `Client` and `StdioClientTransport` to own `dist/server.js`. It caches the live tool catalog, serializes all commands, validates names and required fields, saves image exports without printing base64, and closes the child only when the user ends the Figma session. The Figma plugin retries relay registration with capped backoff while it remains open.

**Tech Stack:** Bun 1.3.14, TypeScript 5.9.3, `@modelcontextprotocol/sdk` 1.30.0, Zod 3.25.76, tsup 8.5.1, Figma Plugin HTML/JavaScript.

## Global Constraints

- Work only on `feature/remote-figma-workflow` in the isolated worktree.
- Preserve the untracked `skills/` directory in the main checkout.
- Do not change MCP tool contracts, relay protocol, plugin ID, or security limits.
- Do not add GitHub Actions or a plugin bundler.
- Process Remote client commands sequentially.
- Keep the session alive until explicit `end`, EOF, SIGINT, or SIGTERM.
- Keep stdout machine-readable; diagnostics go to stderr.
- Do not expose relay secrets or image base64.
- Use tests before production changes.

---

### Task 1: Remote command protocol

**Files:**
- Create: `src/remote-client/protocol.ts`
- Test: `tests/remote-client-protocol.test.ts`

**Interfaces:**
- Produces: `parseRemoteCommand(line: string): RemoteCommand`
- Produces: `validateRequiredArguments(tool, arguments): string[]`
- Produces: `formatRemoteResponse(response): string`

- [ ] Write tests for valid actions, malformed JSON, unknown actions, unknown tools, and missing required arguments.
- [ ] Run `bun test tests/remote-client-protocol.test.ts` and verify failure because the module does not exist.
- [ ] Implement Zod-backed command parsing and safe JSON-line response formatting.
- [ ] Run the focused test and verify it passes.

### Task 2: MCP session wrapper

**Files:**
- Create: `src/remote-client/session.ts`
- Test: `tests/remote-client-session.test.ts`

**Interfaces:**
- Produces: `RemoteFigmaSession.start()`, `prepare()`, `status()`, `tools()`, `describe()`, `call()`, `exportNode()`, `end()`.
- Consumes: `Client`, `StdioClientTransport`, and protocol validators.

- [ ] Write tests with an injected fake MCP adapter proving idempotent start/end, cached tools, exact schema lookup, required-field validation, sequential calls, and base64-free export responses.
- [ ] Run the focused test and verify failure.
- [ ] Implement the session with dependency injection and a single promise queue.
- [ ] Restrict export paths to the repository root and default to `.remote-temp/figma/`.
- [ ] Run the focused test and verify it passes.

### Task 3: Interactive Remote client process

**Files:**
- Create: `src/remote-client/main.ts`
- Modify: `tsup.config.ts`
- Modify: `package.json`
- Test: `tests/remote-client-process.test.ts`

**Interfaces:**
- Built executable: `dist/remote-figma-client.js`
- Script: `bun run remote:figma`
- Protocol: newline-delimited request/response JSON with echoed `id`.

- [ ] Write an integration test that builds, spawns the client on an isolated relay, sends `help`, `start`, `tools`, `status`, and `end`, and confirms the process and child server close.
- [ ] Run the integration test and verify failure because the entry does not exist.
- [ ] Implement stdin line processing, structured errors, signal/EOF cleanup, and exit after the `end` response flushes.
- [ ] Add the tsup entry and package script.
- [ ] Build and run the focused integration test.

### Task 4: Plugin automatic relay reconnection

**Files:**
- Modify: `src/plugin/ui.html`
- Modify: `tests/plugin-ui-security.test.ts`

**Interfaces:**
- Produces: `scheduleReconnect()`, `clearReconnectTimer()`, `startAutoConnection()`, retryable/fatal connection state handling.

- [ ] Replace the one-shot retry test with tests requiring immediate auto-connect, capped `setTimeout` retry, one socket generation, manual disconnect suppression, and fatal-error retry suppression.
- [ ] Run `bun test tests/plugin-ui-security.test.ts` and verify failure against current one-shot behavior.
- [ ] Implement capped exponential retry and explicit UI states without `setInterval`.
- [ ] Update About instructions to say the plugin waits for the relay automatically.
- [ ] Run plugin UI and plugin harness tests.

### Task 5: Self-contained Remote Figma Skill

**Files:**
- Create: `skills/remote-figma/SKILL.md`
- Create: `skills/remote-figma/TOOL_GUIDE.md`
- Create: `skills/remote-figma/PROJECT_INSTRUCTIONS.md`
- Modify: `AGENTS.md`
- Test: `tests/remote-figma-skill.test.ts`

**Interfaces:**
- Trigger phrases: Figma start, design/read/modify requests during an active session, and Figma end.
- Requires Remote operations against `dist/remote-figma-client.js`, never raw MCP JSON.

- [ ] Write tests asserting the Skill contains exact start/call/end commands, `tools`/`describe` discovery, no source-search fallback, explicit parent-first hierarchy, sequential writes, structural verification, export limitation honesty, and persistent session rules.
- [ ] Run the focused test and verify failure.
- [ ] Write the Skill as a complete runbook for an agent with no prior MCP knowledge.
- [ ] Write a task-to-tool guide covering all current MCP tools by category and decision rule.
- [ ] Write a copyable ChatGPT project-instruction snippet.
- [ ] Update repository `AGENTS.md` with the Remote session workflow.
- [ ] Run the focused test.

### Task 6: Public documentation and identity contracts

**Files:**
- Modify: `README.md`
- Modify: `USAGE.md`
- Modify: `tests/project-identity.test.ts`
- Modify: `tests/public-repository-path-safety.test.ts` only if needed for new tracked text.

- [ ] Add tests requiring the Remote client command and explicit start/continue/end workflow in public docs.
- [ ] Run focused identity/path tests and verify failure.
- [ ] Document plugin auto-wait, Remote client usage, session ownership, and clean shutdown.
- [ ] Ensure all paths are portable examples rather than concrete user profile paths.
- [ ] Run focused tests.

### Task 7: Full verification

**Files:**
- Rebuild: `dist/*`

- [ ] Run `bun test`.
- [ ] Run `bun run build`.
- [ ] Run `cd src/mcp_server; bun install --frozen-lockfile; bun run build; bun audit`.
- [ ] Run `bun run security:check`.
- [ ] Start `dist/remote-figma-client.js` on an isolated relay, send `start`, verify `plugin_not_connected`, send `end`, and confirm process closure and relay port release.
- [ ] Verify `git status --short --branch`, current branch, start SHA, final SHA, and worktree list.
