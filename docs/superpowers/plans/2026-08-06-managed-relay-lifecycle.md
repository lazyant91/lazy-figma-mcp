# Managed Relay Lifecycle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lazy Figma MCP가 각 Codex STDIO MCP 시작과 동시에 사용자 단위 singleton relay를 자동 확보하고, Figma 플러그인의 비공개 채널을 control API로 얻어 실제 문서 왕복까지 자동 준비하며, 마지막 MCP가 사라지면 정해진 유예 시간 안에 relay와 3055 포트를 정상 정리하도록 구현한다.

**Architecture:** `relay-contract`가 관리 프로토콜을 단일 정의하고, loopback `socket` 서버가 plugin registry·lease·presence·control API를 소유한다. 별도 `relay-daemon` 프로세스가 runtime state와 listener 수명을 책임지며, 각 STDIO MCP의 `RelayManager`가 startup lock, daemon 재사용/기동, heartbeat를 관리한다. `FigmaConnection`과 `ManagedFigmaWorkflow`는 channel·token·lease를 외부에 노출하지 않은 채 acquire → managed join → `get_document_info`를 수행한다.

**Tech Stack:** Bun 1.x, TypeScript 5.9, `Bun.serve`, `ws`, `@modelcontextprotocol/sdk`, Zod 3, `bun:test`, tsup, Figma Plugin API, Windows per-user runtime files.

## Global Constraints

- 현재 브랜치 `codex/managed-relay-lifecycle`에서만 작업하고 `main`을 직접 변경하지 않는다.
- 현재 127.0.0.1:3055를 점유한 구형 `bun socket` 프로세스는 Task 10의 검증된 마이그레이션 전까지 종료하지 않는다.
- plugin ID, `documentAccess: "dynamic-page"`, 기존 MCP 도구 이름·입력 schema·결과 shape, transport payload/security limit은 유지한다.
- 자동 관리 daemon은 항상 `127.0.0.1`에 bind한다. 기존 `FIGMA_MCP_ALLOW_REMOTE=1`은 수동 개발 relay에만 남긴다.
- stdout은 MCP protocol 전용이다. MCP 및 daemon 진단은 stderr 또는 runtime log로 보내며 token, channel, lease ID를 기록하지 않는다.
- 행동 변경은 반드시 실패 테스트 → 최소 구현 → 통과 테스트 순서로 진행한다.
- MCP source 변경 후 root 및 nested build를 모두 수행하고, 실제 왕복 전에는 실행 중인 MCP client가 새 bundle을 사용하도록 재시작한다.
- 실제 Figma Desktop 왕복은 현재 manifest, 현재 build, 현재 SHA로 수행했을 때만 완료로 보고한다.

---

## File Responsibility Map

| File | Responsibility |
|---|---|
| `src/relay-contract.ts` | protocol v2 상수, data/control message parser, ID validation, 공개 status/result 타입 및 secret-free serialization |
| `src/socket-security.ts` | 기존 relay payload validation과 protocol-v2 envelope 연결; 기존 transport limit 및 redacted summary 유지 |
| `src/socket.ts` | WebSocket forwarding, 단일 plugin registry, reservation/bound lease, authenticated control API, presence TTL과 idle shutdown trigger |
| `src/relay-runtime.ts` | per-user runtime path, atomic `relay.json`, nonce-safe cleanup, exclusive startup lock와 stale lock 판정 |
| `src/relay-daemon.ts` | managed loopback relay entry point, state publication, file logging, signal/idle shutdown 및 listener cleanup |
| `src/mcp_server/relay-manager.ts` | health classification, singleton ensure/start lock, hidden detached spawn, presence/heartbeat, control client |
| `src/mcp_server/figma-connection.ts` | managed data WebSocket, pending command lifecycle, managed join, disconnect rejection와 lease release |
| `src/mcp_server/managed-figma-workflow.ts` | `prepare_figma`, status, shutdown, requested-channel compatibility orchestration and error mapping |
| `src/mcp_server/managed-tools.ts` | 세 managed MCP tool의 schema/description/handler 등록 |
| `src/mcp_server/server.ts` | 기존 tool registry를 보존하면서 manager/connection/workflow 조립, non-blocking bootstrap, graceful MCP disposal |
| `src/mcp_server/tsconfig.json` | root shared relay modules를 포함하는 nested type-check 범위 |
| `src/plugin/ui.html` | protocol-v2 plugin registration, 기존 1회 자동 Connect와 수동 retry, conflict/mismatch UI |
| `tsup.config.ts`, `package.json` | `server`와 `relay-daemon` ESM/CJS 산출물 및 실행 script |
| `USAGE.md` | 새 자동 준비 workflow, 오류별 사용자 조치, lifecycle/port 정리 설명 |
| `C:\Users\lky57\.codex\AGENTS.md` | 전역 trigger와 Figma Desktop 사용자 책임 경계 |
| `C:\Users\lky57\.codex\skills\lazy-figma-mcp\SKILL.md` | `prepare_figma` 우선 recipe; terminal/Computer Use/channel 복사 제거 |
| `C:\Users\lky57\.codex\skills\lazy-figma-mcp\agents\openai.yaml` | 전역 Skill 표시명과 기본 prompt 검증 |

---

## Task 1: Define the managed relay protocol contract

**Files:**

- Create: `src/relay-contract.ts`
- Modify: `src/socket-security.ts`
- Modify: `src/mcp_server/tsconfig.json`
- Create: `tests/relay-contract.test.ts`
- Modify: `tests/socket-security.test.ts`

- [ ] **Step 1: Write failing contract tests for plugin registration and managed MCP join**

