# Remote Figma Remote Optimization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the long-running Remote Figma workflow fast, duplicate-safe, observable, and failure-aware under ChatGPT Remote without modifying the Remote plugin.

**Architecture:** Keep one long-lived Remote Figma client and MCP session, but evolve the client into a reliable session broker with request identity, non-blocking command admission, serialized Figma execution, sequence batching, timing, and explicit ambiguous-completion states. Align MCP/Figma timeout and progress semantics, reduce relay roundtrips, and add session-scoped plugin deduplication while preserving existing MCP tool names and existing client command shapes.

**Tech Stack:** Bun 1.3.14, TypeScript 5.9.3, `@modelcontextprotocol/sdk` 1.30.0, Zod 3.25.76, WebSocket `ws` 8.21.2, Figma Plugin JavaScript/HTML, tsup 8.5.1.

## Global Constraints

- Work only on `feature/remote-figma-remote-optimization` in the project-local `.worktree/remote-figma-remote-optimization` worktree.
- Start SHA is `3b18fae9b6081ea69f97f605ed296b769ed3b5f2`; preserve the main checkout's untracked `.remote-temp/` and the existing `feature/remote-figma-workflow` worktree.
- Do not modify the Remote plugin, plugin ID, relay security limits, or GitHub Actions.
- Do not use subagents unless the user explicitly authorizes them; execute inline with `superpowers:executing-plans` by default.
- Preserve existing v1-shaped Remote client commands and existing MCP tool names/required inputs.
- Figma writes remain sequential; batching must not become arbitrary mutation concurrency.
- Do not implement destructive automatic rollback, arbitrary mutation cancel, a general build-tree DSL, or persistent idempotency journals.
- Use TDD: add a failing focused test before each behavior change, then implement the smallest passing change.
- Keep stdout machine-readable and base64-free; diagnostics and timing logs that are not protocol responses go to stderr.
- Run focused tests after each task and `bun run security:check` plus nested MCP build/audit before completion claims.

---
### Task 1: Backward-Compatible Remote Protocol Events

**Files:**
- Modify: `src/remote-client/protocol.ts`
- Test: `tests/remote-client-protocol.test.ts`

**Interfaces:**
- Produces: `ResponseMode = "final" | "events"`; `start`, `prepare`, `call`, `export`, `sequence`, and `end` accept optional `responseMode`, defaulting to legacy final-only behavior.
- Produces: `request_status` command `{ id, action: "request_status", requestId }`.
- Produces: `sequence` command with steps `{ id, tool, arguments }` and optional `responseMode`.
- Produces: Remote event response fields `event?: "accepted" | "running" | "progress" | "completed" | "status"`, `state?`, and `timing?` while preserving existing final responses.

- [ ] **Step 1: Add failing protocol tests**

```ts
expect(parseRemoteCommand('{"id":"x","action":"call","responseMode":"events","tool":"create_frame","arguments":{}}')).toMatchObject({ responseMode: "events" });
expect(parseRemoteCommand('{"id":"s","action":"request_status","requestId":"x"}')).toMatchObject({ action: "request_status", requestId: "x" });
expect(parseRemoteCommand('{"id":"q","action":"sequence","steps":[{"id":"card","tool":"create_frame","arguments":{"x":0,"y":0,"width":10,"height":10}}]}')).toMatchObject({ action: "sequence" });
```

Also assert the existing call JSON without `responseMode` still parses unchanged and duplicate sequence step IDs are rejected.

- [ ] **Step 2: Run `bun test tests/remote-client-protocol.test.ts`** and verify the new cases fail because the schemas do not exist.
- [ ] **Step 3: Extend the Zod discriminated union** with additive fields/actions. Keep strict objects and require non-empty step IDs/tool names. Add a `superRefSchema` only for shape validation of `{ "$ref": string }`; semantic path validation belongs to Task 4.
- [ ] **Step 4: Extend `RemoteResponse`** with optional event/state/timing fields without removing `ok`, `action`, `result`, or `error`.
- [ ] **Step 5: Re-run the focused test** and verify all legacy and new cases pass.
- [ ] **Step 6: Commit** with `git commit -am "feat: extend Remote client protocol"`.

### Task 2: Request Registry and Idempotency

**Files:**
- Create: `src/remote-client/request-registry.ts`
- Create: `tests/remote-client-request-registry.test.ts`

