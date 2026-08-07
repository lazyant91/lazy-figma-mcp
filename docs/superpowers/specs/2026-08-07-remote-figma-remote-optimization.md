# Remote Figma Remote Optimization Design

## Goal

Optimize the existing Remote-owned Figma workflow for the actual ChatGPT Remote process model without modifying the Remote plugin itself. Remove prompt-wait latency, make ambiguous completion safe, reduce Remote/MCP/Figma roundtrips, and add enough observability to distinguish Remote transport wait from real MCP/Figma execution time.

## Evidence and Root Cause

The real login-screen run showed 17 successful MCP/Figma calls that still consumed roughly the Remote prompt wait limit. Two writes timed out at the Remote boundary but were later confirmed applied in Figma, and one subsequent connector call returned 502. After switching Remote interaction to `wait_for_prompt: false` with short output polling, the 30-second wait disappeared and the remaining run reported zero Remote timeouts, zero 502s, zero unconfirmed commands, and zero duplicate resends.

A local Remote reproduction confirmed the behavioral mismatch: a long-lived process emitted its JSON result after about 237 ms, but `wait_for_prompt: true` continued waiting until the configured timeout because no shell prompt returned. With `wait_for_prompt: false`, `interact_with_process` behaved as a send-only operation and returned immediately. Therefore the root cause is completion-signal mismatch, not Figma compute latency.

## Current Architecture

```text
Web GPT
  -> Remote.start/interact/read
  -> long-running dist/remote-figma-client.js
  -> MCP SDK Client + StdioClientTransport
  -> dist/server.js
  -> managed WebSocket relay
  -> Figma Desktop plugin
  -> active Figma document
```

The long-running client remains the correct lifecycle model because one user-owned Figma session must survive multiple natural-language tasks until explicit `end`.

## Responsibility Boundaries

### Remote

Remote is command delivery and output observation only. `Remote.interact_with_process` must use `wait_for_prompt: false`; its timeout/no-wait result is never interpreted as Figma success or failure. `Remote.read_process_output` observes client events and final responses by request ID.

### Remote Figma Client

The client becomes a reliable session broker. It owns request identity, deduplication, execution ordering, response replay, sequence execution, timing, and conversion of MCP outcomes into stable Remote-facing states.

### MCP Server and FigmaConnection

The MCP layer owns tool semantics, request timeout policy, progress propagation, and Figma relay roundtrips. Tool failures must be represented as MCP tool errors instead of successful text that happens to contain an error message.

### Figma Plugin

The plugin remains the document-mutation endpoint. It gains session-scoped command deduplication, stable command correlation, normalized progress, and additive create options that remove redundant setter calls.

## Remote-Facing Request State

Execution requests use an explicit state machine:

```text
received -> queued -> running -> succeeded
                          \-> failed
                          \-> completion_unknown
```

`accepted` means the client has registered the request identity. From that point a write must not be blindly resent. Only a matching final `succeeded`, `failed`, or `completion_unknown` event decides the outcome.

`completion_unknown` is reserved for mutations that may have reached Figma but lost their final acknowledgement because of timeout, transport loss, or process failure after dispatch. Recovery is document reconciliation, not automatic retry.

## Backward-Compatible Protocol Evolution

Existing v1-shaped commands remain valid. Execution actions gain optional `responseMode: "final" | "events"`, defaulting to `final`. The Remote Skill uses `events`.

New management action:

```json
{"id":"status-1","action":"request_status","requestId":"create-email"}
```

It reads only the client registry and bypasses the Figma execution queue.

For event mode the client emits newline-delimited JSON such as:

```json
{"id":"create-email","event":"accepted","state":"queued"}
{"id":"create-email","event":"running","state":"running"}
{"id":"create-email","event":"completed","ok":true,"state":"succeeded","result":{}}
```

Progress events may appear between running and completed. Stdout stays machine-readable; diagnostics remain on stderr.

## Request Registry and Idempotency

Each client request stores:

- request ID
- canonical payload fingerprint
- action and mutation/read classification
- state and timestamps
- final result or error
- sequence step results when applicable

Same ID + same payload while running returns current state without dispatching another MCP call. Same ID + same completed payload replays the cached result. Same ID + different payload fails with `request_id_conflict` before Figma dispatch.

The client registry is memory-scoped to the explicit Remote Figma session. Persistent disk journaling is intentionally excluded.

For stronger duplicate protection, the logical operation identity is propagated through MCP to the plugin. The plugin keeps a session-scoped in-flight/completed command cache. Repeated command identity must not repeat the mutation while the plugin process remains alive. Remote operation IDs must therefore be unique per logical operation and reused only for an intentional replay of that exact operation. This protects duplicate delivery and can protect a client/MCP restart only when the caller deliberately reuses the same operation ID; otherwise restart recovery still requires document reconciliation. This is bounded session-scoped at-most-once protection, not a distributed exactly-once transaction.