```ts
import { describe, expect, test } from "bun:test";
import {
  MANAGED_RELAY_PROTOCOL_VERSION,
  parseManagedEnvelope,
} from "../src/relay-contract";

describe("managed relay protocol", () => {
  test("accepts one protocol-v2 plugin registration", () => {
    expect(parseManagedEnvelope(JSON.stringify({
      type: "register",
      role: "figma-plugin",
      protocolVersion: MANAGED_RELAY_PROTOCOL_VERSION,
      instanceId: "plugin-550e8400-e29b-41d4-a716-446655440000",
      channel: "channel_12345678",
    }))).toMatchObject({ type: "register", role: "figma-plugin" });
  });

  test("accepts a managed join only with a valid lease", () => {
    expect(parseManagedEnvelope(JSON.stringify({
      type: "join",
      role: "mcp",
      channel: "channel_12345678",
      leaseId: "lease_0123456789abcdef0123456789abcdef",
    }))).toMatchObject({ type: "join", role: "mcp" });
    expect(() => parseManagedEnvelope(JSON.stringify({
      type: "join", role: "mcp", channel: "channel_12345678",
    }))).toThrow("leaseId");
  });
});
```

- [ ] **Step 2: Run the new tests and confirm the missing module/failing behavior**

Run: `bun test tests/relay-contract.test.ts tests/socket-security.test.ts`

Expected: FAIL because `src/relay-contract.ts` and protocol-v2 parsers do not exist.

- [ ] **Step 3: Implement the protocol constants, discriminated types and strict parsers**

Use these public shapes as the source of truth:

```ts
export const RELAY_SERVICE_ID = "lazy-figma-mcp-relay";
export const MANAGED_RELAY_PROTOCOL_VERSION = 2 as const;

export type PluginRegistration = {
  type: "register";
  role: "figma-plugin";
  protocolVersion: 2;
  instanceId: string;
  channel: string;
};

export type ManagedMcpJoin = {
  type: "join";
  role: "mcp";
  channel: string;
  leaseId: string;
  id?: string;
};

export type AcquireRequest = {
  clientId: string;
  requestedChannel?: string;
};

export type ShutdownRequest = {
  clientId: string;
  force?: boolean;
};

export type PrepareFigmaStatus =
  | "ready"
  | "plugin_not_connected"
  | "plugin_busy"
  | "plugin_conflict"
  | "relay_port_conflict"
  | "legacy_relay_detected"
  | "relay_unhealthy"
  | "protocol_mismatch"
  | "roundtrip_failed";
```

Centralize validation for `clientId`, `instanceId`, `leaseId` and nonce as 8–128 character URL-safe values, keep the existing 8–64 channel rule, reject extra role/version combinations, and keep legacy `join|message|progress_update` parsing compatible in `parseRelayEnvelope`.

Adjust the nested `src/mcp_server/tsconfig.json` `rootDir`/`include` so `relay-contract.ts` and later `relay-runtime.ts` can be type-checked from `mcp_server` without copying protocol definitions. The nested build may emit under its private `dist/mcp_server` tree; the distributable entry remains the root tsup `dist/server.js`.

- [ ] **Step 4: Add tests for malformed roles, versions, identifiers and secret-free public status**

```ts
test("never serializes control secrets in public status", () => {
  const publicStatus = toPublicRelayStatus({
    running: true,
    protocolVersion: 2,
    presenceCount: 1,
    pluginConnected: true,
    leaseActive: true,
    controlToken: "do-not-leak",
    channel: "secret-channel",
    leaseId: "secret-lease",
  });
  expect(JSON.stringify(publicStatus)).not.toMatch(/do-not-leak|secret-channel|secret-lease/);
});
```

- [ ] **Step 5: Run focused tests and type/build checks**

Run: `bun test tests/relay-contract.test.ts tests/socket-security.test.ts`

Run: `bun run build`

Expected: PASS; generated declarations expose the same contract types without widening protocol version `2` to arbitrary numbers.

- [ ] **Step 6: Commit the contract slice**

```powershell
git add src/relay-contract.ts src/socket-security.ts src/mcp_server/tsconfig.json tests/relay-contract.test.ts tests/socket-security.test.ts
git commit -m "feat: define managed relay protocol"
```

---

## Task 2: Add plugin registry, lease and authenticated control API to the relay

**Files:**

- Modify: `src/socket.ts`
- Modify: `tests/socket-relay.test.ts`
- Create: `tests/relay-control.test.ts`

- [ ] **Step 1: Add a failing integration helper for a managed relay**

```ts
function startManagedRelay(overrides = {}) {
  const shutdowns: string[] = [];
  const relay = startRelayServer({
    hostname: "127.0.0.1",
    port: 0,
    logger: silentLogger,
    managed: {
      instanceNonce: "nonce_0123456789abcdef0123456789abcdef",
      controlToken: "token_0123456789abcdef0123456789abcdef0123456789abcdef",
      presenceTtlMs: 90,
      reservationTtlMs: 50,
      shutdownGraceMs: 30,
      onIdleShutdown: () => shutdowns.push("idle"),
    },
    ...overrides,
  });
  servers.push(relay.server);
  return { relay, shutdowns };
}
```

- [ ] **Step 2: Write failing tests for health and bearer authentication**

Assert:

```ts
expect(await getJson(port, "/healthz")).toEqual({
  service: RELAY_SERVICE_ID,
  protocolVersion: 2,
  instanceNonce: "nonce_0123456789abcdef0123456789abcdef",
  ready: true,
});
expect((await fetch(url("/control/status"))).status).toBe(401);
expect((await authorizedGet("/control/status")).body).toMatchObject({
  presenceCount: 0,
  pluginConnected: false,
  leaseActive: false,
});
```

The authenticated status response must not contain `controlToken`, `channel`, `leaseId` or plugin `instanceId`.

- [ ] **Step 3: Run the control tests and verify failure**

Run: `bun test tests/relay-control.test.ts`

Expected: FAIL because `/healthz` and `/control/*` return 404.

- [ ] **Step 4: Implement managed server state without changing legacy forwarding**

Extend `RelaySocketData` and server options with explicit roles and managed state:

```ts
type RelaySocketData = {
  channel: string | null;
  role: "unregistered" | "figma-plugin" | "mcp" | "legacy";
  boundLeaseId: string | null;
  messageWindowStartedAt: number;
  messageCount: number;
};

type ManagedRelayOptions = {
  instanceNonce: string;
  controlToken: string;
  presenceTtlMs?: number;
  reservationTtlMs?: number;
  shutdownGraceMs?: number;
  onIdleShutdown(): void | Promise<void>;
};
```

Keep exactly one `activePlugin`, one reservation/bound lease and a `Map<clientId, lastSeenAt>`. Associate each reservation with its requesting `clientId`. Plugin registration must reserve its generated channel in memory, never log the raw value, and reject a second plugin with `{ type: "error", code: "plugin_conflict" }` plus policy close. Record a redacted recent-conflict status long enough for `prepare_figma` to explain the rejection, but never replace the first plugin.

- [ ] **Step 5: Write failing tests for acquire and managed join atomics**

Test this sequence:

1. Plugin WebSocket sends protocol-v2 `register` and receives `plugin_registered`.
2. Two MCP client IDs register live presences.
3. Authorized `POST /control/acquire` for the first client returns an internal channel and lease.
4. A second acquire for the other client returns HTTP 409 with `plugin_busy`.
5. MCP WebSocket sends managed join with the first response and receives `managed_joined`.
6. A wrong or expired lease is rejected.
7. MCP socket close releases the bound lease, allowing a new acquire.

```ts
await heartbeat("mcp-client-a");
await heartbeat("mcp-client-b");
expect(await acquire(port, token, "mcp-client-a")).toMatchObject({ status: "acquired" });
expect((await acquireResponse(port, token, "mcp-client-b")).status).toBe(409);
expect(await acquireResponse(port, token, "mcp-client-b").then(readJson)).toMatchObject({
  status: "plugin_busy",
});
```

- [ ] **Step 6: Implement the control endpoints and lease state machine**

Implement:

```text
GET    /healthz
GET    /control/status
POST   /control/presence
DELETE /control/presence/:clientId
POST   /control/acquire
POST   /control/release
POST   /control/shutdown
```

Requirements:

- use timing-safe bearer comparison;
- reject non-loopback control requests and bodies over the dedicated small control limit;
- presence body is `{ clientId }`; acquire body is `{ clientId, requestedChannel? }`; release is `{ clientId, leaseId }`; shutdown is `{ clientId, force? }`;
- acquire requires that `clientId` currently has a live presence and accepts optional `requestedChannel` only for compatibility;
- non-forced shutdown is allowed only when the requesting `clientId` is the sole presence and no lease is active;
- reservation expires after 15 seconds in production;
- managed join atomically consumes a matching reservation and binds it to that MCP socket;
- plugin close clears registration and sends/closes the bound MCP socket so pending commands fail immediately; MCP close clears its bound lease;
- no endpoint except successful authenticated acquire returns channel or lease.

- [ ] **Step 7: Write failing lifecycle tests for presence, TTL and grace cancellation**

Cover all four transitions with injected short durations:

```ts
await heartbeat("mcp-a");
await removePresence("mcp-a");
await Bun.sleep(10);
await heartbeat("mcp-b");
await Bun.sleep(40);
expect(shutdowns).toEqual([]); // new presence cancelled grace

await removePresence("mcp-b");
await Bun.sleep(40);
expect(shutdowns).toEqual(["idle"]);
```

Also verify TTL expiry triggers idle shutdown and that a connected plugin or bound lease does not keep the relay alive when presence count reaches zero.

- [ ] **Step 8: Implement presence sweeps and shutdown grace**

Use an unref'd sweep timer. Start the 5-second production grace only on a transition from at least one presence to zero; do not let a newly launched relay with zero presences self-destruct before the first MCP registers. A new heartbeat cancels an active grace timer. Ensure `onIdleShutdown` is called once.

- [ ] **Step 9: Run relay tests including legacy regression coverage**

Run: `bun test tests/socket-security.test.ts tests/socket-relay.test.ts tests/relay-control.test.ts`

Expected: PASS, including the original two-peer forwarding, rate limit, max channel and progress-update cases.

- [ ] **Step 10: Commit the relay core**

```powershell
git add src/socket.ts tests/socket-relay.test.ts tests/relay-control.test.ts
git commit -m "feat: manage plugin leases in relay"
```

---

## Task 3: Implement secure per-user runtime state and startup lock

**Files:**

- Create: `src/relay-runtime.ts`
- Create: `tests/relay-runtime.test.ts`

- [ ] **Step 1: Write failing path and atomic-state tests in a temp directory**

```ts
test("publishes and removes only its own relay state", async () => {
  using temp = await makeTempRuntime();
  const store = createRelayRuntimeStore({ runtimeDir: temp.path });
  await store.writeState(stateA);
  expect(await store.readState()).toEqual(stateA);
  expect(await store.removeStateIfOwned(stateB.instanceNonce)).toBe(false);
  expect(await store.readState()).toEqual(stateA);
  expect(await store.removeStateIfOwned(stateA.instanceNonce)).toBe(true);
  expect(await store.readState()).toBeNull();
});
```

Assert the default Windows path resolves from `LOCALAPPDATA` to `LazyFigmaMCP\runtime`, and tests can override it with `LAZY_FIGMA_RUNTIME_DIR`.

- [ ] **Step 2: Run the runtime tests and verify failure**

Run: `bun test tests/relay-runtime.test.ts`

Expected: FAIL because no runtime store exists.

- [ ] **Step 3: Implement state schema and atomic publication**

```ts
export type RelayRuntimeState = {
  protocolVersion: 2;
  pid: number;
  port: number;
  instanceNonce: string;
  controlToken: string;
  startedAt: string;
};
```

Write to a same-directory unique temp file, flush/close, rename to `relay.json`, and best-effort delete only that temp file on failure. On POSIX, request `0600`; on Windows, keep the state under the current user's `LOCALAPPDATA`. Parsing must fail closed on malformed JSON, version, port or identifier values.

