# Remote Figma Workflow Design

## Goal

Allow an agent that only knows the repository Skill to perform reliable Figma work through Remote without constructing raw MCP JSON-RPC messages or searching source code for tool names.

## Scope

This change adds four cooperating pieces:

1. A long-running, line-oriented Remote Figma client that owns `dist/server.js` through the official MCP TypeScript SDK.
2. A self-contained `skills/remote-figma/SKILL.md` plus a task-to-tool guide and copyable project-instruction snippet.
3. Automatic Figma plugin reconnection while the plugin UI remains open and the relay appears later.
4. Session lifecycle and sequential-call guarantees so one web GPT conversation can keep one Figma session alive until the user explicitly ends it.

Large batch creation APIs, changes to the relay protocol, plugin ID, security limits, and general-purpose image understanding are out of scope.

## User-visible lifecycle

The user controls one Figma work session explicitly:

```text
Figma 작업 시작
  -> Remote starts dist/remote-figma-client.js
  -> client connects to dist/server.js
  -> MCP initialize happens inside the SDK
  -> client caches tools/list
  -> client calls prepare_figma
  -> session stays alive

Natural-language Figma requests
  -> the same Remote process receives describe/call/export commands
  -> calls are executed sequentially
  -> created or modified nodes are read again

Figma 작업 종료
  -> client closes MCP transport
  -> server.js receives stdio EOF and releases its lease/presence
  -> client verifies the child process closed and exits
```

Only one conversation should own the session at a time. A second session receives the existing relay's `plugin_busy` result rather than replacing the first lease.

## Remote client protocol

Remote starts one interactive process:

```powershell
bun run dist/remote-figma-client.js
```

Input and output are newline-delimited JSON. Every command carries an `id`, and every response echoes it.

Supported actions:

- `help`: return protocol usage.
- `start`: spawn/connect the MCP server, cache `tools/list`, and call `prepare_figma`.
- `prepare`: retry only `prepare_figma` while retaining the same session.
- `status`: report client state and secret-free relay status.
- `tools`: return tool names, descriptions, annotations, and required fields.
- `describe`: return the exact input schema for named tools.
- `call`: validate the tool name and required arguments, then invoke it.
- `export`: call `export_node_as_image`, write the binary under the repository's `.remote-temp/figma/` directory or another explicitly supplied workspace path, and return metadata without printing base64.
- `end`: close the MCP client and child server, confirm closure, emit the final response, and exit.

All commands are processed by one queue. Multiple input lines may arrive quickly, but the next command starts only after the previous command completes. This prevents non-deterministic Figma write ordering.

## Tool discovery and agent behavior

The Skill treats the live MCP tool catalog as the source of truth.

- `start` must happen before design calls.
- `tools` or `describe` must be used instead of guessing names or searching `server.ts`.
- Before an unfamiliar call, the agent must request the exact schema with `describe`.
- The Skill includes a stable task-to-tool decision table so an unfamiliar agent knows which tool group to inspect.
- Required arguments are checked by the Remote client before the MCP request.

## Figma structure rules

Visual containment must match the Figma node tree.

- Create the parent first and wait for its returned node ID.
- Pass that ID as `parentId` for every visually contained child.
- Do not place sibling nodes at overlapping coordinates to imitate containment.
- Button labels belong to button frames; card content belongs to card frames; chart items belong to chart containers.
- Dependent writes are sequential even if the agent submits commands quickly.
- Major containers must be verified with `get_node_info`; empty `children` is an error when children were intended.

## Verification

For changed nodes:

1. Re-read with `get_node_info` or `get_nodes_info`.
2. Check names, geometry, text, parent/children, and intended page.
3. For screen-level creation or substantial visual changes, use `export` to produce a reduced-scale image file.
4. The current Remote connector cannot visually inspect a local binary image. The Skill must report the exported path and distinguish export verification from actual visual review. It must not claim visual inspection unless an image-capable local tool was actually used.
5. Finish by selecting or focusing the result when appropriate.

## Plugin automatic reconnection

Running the development plugin is considered user intent to connect.

- The plugin attempts immediately on startup.
- If the relay is not listening, it shows `Waiting for relay` and retries with capped backoff.
- One socket attempt exists at a time.
- Successful registration resets the retry counter and cancels timers.
- Unexpected disconnect schedules another retry.
- Manual Disconnect disables automatic retry until Connect is pressed or the plugin is rerun.
- Fatal states (`plugin_conflict`, `protocol_mismatch`) stop automatic retry and remain actionable.

## Error handling

The client emits one structured error response rather than stack traces on stdout. Server logs stay on stderr.

- Command before `start`: `session_not_started`.
- Repeated `start`: return current state without spawning a second server.
- Unknown tool: `unknown_tool` and suggest `tools`/`describe`.
- Missing required input: `invalid_arguments` with missing property names.
- `prepare_figma` non-ready states remain visible without discarding the session.
- `end` is idempotent.
- EOF, SIGINT, and SIGTERM close the MCP transport once.

## Repository integration

- Source entry: `src/remote-client/main.ts` and focused supporting modules.
- Built entry: `dist/remote-figma-client.js` and CJS/type artifacts via tsup.
- Package script: `bun run remote:figma`.
- Skill: `skills/remote-figma/SKILL.md`.
- Tool guide: `skills/remote-figma/TOOL_GUIDE.md`.
- Project-instruction snippet: `skills/remote-figma/PROJECT_INSTRUCTIONS.md`.
- README/USAGE and repository `AGENTS.md` document the explicit session workflow.

## Security and compatibility

- No relay secrets, channel names, lease IDs, full image base64, or design payloads are logged.
- Export paths must resolve inside the current repository workspace unless an explicitly configured allowed workspace root is supplied.
- Existing MCP tool contracts and managed relay protocol remain unchanged.
- The plugin continues binding only to the configured localhost relay port.