## Non-Blocking Input and Serialized Mutation

The current `for await (...) { await executeCommand(...) }` loop prevents the client from reading management commands while a long MCP operation is running. Input ingestion and execution are separated.

The broker accepts and registers commands immediately, while one execution queue preserves deterministic Figma ordering. `request_status` and duplicate-ID checks are handled outside the mutation queue. Figma writes remain serial even when multiple commands are accepted quickly.

`end` stops accepting new executable work, lets the currently running operation settle, cancels queued-but-unstarted client work, closes the MCP transport, verifies the owned server child is closed, then exits. Arbitrary mid-mutation cancellation is excluded because Figma mutations are not transactional.

## Sequence and Reference Execution

New Remote-client action `sequence` reduces Remote roundtrips while keeping MCP/Figma execution ordered. It is a client feature, not a public MCP tool.

Each step has a stable step ID and may reference earlier step results with a restricted path form such as:

```json
{"$ref":"card.nodeIds.0"}
```

Only prior step IDs, object keys, and numeric array indices are supported. Forward references, arbitrary expressions, prototype properties, environment access, and file references are rejected before dispatch.

Sequence defaults to stop-on-error. It is not transactional and performs no automatic rollback. A failure after successful earlier steps returns `partial_failure` with completed step results, the failed step, and unstarted steps so the caller can resume or reconcile safely.

Sequence identity is also replay-safe: completed steps for the same sequence ID/payload are not blindly repeated.

## Roundtrip Reduction

### Remote roundtrips

Use `sequence` for small logical groups instead of one Remote input per MCP call. Prefer 5-8 meaningful Remote commands for a screen-level build rather than 20-30 tiny calls. Avoid one giant 50-step sequence because failure recovery and model-generated references become fragile.

### Figma roundtrips

`get_nodes_info` currently fans out N `get_node_info` relay requests in the MCP server even though the plugin already implements a true `get_nodes_info(nodeIds)` command. Change the server to one relay command and preserve the existing MCP result shape.

### Create consolidation

Add backward-compatible optional `cornerRadius` to `create_frame` and `create_rectangle` so common create-then-radius sequences collapse to one Figma command. Additional create options are deferred until real usage demonstrates repeated setter patterns.

### Verification batching

Immediate verification is required only when the next dependent operation needs the returned identity or when an ambiguous mutation must be reconciled. Otherwise complete a logical group first, then verify major nodes with `get_nodes_info` in one batch.

## Timeout and Progress Policy

Timeouts are separate responsibilities, never one shared number.

### Remote I/O wait

Remote interaction wait is short and non-semantic. The Skill uses `wait_for_prompt: false` and a short bounded interaction wait, then observes output by request ID. Remote timeout or `no_wait` never means MCP/Figma failure.

### Standard MCP/Figma operation

Initial policy:

- Figma command inactivity timeout: 30 seconds
- MCP request safety cap: approximately 40 seconds

The MCP client cap must be longer than the downstream Figma timeout so a downstream timeout can be returned instead of being pre-empted by the SDK.

### Progress-capable long operation

Initial policy:

- initial inactivity: 30 seconds
- progress inactivity: 60 seconds
- absolute maximum: 180 seconds

Use MCP SDK request options including progress callbacks, reset-on-progress, and an absolute maximum. Progress proves liveness but never permits an infinite operation.

### Export

Export gets a separate long policy because it may legitimately be expensive without progress. Initial design target: 90-second Figma-side allowance and a 110-120 second MCP cap, refined after measurement.

### Prepare

Prepare retains phase-aware relay startup, plugin wait, join, and document-roundtrip handling instead of inheriting a generic mutation timeout.

## End-to-End Progress

The repository already carries plugin `command_progress` through UI and relay to `FigmaConnection`, where it currently resets only the internal timeout. Extend that path to MCP standard progress notifications, SDK `onprogress`, and Remote client progress events.

Progress correlation uses the explicit operation/request ID carried with the command. The UI's mutable `activeRequestId` must not be the primary correlation mechanism.

Normalize progress to explicit `processedItems`, `totalItems`, and a 0-100 `progressPercent`. Existing code currently mixes 0-1 and 0-100 conventions, so the contract must be made consistent.

## Error Semantics

Many current MCP tool handlers catch exceptions and return text beginning with `Error ...` without `isError: true`. That can make the Remote client report `ok: true` for a failed Figma operation. Introduce shared success/failure result helpers and mark tool execution failures with MCP `isError: true` while preserving useful human-readable text.