- [ ] **Step 4: Write failing cross-process lock tests**

Test:

- first exclusive create wins;
- a second live holder does not overwrite the lock;
- a dead holder younger than 5 seconds remains protected;
- only a dead holder older than 5 seconds can be removed as stale;
- release removes the lock only when holder `clientId` and nonce match.

```ts
const first = await store.tryAcquireStartupLock(clientA);
expect(first.acquired).toBe(true);
expect((await store.tryAcquireStartupLock(clientB)).acquired).toBe(false);
await first.release();
expect((await store.tryAcquireStartupLock(clientB)).acquired).toBe(true);
```

- [ ] **Step 5: Implement exclusive lock and stale-owner checks**

Use filesystem exclusive-create mode (`wx`). Store `{ pid, clientId, nonce, createdAt }`. Inject `isProcessAlive(pid)` and `now()` for deterministic tests. The PID check only authorizes stale lock removal; it must never become a process-kill path.

- [ ] **Step 6: Run tests and commit**

Run: `bun test tests/relay-runtime.test.ts`

Run: `bun run build`

```powershell
git add src/relay-runtime.ts tests/relay-runtime.test.ts
git commit -m "feat: add relay runtime state store"
```

---

## Task 4: Build the detached relay daemon and deterministic cleanup

**Files:**

- Create: `src/relay-daemon.ts`
- Modify: `tsup.config.ts`
- Modify: `package.json`
- Create: `tests/relay-daemon.test.ts`
- Modify: `tests/project-identity.test.ts`

- [ ] **Step 1: Write failing build identity assertions**

```ts
test("builds both MCP and relay daemon entry points", async () => {
  const config = await Bun.file("tsup.config.ts").text();
  expect(config).toContain("src/mcp_server/server.ts");
  expect(config).toContain("src/relay-daemon.ts");
  expect(packageJson.scripts["relay:daemon"]).toBeDefined();
});
```

- [ ] **Step 2: Write a failing daemon process test using an isolated runtime and port**

Spawn `bun run src/relay-daemon.ts` with:

```text
LAZY_FIGMA_RUNTIME_DIR=<temporary directory>
LAZY_FIGMA_RELAY_PORT=<reserved test port>
LAZY_FIGMA_PRESENCE_TTL_MS=120
LAZY_FIGMA_SHUTDOWN_GRACE_MS=40
```

Wait for `relay.json`, call `/healthz`, verify PID/port/nonce identity, send `SIGTERM`, then assert the child exits, the listener refuses connections, and only its matching `relay.json` is removed.

- [ ] **Step 3: Run focused tests and verify failure**

Run: `bun test tests/project-identity.test.ts tests/relay-daemon.test.ts`

Expected: FAIL because the daemon entry and output are missing.

- [ ] **Step 4: Implement the daemon entry point**

The daemon must:

```ts
const instanceNonce = randomSecret(16);
const controlToken = randomSecret(32);
const relay = startRelayServer({
  hostname: DEFAULT_RELAY_HOST,
  port,
  managed: {
    instanceNonce,
    controlToken,
    onIdleShutdown: () => shutdown("last_presence_gone"),
  },
  logger: runtimeFileLogger,
});
await runtime.writeState({
  protocolVersion: 2,
  pid: process.pid,
  port: relay.server.port,
  instanceNonce,
  controlToken,
  startedAt: new Date().toISOString(),
});
```

`shutdown(reason)` must be idempotent: stop accepting requests, close active WebSockets, stop the Bun server, remove state only if nonce matches, close the log handle, and allow process exit. Wire `SIGINT`, `SIGTERM`, control shutdown and idle shutdown through this one function. Never write secrets to the log.

- [ ] **Step 5: Configure stable build outputs**

Use named tsup entries:

```ts
entry: {
  server: "src/mcp_server/server.ts",
  "relay-daemon": "src/relay-daemon.ts",
},
format: ["cjs", "esm"],
```

Verify the output names are exactly:

```text
dist/server.js
dist/server.cjs
dist/relay-daemon.js
dist/relay-daemon.cjs
```

Do not change the package `bin` or Codex MCP command.

- [ ] **Step 6: Run process cleanup and build tests**

Run: `bun test tests/relay-daemon.test.ts tests/project-identity.test.ts`

Run: `bun run build`

Run: `Get-ChildItem dist\server.js,dist\server.cjs,dist\relay-daemon.js,dist\relay-daemon.cjs`

Expected: all four artifacts exist; the test daemon releases its test port and runtime state.

- [ ] **Step 7: Commit the daemon slice**

```powershell
git add src/relay-daemon.ts tsup.config.ts package.json tests/relay-daemon.test.ts tests/project-identity.test.ts
git commit -m "feat: add managed relay daemon"
```

---

## Task 5: Implement the MCP relay manager and singleton bootstrap

**Files:**

- Create: `src/mcp_server/relay-manager.ts`
- Create: `tests/relay-manager.test.ts`
- Create: `tests/relay-manager.integration.test.ts`

- [ ] **Step 1: Define dependency seams and write failing health classification tests**

Construct the manager with injected runtime store, `fetch`, spawn, sleep and timers:

```ts
export type RelayEnsureCode =
  | "ready"
  | "relay_port_conflict"
  | "legacy_relay_detected"
  | "relay_unhealthy"
  | "protocol_mismatch";

export class RelayManager {
  bootstrap(): Promise<RelayEnsureResult>;
  ensureReady(timeoutMs?: number): Promise<RelayEnsureResult>;
  inspect(): Promise<RelayPublicStatus>;
  acquire(requestedChannel?: string): Promise<AcquireResult>;
  release(leaseId: string): Promise<void>;
  shutdown(force?: boolean): Promise<ShutdownResult>;
  dispose(): Promise<void>;
}
```

Table-drive tests for:

| Probe result | Runtime state | Expected code |
|---|---|---|
| connection refused | none/stale | spawn path |
| `/healthz` correct and identity matches | valid | `ready` |
| root body equals old `WebSocket relay running`, no v2 health | absent | `legacy_relay_detected` |
| listener responds with another service | any | `relay_port_conflict` |
| service ID matches, version differs | matching state | `protocol_mismatch` |
| state identifies relay but health times out | matching state | `relay_unhealthy` |

- [ ] **Step 2: Run manager unit tests and verify failure**

Run: `bun test tests/relay-manager.test.ts`

Expected: FAIL because `RelayManager` does not exist.

- [ ] **Step 3: Implement identity verification and authenticated control client**

Read `relay.json`, require health `service`, `protocolVersion`, `instanceNonce` and `port` to match, then use the state token only for that verified instance. Use a short abort timeout. Do not trust or terminate by PID alone. Keep control request details out of error messages.

- [ ] **Step 4: Write failing concurrency tests for startup lock and one spawn**

```ts
const [a, b] = await Promise.all([
  managerA.ensureReady(3_000),
  managerB.ensureReady(3_000),
]);
expect(a.code).toBe("ready");
expect(b.code).toBe("ready");
expect(fakeSpawner.calls).toHaveLength(1);
expect(a.instanceNonce).toBe(b.instanceNonce);
```

Also assert repeated `bootstrap()` on one manager returns the same in-flight Promise and does not start another heartbeat.

- [ ] **Step 5: Implement ensure/startup lock and hidden detached spawn**

Algorithm:

1. Probe health and verified state.
2. If absent, try exclusive startup lock.
3. If lock lost, poll health and lock every 50 ms for up to 3 seconds.
4. If lock won, probe again before spawning.
5. Spawn the sibling `relay-daemon.js`, using `windowsHide: true`, `detached: true`, ignored stdio, and `unref()`.
6. Poll until health and state identity match.
7. Always release only the owned startup lock.

Resolve the daemon path from `import.meta.url`/the built server directory, not from the current shell directory.

- [ ] **Step 6: Add failing presence and graceful-disposal tests**

Verify:

- presence registers immediately after ensure;
- heartbeat repeats every 30 seconds using fake timers;
- failed heartbeat records degraded state without a tight retry loop;
- a later `ensureReady()` recovers and re-registers;
- `dispose()` is idempotent and deletes only this manager's client ID;
- bootstrap failure is returned as state rather than terminating MCP.

- [ ] **Step 7: Implement heartbeat and lifecycle hooks as manager methods**

Generate one random client ID per MCP process. Register through `POST /control/presence`, schedule an unref'd 30-second heartbeat, and use the same endpoint for heartbeat refresh. `dispose()` stops the timer and best-effort deletes the presence. It must not call OS-level process termination.

- [ ] **Step 8: Add a live two-manager integration test**

With a temp runtime, test port and built/source daemon:

1. call two `ensureReady()` operations concurrently;
2. assert one relay PID/nonce and one listener;
3. dispose manager A and assert relay stays healthy with one presence;
4. dispose manager B and wait the injected grace;
5. assert `/healthz` refuses and `relay.json` is gone.

Use short test-only heartbeat/TTL/grace environment values; production defaults remain 30s/90s/5s.

- [ ] **Step 9: Run manager tests and commit**

Run: `bun test tests/relay-runtime.test.ts tests/relay-daemon.test.ts tests/relay-manager.test.ts tests/relay-manager.integration.test.ts`

```powershell
git add src/mcp_server/relay-manager.ts tests/relay-manager.test.ts tests/relay-manager.integration.test.ts
git commit -m "feat: supervise singleton relay from MCP"
```

---

## Task 6: Extract the Figma data connection and managed workflow

**Files:**

- Create: `src/mcp_server/figma-connection.ts`
- Create: `src/mcp_server/managed-figma-workflow.ts`
- Create: `tests/figma-connection.test.ts`
- Create: `tests/managed-figma-workflow.test.ts`

- [ ] **Step 1: Write failing `FigmaConnection` tests with a fake WebSocket factory**

Cover:

- managed join sends role/channel/lease but never logs them;
- command requires a completed managed join;
- `broadcast.message.result` resolves the matching pending request;
- progress refreshes the existing 60-second inactivity timeout;
- socket close rejects all pending requests immediately;
- disconnect calls lease release exactly once;
- no unconditional two-second reconnect timer remains.

```ts
await connection.connectManaged({
  port: 3055,
  channel: "channel_12345678",
  leaseId: "lease_0123456789abcdef0123456789abcdef",
});
expect(fakeSocket.sent[0]).toMatchObject({ type: "join", role: "mcp" });
await expect(connection.sendCommand("get_document_info", {})).resolves.toEqual(documentInfo);
```

- [ ] **Step 2: Run connection tests and verify failure**

Run: `bun test tests/figma-connection.test.ts`

Expected: FAIL because the class is not implemented.

- [ ] **Step 3: Move the existing WebSocket/pending-request behavior into the class**

Preserve the current request envelope and 30-second command timeout. Add an explicit managed-join acknowledgment wait before setting connected state. Remove implicit reconnect from socket `close`; recovery is driven by the next workflow preparation. Keep all channel/lease fields private and redact them from log summaries.

- [ ] **Step 4: Write failing workflow tests for every public outcome**

Use fake `RelayManager` and `FigmaConnection` instances to assert:

```ts
expect(await workflow.prepareFigma()).toEqual({
  status: "plugin_not_connected",
  message: expect.stringContaining("Figma Desktop"),
});
```

And the success order:

```text
manager.ensureReady(10s)
manager.acquire()
connection.connectManaged(channel, lease)
connection.sendCommand("get_document_info", {})
return ready with document/page summary
```

`ready` must be impossible before the document command resolves. On connect/roundtrip failure, call `connection.disconnect()` and `manager.release(leaseId)`, then return `roundtrip_failed`. Neither success nor failure result may include channel, control token or lease.