**Interfaces:**
- Produces: `RequestState = "queued" | "running" | "succeeded" | "failed" | "completion_unknown"`.
- Produces: `RequestRegistry.register(id, payload): { kind: "new" | "duplicate" | "conflict"; record }`.
- Produces: `markRunning`, `markSucceeded`, `markFailed`, `markCompletionUnknown`, and `get`.

- [ ] **Step 1: Write failing registry tests**

```ts
const registry = new RequestRegistry();
expect(registry.register("a", { action: "call", tool: "create_frame", arguments: { x: 1 } }).kind).toBe("new");
expect(registry.register("a", { action: "call", tool: "create_frame", arguments: { x: 1 } }).kind).toBe("duplicate");
expect(registry.register("a", { action: "call", tool: "create_frame", arguments: { x: 2 } }).kind).toBe("conflict");
registry.markRunning("a");
registry.markSucceeded("a", { nodeIds: ["1:2"] }, { queueWaitMs: 1, mcpElapsedMs: 4, totalElapsedMs: 5 });
expect(registry.get("a")?.state).toBe("succeeded");
```

Also verify a completed duplicate exposes the cached result and a running duplicate never changes the stored state.

- [ ] **Step 2: Run `bun test tests/remote-client-request-registry.test.ts`** and confirm module-not-found failure.
- [ ] **Step 3: Implement deterministic payload fingerprinting** with a local stable JSON canonicalizer that sorts object keys recursively, preserves array order, and rejects non-JSON values before hashing with `createHash("sha256")`.
- [ ] **Step 4: Implement legal state transitions** so terminal states cannot move back to queued/running and unknown IDs throw `RemoteProtocolError("unknown_request", ...)`.
- [ ] **Step 5: Re-run the focused test** and verify pass.
- [ ] **Step 6: Commit** `src/remote-client/request-registry.ts` and its test as `feat: add Remote request registry`.

### Task 3: Non-Blocking Broker and Request Status

**Files:**
- Create: `src/remote-client/broker.ts`
- Modify: `src/remote-client/main.ts`
- Create: `tests/remote-client-broker.test.ts`
- Modify: `tests/remote-client-process.test.ts`

**Interfaces:**
- Produces: `RemoteCommandBroker.accept(command): Promise<void>` that admits commands without awaiting long MCP execution.
- Produces: `RemoteCommandBroker.drainAndClose(): Promise<void>` for EOF/signal cleanup.
- Consumes: `RequestRegistry`, `RemoteFigmaSession`, and a `writeResponse(response)` callback.

- [ ] **Step 1: Write a failing broker test with a controllable fake session**

```ts
const gate = Promise.withResolvers<unknown>();
const session = fakeSession({ call: () => gate.promise });
await broker.accept(callCommand("slow", "create_frame"));
await broker.accept({ id: "check", action: "request_status", requestId: "slow" });
expect(responses).toContainEqual(expect.objectContaining({ id: "check", event: "status", result: expect.objectContaining({ state: "running" }) }));
gate.resolve({ nodeIds: ["1:2"] });
```

Assert a second mutation accepted while `slow` is running does not begin until the first resolves.

- [ ] **Step 2: Run `bun test tests/remote-client-broker.test.ts`** and confirm module-not-found failure.
- [ ] **Step 3: Implement broker admission** so execution commands register immediately, emit `accepted` only in event mode, and enqueue one async execution chain. Handle `request_status` and duplicate/conflict checks synchronously outside that chain.
- [ ] **Step 4: Emit `running` and final events** around actual session execution. In final mode preserve the current one-response behavior.
- [ ] **Step 5: Refactor `main.ts`** so the readline loop parses and hands each command to `broker.accept()` without awaiting the long execution. On EOF/signal call `drainAndClose()` exactly once.
- [ ] **Step 6: Extend the process test** to send a slow fake-backed command and prove a `request_status` response appears before the slow command completes while a second mutation remains serialized.
- [ ] **Step 7: Run `bun test tests/remote-client-broker.test.ts tests/remote-client-process.test.ts`** and verify pass.
- [ ] **Step 8: Commit** as `feat: add non-blocking Remote command broker`.

### Task 4: Safe Sequence Execution and Restricted References

**Files:**
- Create: `src/remote-client/sequence.ts`
- Create: `tests/remote-client-sequence.test.ts`
- Modify: `src/remote-client/broker.ts`