The Remote client promotes MCP tool errors to stable client failures. The caller should not need to inspect `result.isError` or parse error strings.

Stable error families:

- protocol: `invalid_json`, `invalid_command`, `request_id_conflict`, `invalid_step_reference`
- client state: `session_not_started`, `session_ended`, `unknown_tool`, `invalid_arguments`
- tool: `tool_error`
- transport: `transport_error`
- ambiguous mutation: `completion_unknown`
- sequence: `sequence_partial_failure`

Pure reads may be retried with a new request ID after the session is confirmed healthy. Mutations that become `completion_unknown` are never auto-retried; inspect the document and reconcile first.

## Output Normalization and Observability

Client responses expose timing that distinguishes queue delay from actual MCP execution:

```json
{"timing":{"queueWaitMs":2,"mcpElapsedMs":84,"totalElapsedMs":86}}
```

Do not claim these values are plugin-only execution time. They are measured at the Remote client/MCP boundary.

Avoid duplicating the same large payload in `text`, `data`, and `content`. Prefer structured data when available, retain only meaningful text, and continue omitting image base64 from stdout. This reduces Remote output pressure and model context usage.

## Skill Behavior

`skills/remote-figma/SKILL.md` must explicitly teach:

- `interact_with_process` with `wait_for_prompt: false`
- Remote interaction result is transport observation, not Figma completion
- match response/event IDs exactly
- once `accepted` is seen, never blindly resend a write
- poll/read output until final state for dependent operations
- use `sequence` for logical groups, not giant whole-document transactions
- use batch verification after logical groups
- reconcile `completion_unknown` before any mutation retry
- distinguish export file creation from visual inspection

The existing 30-second Remote prompt-wait pattern must not remain in examples.

## File-Level Design

Primary new Remote-client modules:

- `src/remote-client/request-registry.ts`: request fingerprints, state transitions, replay and conflict detection.
- `src/remote-client/broker.ts`: non-blocking command admission, management actions, execution queue, event emission.
- `src/remote-client/sequence.ts`: sequence validation, restricted references, partial results, safe resume/replay.
- `src/remote-client/operation-policy.ts`: read/mutation classification and standard/long/export MCP timeout policies.

Existing modules retain focused responsibilities:

- `main.ts`: process lifecycle, readline, signals, stdout writer.
- `protocol.ts`: backward-compatible command/event schemas.
- `session.ts`: MCP SDK adapter, tool catalog, calls, export, session lifecycle.

Shared and MCP-side focused modules are also added: `src/remote-operation.ts` for the operation metadata key/reader, `src/mcp_server/tool-result.ts` for explicit MCP success/error results, and `src/mcp_server/node-info-service.ts` for the one-roundtrip batch node read. MCP/plugin changes remain additive or internal unless explicitly noted. Existing tool names and existing required inputs remain valid.

## Acceptance Criteria

Automated:

- legacy client commands still work
- duplicate request ID/payload causes only one mutation dispatch
- duplicate completed request replays result
- conflicting duplicate ID fails before dispatch
- request status remains available during a simulated long operation
- sequence references prior node IDs correctly and stops on partial failure
- `get_nodes_info(N)` produces one plugin relay command
- MCP tool failures surface as client `ok: false`
- progress resets inactivity while absolute maximum still bounds work
- create frame/rectangle accept optional corner radius without breaking old calls
- Skill tests reject prompt-wait and blind-retry guidance

Real Remote + Figma acceptance:

- zero fixed 30-second prompt waits
- zero blind duplicate resends
- zero duplicate nodes in the reference workflow
- zero Remote timeout/502/unconfirmed mutation in the corrected path
- a deliberately slow operation completes near its real execution time rather than the Remote wait limit
- reference screen workflow targets 10 or fewer Remote client commands, excluding clearly reported session-management overhead where appropriate
- explicit `end` still verifies child closure and relay shutdown

## Explicit Non-Goals

- modifying the Remote plugin
- arbitrary concurrent Figma writes
- destructive automatic rollback
- arbitrary mutation cancellation
- a general `build_tree` DSL
- persistent on-disk idempotency journals
- changing the plugin ID or relaxing relay/security limits
- GitHub Actions

## Residual Limitation

This design cannot provide a distributed exactly-once transaction. If the plugin crashes after mutating the document but before caching/returning the result, or if a new client cannot deliberately reuse the original unique operation ID, the next session must reconcile document state before retry. The system provides bounded session-scoped duplicate protection and explicit ambiguity rather than pretending these failure modes are impossible.