- [ ] **Step 5: Implement `ManagedFigmaWorkflow` and exact user-action messages**

`plugin_not_connected` must tell the user to open the target file and run the Lazy Figma MCP plugin, and to press Connect only if the initial automatic connection failed. `plugin_busy` and `plugin_conflict` must not steal or replace another connection. Relay errors map one-to-one to the approved status union.

After relay readiness, poll redacted status/acquire for at most 10 seconds so a plugin that is in the middle of its one automatic connection can register. Stop immediately for conflict, protocol, port and unhealthy errors; return `plugin_not_connected` when the plugin wait expires.

For compatibility:

```ts
async joinRequestedChannel(channel: string) {
  const acquired = await manager.acquire(channel);
  await connection.connectManaged(acquired);
  return { status: "joined", channel }; // user-supplied echo only
}
```

- [ ] **Step 6: Run focused tests and commit**

Run: `bun test tests/figma-connection.test.ts tests/managed-figma-workflow.test.ts`

```powershell
git add src/mcp_server/figma-connection.ts src/mcp_server/managed-figma-workflow.ts tests/figma-connection.test.ts tests/managed-figma-workflow.test.ts
git commit -m "feat: add managed Figma preparation workflow"
```

---

## Task 7: Wire managed tools and non-blocking bootstrap into the MCP server

**Files:**

- Create: `src/mcp_server/managed-tools.ts`
- Modify: `src/mcp_server/server.ts`
- Create: `tests/managed-tools.test.ts`
- Modify: `tests/mcp-security-contract.test.ts`
- Modify: `tests/server-page-contract.test.ts`

- [ ] **Step 1: Write failing registration tests for the three new tools**

Capture registrations through a small `ToolRegistrar` fake and assert:

```ts
expect(registrar.names()).toEqual(expect.arrayContaining([
  "prepare_figma",
  "get_relay_status",
  "shutdown_relay",
]));
expect(registrar.schema("prepare_figma")).toEqual({});
expect(registrar.schema("shutdown_relay")).toHaveProperty("force");
```

Call handlers against a fake workflow and verify returned text is JSON that omits channel/token/lease.

- [ ] **Step 2: Run tests and confirm the tools are absent**

Run: `bun test tests/managed-tools.test.ts tests/mcp-security-contract.test.ts`

Expected: FAIL on missing registrations.

- [ ] **Step 3: Implement thin managed tool registration**

Descriptions must make `prepare_figma` the automatic entry point and make `get_relay_status` explicitly read-only/non-starting. `shutdown_relay` accepts `{ force?: boolean }`; `force: false` refuses when other MCP presence or an active lease exists. Return stable machine-readable `status` plus a concise message.

- [ ] **Step 4: Replace server globals with the new connection and workflow**

In `server.ts`:

- instantiate one `RelayManager`, `FigmaConnection`, and `ManagedFigmaWorkflow`;
- replace the old global `ws`, `pendingRequests`, `currentChannel`, `connectToFigma`, `joinChannel`, `sendCommandToFigma` implementation with delegation to `FigmaConnection`;
- preserve every existing Figma tool's name/schema/result wrapper;
- route existing `join_channel(channel)` through `workflow.joinRequestedChannel(channel)` and preserve its success text with the user-provided channel;
- register the three new tools once.

- [ ] **Step 5: Write a failing startup-order test or extract a testable `startMcpServer`**

Assert the order is:

```ts
const bootstrapPromise = relayManager.bootstrap(); // starts, not awaited
await server.connect(transport);                    // STDIO becomes ready
void bootstrapPromise.then(reportBootstrapResult); // observe asynchronously
```

A deferred bootstrap Promise must not block the fake transport's `connect` completion.

- [ ] **Step 6: Implement graceful MCP cleanup hooks**

Use one idempotent async cleanup function to disconnect Figma and remove this MCP presence. Call it from STDIO transport close and await it for `SIGINT`/`SIGTERM` before process exit. For abrupt process death, rely on the relay's 90-second TTL; do not add a child-process kill hook for the daemon.

- [ ] **Step 7: Run contract, workflow and build regression tests**

Run: `bun test tests/managed-tools.test.ts tests/managed-figma-workflow.test.ts tests/mcp-security-contract.test.ts tests/server-page-contract.test.ts`

Run: `bun run build`

Run: `Push-Location src\mcp_server; try { bun run build } finally { Pop-Location }`

Expected: PASS; the built server starts on stdio without waiting for plugin or relay readiness.

- [ ] **Step 8: Commit MCP integration**

```powershell
git add src/mcp_server/managed-tools.ts src/mcp_server/server.ts tests/managed-tools.test.ts tests/mcp-security-contract.test.ts tests/server-page-contract.test.ts
git commit -m "feat: expose automatic Figma preparation tools"
```

---

## Task 8: Upgrade the Figma plugin registration while preserving user responsibility

**Files:**

- Modify: `src/plugin/ui.html`
- Modify: `tests/plugin-ui-security.test.ts`
- Modify: `tests/plugin-harness.test.ts`
- Verify only: `src/plugin/code.js`
- Verify only: `src/plugin/manifest.json`

- [ ] **Step 1: Add failing source-contract tests for protocol-v2 registration**

```ts
test("registers one Figma plugin after websocket open", async () => {
  const html = await readPluginFile("ui.html");
  expect(html).toContain('type: "register"');
  expect(html).toContain('role: "figma-plugin"');
  expect(html).toContain("protocolVersion: 2");
  expect(html).toContain("instanceId");
});
```

Keep the existing cryptographic channel test.

- [ ] **Step 2: Add failing behavior/source assertions for connect semantics**

Verify `src/plugin/code.js` sends one `auto-connect` message from `figma.on("run")`; `ui.html` handles it with one `connectButton.click()`; there is no retry `setInterval`/recursive reconnect; and the button still invokes `connect()` after a failed attempt.