**Interfaces:**
- Produces: `resolveStepReferences(value, results): unknown` supporting only prior-step object keys and numeric array indexes.
- Produces: `executeSequence(command, callTool): Promise<SequenceResult>`.
- Produces result fields `state: "succeeded" | "partial_failure"`, `completedSteps`, `failedStep?`, `unstartedSteps`.

- [ ] **Step 1: Add failing reference tests**

```ts
const results = new Map([["card", { nodeIds: ["1:3"] }]]);
expect(resolveStepReferences({ parentId: { $ref: "card.nodeIds.0" } }, results)).toEqual({ parentId: "1:3" });
expect(() => resolveStepReferences({ parentId: { $ref: "future.nodeIds.0" } }, results)).toThrow(/invalid_step_reference/);
expect(() => resolveStepReferences({ x: { $ref: "card.__proto__.x" } }, results)).toThrow(/invalid_step_reference/);
```

- [ ] **Step 2: Add a failing partial-failure test** where step `card` succeeds, `title` throws, and `button` is never called. Assert the result preserves `card` node IDs and reports `failedStep: "title"`.
- [ ] **Step 3: Run `bun test tests/remote-client-sequence.test.ts`** and confirm failure.
- [ ] **Step 4: Implement reference parsing** by splitting on `.`, requiring the first segment to be an already-completed step, rejecting `__proto__`, `prototype`, and `constructor`, and treating decimal segments as array indexes only.
- [ ] **Step 5: Implement sequential step execution** with no rollback and no concurrent calls. Prefix registry identities internally as `<sequenceRequestId>/<stepId>` so retries/replays cannot re-run completed steps.
- [ ] **Step 6: Wire `sequence` into the broker** and return `sequence_partial_failure` as the stable error code when a step fails after prior mutations.
- [ ] **Step 7: Re-run focused tests** and verify pass.
- [ ] **Step 8: Commit** as `feat: add safe Remote sequence execution`.

### Task 5: MCP Call Policy, Progress Hooks, and Tool Error Promotion

**Files:**
- Create: `src/remote-client/operation-policy.ts`
- Modify: `src/remote-client/session.ts`
- Modify: `src/remote-client/broker.ts`
- Modify: `tests/remote-client-session.test.ts`
- Modify: `tests/remote-client-broker.test.ts`

**Interfaces:**
- Produces: `McpCallPolicy { timeoutMs: number; resetTimeoutOnProgress: boolean; maxTotalTimeoutMs?: number }`.
- Produces: `getMcpCallPolicy(toolName, mode): McpCallPolicy`, with `standard`, `longRunning`, and `export` policies.
- Extends: `McpSessionAdapter.callTool(name, args, options?)` where options contain the policy and `onProgress(progress)` callback.
- Extends: `RemoteFigmaSession.call(name, args, options?)` and `exportNode(options, executionOptions?)`.

- [ ] **Step 1: Add failing policy tests** asserting standard calls use `{ timeoutMs: 40_000, resetTimeoutOnProgress: false }`, long-running calls use `{ timeoutMs: 60_000, resetTimeoutOnProgress: true, maxTotalTimeoutMs: 180_000 }`, and export uses `{ timeoutMs: 120_000, resetTimeoutOnProgress: false }` rather than the SDK default.
- [ ] **Step 2: Extend the fake adapter test** to capture call options and invoke `onProgress({ progress: 5, total: 10, message: "half" })`; assert the session forwards the event to its caller.
- [ ] **Step 3: Add a failing tool-error test** where the fake adapter returns `{ isError: true, content: [{ type: "text", text: "Error creating frame" }] }` and assert `session.call()` rejects with `{ code: "tool_error" }`.
- [ ] **Step 4: Run `bun test tests/remote-client-session.test.ts tests/remote-client-broker.test.ts`** and verify the new cases fail.
- [ ] **Step 5: Implement policy selection** with a small explicit long-running set (`get_local_components`, `scan_text_nodes`, `scan_nodes_by_types`, `get_reactions`, annotation/text batch operations) and separate export policy. Keep standard as the fallback.
- [ ] **Step 6: Pass SDK request options** through `client.callTool(params, undefined, { timeout, resetTimeoutOnProgress, maxTotalTimeout, onprogress })`. Map SDK progress to a client-neutral `{ progress, total?, message? }` object.
- [ ] **Step 7: Promote normalized `isError: true`** to `RemoteSessionError("tool_error", message, normalized)` before returning from `callInternal`.
- [ ] **Step 8: Measure broker timing** around queue admission/start/completion and emit `{ queueWaitMs, mcpElapsedMs, totalElapsedMs }` in final responses. Do not label these values as plugin execution time.
- [ ] **Step 9: Re-run focused tests** and verify pass.
- [ ] **Step 10: Commit** as `feat: add MCP execution policy and timing`.