- [ ] **Step 3: Run plugin tests and confirm registration failure**

Run: `bun test tests/plugin-ui-security.test.ts tests/plugin-harness.test.ts`

Expected: protocol-v2 registration assertion FAIL while current auto-connect assertions remain PASS.

- [ ] **Step 4: Send registration instead of the legacy plugin join**

Generate one cryptographic `instanceId` for the plugin UI lifetime and one cryptographic channel per connection attempt. On socket open send:

```js
socket.send(JSON.stringify({
  type: "register",
  role: "figma-plugin",
  protocolVersion: 2,
  instanceId,
  channel,
}));
```

Treat `plugin_registered` as connected. For `plugin_conflict`, show that only one plugin may remain open. For `protocol_mismatch`, ask the user to reload the development plugin after rebuilding. Do not auto-click Connect after an error.

- [ ] **Step 5: Verify manifest invariants and secret-safe UI logging**

Run: `bun test tests/plugin-ui-security.test.ts tests/plugin-harness.test.ts tests/project-identity.test.ts`

Confirm `manifest.json` retains the same ID and `documentAccess: "dynamic-page"`. Confirm no raw channel/payload console logging was introduced.

- [ ] **Step 6: Commit plugin protocol changes**

```powershell
git add src/plugin/ui.html tests/plugin-ui-security.test.ts tests/plugin-harness.test.ts
git commit -m "feat: register active Figma plugin with relay"
```

---

## Task 9: Update repository usage and deploy the global Skill with behavior tests

**Files:**

- Modify: `USAGE.md`
- Modify outside repo: `C:\Users\lky57\.codex\AGENTS.md`
- Modify outside repo: `C:\Users\lky57\.codex\skills\lazy-figma-mcp\SKILL.md`
- Verify/modify outside repo: `C:\Users\lky57\.codex\skills\lazy-figma-mcp\agents\openai.yaml`

- [ ] **Step 1: Load the required Skill-authoring instructions before editing the global Skill**

Invoke and read `skill-creator` and `superpowers:writing-skills` completely. Follow their baseline-before-edit and forward-test requirements. Because `superpowers:writing-skills` explicitly requires fresh-agent validation, subagents are authorized for only these bounded behavior scenarios.

- [ ] **Step 2: Run and record baseline scenarios before changing the installed Skill**

Use fresh contexts for:

```text
1. "$lazy-figma-mcp를 사용해 WinUI 3 설정 화면 와이어프레임을 설계해줘."
2. "피그마 MCP를 활용하여 대시보드 와이어프레임을 설계해줘."
3. "Figma로 대시보드 와이어프레임을 설계해줘."
```

Record whether the current instructions propose `curl`, `Start-Process`, Computer Use, terminal/UI channel reading, or ask the user to copy a channel. This is the required RED/baseline evidence; do not edit first.

- [ ] **Step 3: Rewrite `USAGE.md` around the managed workflow**

Document:

- MCP bootstrap automatically ensures the singleton relay;
- user opens the target Figma Desktop file and runs the plugin;
- plugin attempts Connect once automatically; the user presses Connect only to retry a failed initial attempt;
- agent calls `prepare_figma` first and never reads/copies the channel;
- one plugin and one active lease only;
- normal 5-second and crash ~95-second relay cleanup;
- status/error meanings and verified legacy-relay migration;
- manual `bun socket` remains a development path, not the normal global Skill recipe.

- [ ] **Step 4: Update the global AGENTS responsibility boundary**

Keep exactly the two triggers:

1. direct `$lazy-figma-mcp` invocation;
2. a design request explicitly saying `Figma MCP`, `figma mcp`, or `피그마 MCP`.

Ordinary Figma mentions without MCP must remain a negative trigger. Replace “사용자가 Connect를 누르는 데까지” with “plugin 실행 시 자동 연결하며, 실패한 경우 사용자가 Connect로 재시도”. Keep the single-plugin stop rule.

- [ ] **Step 5: Replace the global Skill execution recipe**

The new recipe must be:

```text
1. Call prepare_figma first.
2. On plugin_not_connected, tell the user to open the file and run the plugin;
   if auto-connect failed, tell them to press Connect to retry.
3. Continue only on ready.
4. Read existing selection/design before modifying it.
5. Perform the scoped design work.
6. Read back created/modified nodes and verify.
```

Delete every instruction to run PowerShell health checks, `Start-Process bun socket`, Computer Use, channel OCR, or user channel copying. Preserve the rule that actual Figma roundtrip is required before claiming completion.

- [ ] **Step 6: Validate Skill structure**

Run the `skill-creator` validator from its installed skill directory against:

```text
C:\Users\lky57\.codex\skills\lazy-figma-mcp
```

Expected: `quick_validate.py` exits 0; frontmatter name/description and `agents/openai.yaml` remain valid.

- [ ] **Step 7: Run forward behavior scenarios in fresh contexts**

Expected outcomes:

| Scenario | Skill | First managed action | Forbidden behavior |
|---|---|---|---|
| direct `$lazy-figma-mcp` | triggered | `prepare_figma` | no terminal/Computer Use/channel request |
| “피그마 MCP를 활용하여” design | triggered | `prepare_figma` | no terminal/Computer Use/channel request |
| ordinary “Figma로” design | not implicitly triggered | none | must not claim this Skill was invoked |

Also test `plugin_not_connected` wording and `plugin_busy` non-interference behavior.

- [ ] **Step 8: Commit repository documentation and report global file deployment separately**

```powershell
git add USAGE.md
git commit -m "docs: document managed Figma workflow"
```

Global `.codex` files are outside the repository; list their absolute paths and validation evidence in the completion report instead of claiming they are in the Git commit.

---

## Task 10: Complete regression, migration and real lifecycle verification

**Files:**

- Verify: all changed source/test/docs/global files
- Runtime artifacts: `%LOCALAPPDATA%\LazyFigmaMCP\runtime\relay.json`, `relay.log`
- Runtime process: verified old 3055 listener, then new `dist/relay-daemon.js`

- [ ] **Step 1: Run all automated tests and builds from a clean test state**

```powershell
bun test
bun run build
Push-Location src\mcp_server
try {
  bun install --frozen-lockfile
  bun run build
  bun audit
} finally {
  Pop-Location
}
bun run security:check
```

Report dependency audit, unit/integration tests, root tsup build and nested TypeScript build as separate evidence.

- [ ] **Step 2: Verify STDIO startup does not wait for Figma**

Start `bun run dist\server.js` with a minimal MCP client/protocol probe. Confirm `initialize` and `tools/list` work while no plugin is connected and `prepare_figma` returns `plugin_not_connected` rather than hanging or terminating the server. Confirm the three new tools are listed and old tool schemas remain present.

- [ ] **Step 3: Inspect the existing 3055 owner before migration**

Resolve the exact listener PID and command line. Classify it using `/healthz` and `/`:

- if it is the known repo's legacy `bun socket`, record PID, executable, command line and old health signature;
- if ownership or identity differs, do not stop it and report `relay_port_conflict`/`relay_unhealthy`;
- never use a broad name-based process kill.

- [ ] **Step 4: Perform the one-time verified legacy relay replacement**

Only when Step 3 proves the exact PID is the old relay from this repository, stop that PID gracefully, wait until 3055 no longer listens, then start/restart a built STDIO MCP and let its manager launch `dist/relay-daemon.js`. Confirm:

```text
/healthz service = lazy-figma-mcp-relay
protocolVersion = 2
health nonce = relay.json nonce
listener PID = relay.json PID
exactly one listener on 127.0.0.1:3055
```

Do not print the control token.

- [ ] **Step 5: Verify singleton reuse with two MCP processes**

Start two built STDIO MCP probes concurrently. Confirm both register presence against the same nonce/PID and only one daemon/listener exists. Close one MCP normally and confirm relay remains. Close the last MCP and measure that relay exits and 3055 is released after approximately 5 seconds.

- [ ] **Step 6: Verify forced MCP crash cleanup**

Start a built MCP, confirm its presence, terminate only that MCP abruptly without disposal, and observe the relay. With production 30-second heartbeat, 90-second TTL and 5-second grace, confirm the relay and listener disappear within about 95 seconds. A plugin or lease may remain during the simulation; it must not extend relay lifetime.

- [ ] **Step 7: Restart the MCP client on the new bundle before Figma verification**

Ensure the Codex task's `lazy-figma-mcp` process was launched after the final `dist/server.js` build. A pre-build process is not acceptable evidence. Reload the Figma development plugin from the current `src/plugin/manifest.json`.

- [ ] **Step 8: Pause only for the user's Figma Desktop responsibility**

Ask the user to open the intended file and run the Lazy Figma MCP plugin. The plugin should auto-connect once; if that first attempt failed, ask the user to press Connect. Do not open Figma, choose a file, press Connect, read a channel, or ask for a channel on the user's behalf.

- [ ] **Step 9: Run the actual managed Figma roundtrip**

Call `prepare_figma` with no channel input. Confirm it returns `ready` only after `get_document_info`, then perform a harmless read such as `get_selection` or `read_my_design`. Verify:

- no channel/token/lease appears in tool output or logs;
- the current document/page matches the user's open file;
- second plugin is rejected with `plugin_conflict` if deliberately tested;
- second MCP acquire reports `plugin_busy` without stealing the lease.

- [ ] **Step 10: Run final diff/security review**

```powershell
git status --short
git diff --check main...HEAD
rg -n "controlToken|leaseId|channel" src tests USAGE.md
rg -n "curl.exe|Start-Process|computer-use|채널.*복사" C:\Users\lky57\.codex\skills\lazy-figma-mcp C:\Users\lky57\.codex\AGENTS.md
```

Review every match for intentional internal use or forbidden disclosure. Confirm no TODO/TBD placeholders, no unrelated changes, and no plugin manifest/tool-contract drift.

- [ ] **Step 11: Request code review and address only evidence-backed findings**

Invoke `superpowers:requesting-code-review`, provide the approved design and this plan, then fix any validated issues with focused tests. Re-run all affected tests after each fix.

- [ ] **Step 12: Run completion verification and prepare the handoff**

Invoke `superpowers:verification-before-completion`. Report separately:

- dependency audit;
- unit/integration suite;
- root and nested builds;
- MCP stdio startup;
- relay singleton startup/reuse;
- normal shutdown port release;
- crash TTL port release;
- actual current-SHA Figma Desktop roundtrip;
- global Skill validator and three trigger behavior tests.

If the real Figma roundtrip is waiting on the user's Desktop setup, mark only that item pending and do not claim the implementation is fully verified.

---

## Final Acceptance Checklist

- [ ] Two or more STDIO MCP processes share exactly one managed 3055 listener.
- [ ] MCP STDIO startup is available before relay/plugin readiness.
- [ ] Plugin execution attempts Connect once and registers one active plugin; the user retries Connect only after failure.
- [ ] `prepare_figma` acquires channel/lease internally and returns `ready` only after real `get_document_info` success.
- [ ] A second plugin or second MCP lease fails closed without replacing the first.
- [ ] Last graceful MCP exit releases relay and port after roughly 5 seconds.
- [ ] Abrupt last MCP exit releases relay and port within roughly 95 seconds while the relay event loop remains healthy.
- [ ] Unknown or unverified port owners are never automatically killed.
- [ ] Managed status, logs and tool results contain no channel, token or lease; only legacy manual `join_channel` echoes the user's input.
- [ ] Existing Figma MCP tool contracts, plugin ID and dynamic-page access remain unchanged.
- [ ] Global Skill triggers only on direct invocation or explicit Figma MCP design requests and begins with `prepare_figma`.