### Task 6: MCP Tool Error Semantics and True Batch Node Reads

**Files:**
- Create: `src/mcp_server/tool-result.ts`
- Create: `src/mcp_server/node-info-service.ts`
- Modify: `src/mcp_server/server.ts`
- Create: `tests/server-tool-errors.test.ts`
- Create: `tests/node-info-service.test.ts`
- Modify: `tests/mcp-stdio.test.ts`

**Interfaces:**
- Produces `toolSuccessText(text)` and `toolFailureText(text)` returning MCP `CallToolResult` shapes.
- Produces `readNodesInfo(connection, nodeIds)` that performs one plugin batch command.
- Preserves public tool names and existing success text/data shapes.
- Changes `get_nodes_info` implementation to one `sendCommandToFigma("get_nodes_info", { nodeIds })` relay command.

- [ ] **Step 1: Add a failing stdio/tool-error test** that triggers a deterministic invalid node call and asserts the MCP tool result has `isError: true` rather than only an `Error ...` text string.

- [ ] **Step 2: Add a focused batch service test** by extracting `readNodesInfo(connection, nodeIds)` into `src/mcp_server/node-info-service.ts`; fake `sendCommand` records calls and returns two node documents. Assert exactly one call: `sendCommand("get_nodes_info", { nodeIds })`.
- [ ] **Step 3: Run the new focused tests** and verify they fail before the helper/service exists.
- [ ] **Step 4: Create `src/mcp_server/tool-result.ts`** with concrete helpers:

```ts
export const toolSuccessText = (text: string) => ({ content: [{ type: "text" as const, text }] });
export const toolFailureText = (text: string) => ({ isError: true, content: [{ type: "text" as const, text }] });
```

Migrate Figma-backed catch branches to `toolFailureText(...)` without rewriting successful text contracts.

- [ ] **Step 5: Create `node-info-service.ts`** and change the `get_nodes_info` tool to call the plugin's existing batch command once, then filter/map the returned documents into the same external array shape.
- [ ] **Step 6: Run `bun test tests/server-tool-errors.test.ts tests/mcp-stdio.test.ts`** plus the new batch-service test and verify pass.
- [ ] **Step 7: Run `cd src/mcp_server; bun run build`** to catch nested TypeScript contract errors.
- [ ] **Step 8: Commit** as `fix: make MCP tool failures explicit`.

### Task 7: Figma Progress Bridge and Timeout Correlation

**Files:**
- Modify: `src/mcp_server/figma-connection.ts`
- Modify: `src/mcp_server/server.ts`
- Modify: `tests/figma-connection.test.ts`
- Modify: `tests/managed-figma-workflow.test.ts` only if its fake signature must accept the new optional callback.

**Interfaces:**
- Produces: `FigmaCommandProgress { progress: number; total?: number; message?: string; processedItems?: number; totalItems?: number }`.
- Produces: `FigmaCommandOptions { timeoutMs?: number; onProgress?: (progress: FigmaCommandProgress) => void; operationId?: string }`.
- Extends: `FigmaConnection.sendCommand(command, params?, options?: FigmaCommandOptions)`; Task 7 uses timeout/progress fields and Task 10 adds stable `operationId` propagation.
- MCP long-running handlers use `extra._meta?.progressToken` and `extra.sendNotification({ method: "notifications/progress", params: ... })`.

- [ ] **Step 1: Add a failing FigmaConnection test** that sends two `progress_update` envelopes before the final result, asserts `onProgress` receives both, and proves the inactivity timer is reset rather than resolving/rejecting the request.
- [ ] **Step 2: Add a failing stale-generation test** proving progress from an obsolete WebSocket is ignored just like obsolete result messages.
- [ ] **Step 3: Run `bun test tests/figma-connection.test.ts`** and verify failure.
- [ ] **Step 4: Extend `PendingRequest`** with optional `onProgress` and call it only after matching the exact pending request ID; retain the existing 60-second progress inactivity reset.
- [ ] **Step 5: Add `sendMcpProgress(extra, progress)` in `server.ts`**. If no MCP progress token was requested, do nothing. Otherwise send exactly:

```ts
await extra.sendNotification({ method: "notifications/progress", params: { progressToken, progress: progress.processedItems ?? progress.progress, total: progress.totalItems ?? progress.total, message: progress.message } });
```

- [ ] **Step 6: Update `sendCommandToFigma` and FigmaConnection call sites** to pass `FigmaCommandOptions`; preserve 30-second standard inactivity and 60-second post-progress inactivity. Give `export_node_as_image` an explicit `{ timeoutMs: 90_000 }` downstream allowance.
- [ ] **Step 7: Wire progress-producing tools** (`get_local_components`, `scan_text_nodes`, `scan_nodes_by_types`, `get_reactions`, `set_multiple_annotations`, `set_multiple_text_contents`) so their callbacks accept MCP `extra` and pass `{ onProgress: progress => void sendMcpProgress(extra, progress) }` to `sendCommandToFigma`.
- [ ] **Step 8: Run focused FigmaConnection tests and nested build**; verify progress behavior passes and no existing managed-workflow tests regress.
- [ ] **Step 9: Commit** as `feat: bridge Figma progress to MCP`.

### Task 8: Plugin Progress Normalization and Command Correlation

**Files:**
- Modify: `src/plugin/code.js`
- Modify: `src/plugin/ui.html`
- Modify: `tests/plugin-harness.test.ts`
- Modify: `tests/plugin-ui-security.test.ts`

**Interfaces:**
- Plugin progress always carries the explicit command/request ID that originated the operation.
- Progress payload uses `progressPercent` in the inclusive range 0-100 plus `processedItems` and `totalItems` when available.
- UI forwards the progress event's explicit request ID; `state.activeRequestId` is no longer the primary correlation source.

- [ ] **Step 1: Add failing plugin tests** that execute a command with ID `req-a`, then synthesize a later progress message after another command begins and assert the forwarded relay envelope still uses `req-a`.
- [ ] **Step 2: Add failing normalization tests** for a `get_reactions`-style fractional progress input and a `get_local_components` percent input; both must render/forward the same normalized 0-100 contract.
- [ ] **Step 3: Run `bun test tests/plugin-harness.test.ts tests/plugin-ui-security.test.ts`** and verify the new expectations fail.
- [ ] **Step 4: Change `sendProgressUpdate`** to calculate `progressPercent` once, clamp it to 0-100, and preserve the incoming `commandId` unchanged. Convert known fractional call sites to processed/total counts rather than ambiguous percentages.
- [ ] **Step 5: Change UI forwarding** to use `progressData.commandId` as the request ID and remove `state.activeRequestId || ...` fallback from the normal path. Keep UI status rendering based on `progressPercent`.
- [ ] **Step 6: Re-run focused plugin tests** and verify pass.
- [ ] **Step 7: Commit** as `fix: correlate and normalize plugin progress`.

### Task 9: Additive Create Consolidation

**Files:**
- Modify: `src/mcp_server/server.ts`
- Modify: `src/plugin/code.js`
- Modify: `tests/page-targeted-creation.test.ts`
- Modify: `tests/plugin-harness.test.ts`
- Modify: `tests/server-page-contract.test.ts` only if schema assertions live there.

**Interfaces:**
- Adds optional `cornerRadius` to existing `create_frame` and `create_rectangle` MCP arguments.
- Existing calls without `cornerRadius` retain current behavior and response shapes.

- [ ] **Step 1: Add failing schema/creation tests** that call frame and rectangle creation with `cornerRadius: 12` and assert the created node reports radius 12; also re-run an existing call without the field and assert unchanged behavior.
- [ ] **Step 2: Run the focused creation tests** and verify the new field is currently rejected/ignored.
- [ ] **Step 3: Add optional non-negative `cornerRadius` to both MCP schemas** and forward it to the plugin command parameters.

- [ ] **Step 4: Apply the radius inside plugin creation** only when the field is defined and the created node supports it; preserve zero as a valid value and do not use truthiness checks.
- [ ] **Step 5: Re-run focused creation/plugin tests** and verify pass.
- [ ] **Step 6: Commit** as `feat: consolidate common create properties`.

### Task 10: Stable Operation Identity and Plugin Mutation Deduplication

**Files:**
- Create: `src/remote-operation.ts`
- Modify: `src/remote-client/session.ts`
- Modify: `src/mcp_server/server.ts`
- Modify: `src/mcp_server/figma-connection.ts`
- Modify: `src/mcp_server/tsconfig.json`
- Modify: `src/plugin/code.js`
- Modify: `tests/remote-client-session.test.ts`
- Modify: `tests/figma-connection.test.ts`
- Modify: `tests/plugin-harness.test.ts`

**Interfaces:**
- Defines metadata key `REMOTE_OPERATION_META_KEY = "io.lazyfigma/operation-id"`.
- Remote client sends the exact logical operation ID in MCP request `_meta`.
- Server reads the operation ID from tool callback `extra._meta` and supplies it to `FigmaConnection.sendCommand`.
- `FigmaConnection.sendCommand(..., operationId?)` uses that value as the WebSocket command ID instead of generating a UUID when present.
- Plugin caches in-flight/completed execution by command ID so duplicate delivery reuses one promise/result.

- [ ] **Step 1: Add a failing session-adapter test** asserting a call with `operationId: "req-123"` reaches `Client.callTool` parameters as `_meta: { "io.lazyfigma/operation-id": "req-123" }`.
- [ ] **Step 2: Add a failing FigmaConnection test** asserting explicit operation ID `req-123` becomes both envelope ID and `params.commandId`; verify the fallback without an operation ID still generates a unique ID.
- [ ] **Step 3: Add a failing plugin harness test** that sends two `execute-command` messages with the same ID before the first promise resolves and asserts the underlying mutation handler is invoked exactly once while both callers receive the same final outcome.
- [ ] **Step 4: Run the three focused test files** and verify failure.
- [ ] **Step 5: Implement `src/remote-operation.ts`** with a constant and strict reader that accepts only non-empty string/finite-number IDs converted to strings. Add `../remote-operation.ts` to the nested MCP `tsconfig.json` include list.
- [ ] **Step 6: Pass operation IDs from broker/session**: ordinary calls use the Remote request ID; sequence calls use `<sequenceRequestId>/<stepId>`. Skill-generated IDs must be unique per logical operation and reused only when intentionally checking/replaying that exact operation.
- [ ] **Step 7: Thread MCP metadata through Figma-backed tool handlers** by accepting the callback `extra` parameter and calling `sendCommandToFigma(..., { operationId: readRemoteOperationId(extra._meta), onProgress })`. Preserve tool schemas; the operation ID is metadata, not a user tool argument.
- [ ] **Step 8: Extend `FigmaConnection.sendCommand` options** to use the supplied operation ID and reject a second simultaneously pending command with the same ID instead of overwriting the pending map entry.

- [ ] **Step 9: Add plugin execution cache** around the `execute-command` dispatcher. Store one promise per command ID, replay its settled outcome for duplicates, and cap retained settled entries at 500 by evicting the oldest completed entry; never evict an in-flight entry.
- [ ] **Step 10: Re-run focused tests and nested build**; verify one mutation per duplicate command ID and no schema change to MCP tools.
- [ ] **Step 11: Commit** as `feat: propagate stable Figma operation identity`.

### Task 11: Ambiguous Completion and Safe Retry Classification

**Files:**
- Modify: `src/remote-client/operation-policy.ts`
- Modify: `src/remote-client/session.ts`
- Modify: `src/remote-client/broker.ts`
- Modify: `tests/remote-client-session.test.ts`
- Modify: `tests/remote-client-broker.test.ts`

**Interfaces:**
- Produces: `isReadOnlyTool(name): boolean` and conservative mutation fallback.
- Produces stable client errors `transport_error` and `completion_unknown`.
- No automatic mutation retry exists in broker/session.

- [ ] **Step 1: Add failing classification tests** with a fake adapter that throws after call dispatch. For `get_node_info`, expect `transport_error`; for `create_frame`, expect `completion_unknown`.
- [ ] **Step 2: Add a broker test** proving a `completion_unknown` mutation emits one final event and the fake adapter call count remains exactly one even after `request_status` and duplicate-ID inspection.
- [ ] **Step 3: Run focused session/broker tests** and verify failure.
- [ ] **Step 4: Implement read-only classification** using an explicit reviewed set for document/page/selection/node/style/component/reaction read tools. Unknown tools default to mutation for safety.
- [ ] **Step 5: Wrap only post-dispatch adapter failures**: explicit MCP `isError` remains `tool_error`; adapter timeout/transport rejection on a read becomes `transport_error`; the same rejection on a mutation becomes `completion_unknown`.
- [ ] **Step 6: Preserve cached unknown state in `RequestRegistry`** so replay/status never dispatches the write again. The Skill, not the broker, performs document reconciliation before a new logical request is created.
- [ ] **Step 7: Re-run focused tests** and verify pass.
- [ ] **Step 8: Commit** as `fix: classify ambiguous Figma mutation completion`.

### Task 12: Reduce Remote Output Duplication

**Files:**
- Modify: `src/remote-client/session.ts`
- Modify: `tests/remote-client-session.test.ts`

**Interfaces:**
- `NormalizedToolResult` retains `isError`, `data`, `nodeIds`, meaningful text, and image metadata without carrying duplicate structured payloads in multiple fields.

- [ ] **Step 1: Add a failing normalization test** where one text item is JSON identical to `structuredContent`; assert the normalized result keeps `data` but does not duplicate the same payload in both `text` and `content`.
- [ ] **Step 2: Add a regression assertion** that human-readable creation text such as `Created frame ... ID: 1:2` is retained because node ID extraction depends on it.
- [ ] **Step 3: Run `bun test tests/remote-client-session.test.ts`** and verify the new duplication assertion fails.

- [ ] **Step 4: Implement conservative deduplication**: when `structuredContent` exists or a single text item parses to the same JSON value, expose it once through `data`; keep non-JSON text and compact image metadata. Do not remove node-ID-bearing creation text.
- [ ] **Step 5: Re-run focused tests** and verify pass.
- [ ] **Step 6: Commit** as `perf: reduce Remote client output duplication`.

### Task 13: Rewrite the Remote Figma Skill for the Real Remote Process Model

**Files:**
- Modify: `skills/remote-figma/SKILL.md`
- Modify: `skills/remote-figma/TOOL_GUIDE.md`
- Modify: `tests/remote-figma-skill.test.ts`
- Modify: `AGENTS.md` only where the repository-level workflow must point to the new client behavior; keep execution details in the Skill.

**Interfaces:**
- Remote interaction rule: `wait_for_prompt: false` and short command delivery; `read_process_output` observes request events.
- Completion rule: only matching `succeeded`, `failed`, or `completion_unknown` is final.
- Mutation retry rule: never blind-resend after `accepted` or ambiguous transport outcome.
- Performance rule: prefer logical `sequence` groups and batch structural verification.

- [ ] **Step 1: Add failing Skill contract assertions**:

```ts
expect(skill).toContain("wait_for_prompt: false");
expect(skill).toContain("Remote timeout");
expect(skill).toContain("completion_unknown");
expect(skill).toContain('"action":"sequence"');
expect(skill).toContain('"action":"request_status"');
expect(skill).toContain("동일 쓰기를 다시 보내지 않는다");
expect(skill).not.toMatch(/timeout_ms[^\n]*30000/);
```

Also require guidance to match exact request IDs, use batch verification, and distinguish Remote observation time from `mcpElapsedMs`.

- [ ] **Step 2: Run `bun test tests/remote-figma-skill.test.ts`** and verify failure against the old runbook.
- [ ] **Step 3: Rewrite the Remote process section** so `interact_with_process` is command delivery, not shell-prompt completion. Use event-mode examples with unique logical request IDs.
- [ ] **Step 4: Add explicit recovery tables** for `failed`, `completion_unknown`, plugin disconnect, request replay, and sequence partial failure. Mutation unknown => inspect/reconcile; pure read transport failure => safe new read request after health check.
- [ ] **Step 5: Add performance guidance**: group related mutations into modest sequences, use `$ref` for returned node IDs, avoid giant sequences, and verify logical groups with `get_nodes_info` rather than per-node readback.
- [ ] **Step 6: Keep `PROJECT_INSTRUCTIONS.md` constitutional**; do not copy timeout, sequence, or polling implementation details into project instructions unless a trigger reference must change.
- [ ] **Step 7: Re-run Skill tests** and verify pass.
- [ ] **Step 8: Commit** as `docs: optimize Remote Figma execution workflow`.

### Task 14: Build Artifacts and Automated Regression Gate

**Files:**
- Rebuild: `dist/server.js`, `dist/remote-figma-client.js`, declarations/maps and matching CJS artifacts generated by tsup.
- Test: all existing and new test files.

**Interfaces:**
- Built Remote client and MCP server must match current source at the final feature SHA.

- [ ] **Step 1: Run all focused Remote-client tests**: `bun test tests/remote-client-protocol.test.ts tests/remote-client-request-registry.test.ts tests/remote-client-broker.test.ts tests/remote-client-sequence.test.ts tests/remote-client-session.test.ts tests/remote-client-process.test.ts`.
- [ ] **Step 2: Run focused MCP/plugin tests** covering FigmaConnection, tool errors, batch node reads, plugin harness/UI, page creation, and Skill contracts.
- [ ] **Step 3: Run `bun run build`** and verify ESM/CJS/DTS outputs include the updated Remote client and server.
- [ ] **Step 4: Run nested gate**: `Set-Location src\mcp_server; bun install --frozen-lockfile; bun run build; bun audit; Set-Location ..\..`.
- [ ] **Step 5: Run `bun run security:check`** and record exact pass/fail counts; do not substitute earlier branch/SHA results.
- [ ] **Step 6: Run built-client lifecycle smoke test** on an isolated relay: start `dist/remote-figma-client.js`, verify ready/start or plugin-not-connected, query status, send end, and verify owned server child plus relay port close.
- [ ] **Step 7: Commit rebuilt artifacts** with source changes if not already included in the relevant task commit, using `build: publish optimized Remote Figma bundles`.

### Task 15: Real Remote + Figma Performance Acceptance

**Files:**
- Runtime output only under `.remote-temp/figma/`; no source edits unless a measured defect is found and returned to the appropriate TDD task.

**Interfaces:**
- Uses the current feature SHA's built `dist/remote-figma-client.js`, current plugin files, and the Remote plugin without modification.

- [ ] **Step 1: Record pre-run identity**: branch, HEAD SHA, clean/dirty status, built file timestamps, Remote client command path, and absence of an old owned Figma session.
- [ ] **Step 2: Open the target Figma document and current development plugin**, then start one Remote Figma client and keep the same PID through the entire test.
- [ ] **Step 3: Verify Remote send semantics** by issuing event-mode `start/status` with `wait_for_prompt: false`; confirm no fixed prompt wait occurs and correlate output by exact request ID.
- [ ] **Step 4: Run a deliberately delayed test path if available through the harness or a naturally long read/export**. Confirm elapsed completion tracks real MCP work, not a 10/30-second Remote wait floor, and no write is resent while pending.
- [ ] **Step 5: Build a reference login-sized screen** using modest `sequence` groups and `$ref` parent IDs. Count Remote client commands, MCP tool calls, Figma command IDs, duplicate replays, and final node count.
- [ ] **Step 6: Batch-verify major nodes** with one `get_nodes_info` logical call, export the root through the client `export` action, and distinguish export success from actual image inspection.
- [ ] **Step 7: Exercise replay safety** with a harmless controlled duplicate request ID/payload and verify the plugin mutation count remains one. Do not test duplicate destructive deletion on user content.
- [ ] **Step 8: End the same PID explicitly** and verify `childClosed: true`, Remote client exit code 0, MCP server PID gone, managed relay process gone, and relay port not listening.
- [ ] **Step 9: Acceptance targets**: zero fixed 30-second waits, zero 502s, zero unconfirmed mutations, zero blind resends, zero duplicate nodes; target at most 10 Remote client commands for the design workflow excluding separately reported session-management overhead.
- [ ] **Step 10: Record measured timing** using client `queueWaitMs`, `mcpElapsedMs`, `totalElapsedMs` separately from Remote tool-observed waits. Never describe Remote polling latency as MCP internal time.

### Task 16: Final Verification and Handover

**Files:**
- No new implementation files unless verification finds a defect.

- [ ] **Step 1: Run `git status --short --branch`, `git diff --check`, and `git log -1 --oneline`** in the optimization worktree.
- [ ] **Step 2: Re-run the complete required gate at the final SHA** if any file changed after Task 14.
- [ ] **Step 3: Compare `git rev-parse HEAD` with the SHA used for the real Figma acceptance**; if different, repeat the affected runtime verification.
- [ ] **Step 4: Report repository/worktree, branch, start/final SHA, changed files by purpose, every build/test result, skipped checks, real Figma evidence, known residual exactly-once limitation, and final worktree state.
- [ ] **Step 5: Do not merge, push, remove either worktree, or delete branches without explicit user approval.**
