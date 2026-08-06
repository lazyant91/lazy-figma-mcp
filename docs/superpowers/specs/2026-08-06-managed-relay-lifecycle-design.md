# Managed Relay Lifecycle Design

## 1. Summary

Lazy Figma MCP의 WebSocket relay를 수동으로 실행하고 Figma UI나 터미널에서 채널을 판독하는 흐름을 제거한다. 각 Codex 작업에서 독립적으로 실행되는 STDIO MCP 서버는 시작과 동시에 사용자 단위 singleton relay를 확인하고, 필요하면 별도 daemon으로 실행한다. Figma 플러그인은 실행 시 기존처럼 자동 연결을 한 번 시도하며, 연결된 채널을 relay에 등록한다. MCP는 인증된 제어 API로 해당 채널과 일회성 lease를 내부에서 획득한다.

relay는 개별 MCP 프로세스의 자식 수명에 종속되지 않지만, 하나 이상의 MCP presence가 있을 때만 유지된다. 마지막 MCP가 정상 종료되면 5초 후 relay를 종료하고, 강제 종료나 crash 시에는 30초 heartbeat와 90초 TTL로 소실을 감지한 뒤 5초 후 종료한다. 플러그인 연결이나 작업 lease만으로 relay 수명을 연장하지 않는다.

## 2. Confirmed Runtime Facts

- ChatGPT Desktop은 앱 수준의 `codex app-server`를 실행한다.
- 구성된 STDIO MCP 서버는 앱 전체 singleton이 아니라 로드된 Codex 작업 또는 세션별로 실행될 수 있다.
- 동시에 여러 `lazy-figma-mcp` 프로세스가 존재할 수 있으므로 relay를 한 MCP 프로세스의 자식 수명에 직접 묶을 수 없다.
- 현재 Figma 플러그인은 실행 시 `auto-connect` 메시지를 보내 Connect 버튼 동작을 한 번 호출한다.
- relay가 아직 실행되지 않아 자동 연결이 실패하면 현재 플러그인은 자동 재시도하지 않는다. 이때 사용자가 Connect 버튼으로 재시도한다.
- Windows에서 종료된 프로세스가 listening socket을 계속 소유할 수는 없다. 남아 있는 포트 점유는 종료되지 않은 실제 프로세스를 의미한다.

## 3. Goals

1. 각 MCP 프로세스 시작과 동시에 relay를 확인하고 필요하면 자동 실행한다.
2. 여러 MCP 프로세스가 동시에 시작돼도 사용자당 relay를 하나만 실행한다.
3. 사용자가 채널을 복사하거나 에이전트가 Computer Use 및 터미널 출력으로 채널을 판독하지 않게 한다.
4. 연결된 Figma 플러그인 하나를 relay가 등록하고 MCP가 인증된 방식으로 획득하게 한다.
5. Codex Desktop 또는 MCP 프로세스가 종료되면 relay와 포트가 예측 가능한 시간 안에 정리되게 한다.
6. 기존 Figma 명령과 공개 `join_channel` 도구 계약을 보존한다.
7. 알 수 없는 3055 점유 프로세스나 검증되지 않은 PID를 자동 종료하지 않는다.
8. 실제 Figma 문서 왕복을 확인해야 준비 완료로 판단한다.

## 4. Non-goals

- 여러 Figma 플러그인 또는 여러 Figma 문서를 동시에 제어하지 않는다.
- 여러 MCP 작업이 한 플러그인을 동시에 공유하지 않는다.
- Figma Desktop 실행, 파일 선택, 플러그인 실행을 자동화하지 않는다.
- 자동 연결에 실패한 플러그인의 Connect 버튼을 에이전트가 대신 누르지 않는다.
- Windows 서비스, 시작 프로그램 또는 관리자 권한 설치를 추가하지 않는다.
- 외부 네트워크에서 relay에 접근하도록 허용하지 않는다.
- 기존 payload, rate, connection 보안 제한을 낮추지 않는다.

## 5. Responsibility Boundary

### User

- Figma Desktop에서 대상 파일을 연다.
- Lazy Figma MCP 플러그인을 실행한다.
- 플러그인의 1회 자동 연결이 실패한 경우 Connect 버튼으로 재시도한다.
- 동시에 하나의 Lazy Figma MCP 플러그인만 실행한다.

### Agent and MCP

- MCP bootstrap에서 relay를 확인하고 singleton으로 실행한다.
- MCP presence를 등록하고 heartbeat를 유지한다.
- relay에 등록된 단일 플러그인을 획득한다.
- 채널과 lease를 외부에 노출하지 않고 Figma 연결을 구성한다.
- `get_document_info` 왕복으로 준비를 검증한다.
- 디자인 작업과 결과 검증을 수행한다.

## 6. Architecture

```mermaid
flowchart LR
    A["Codex task A<br/>STDIO MCP"] --> M["Relay Manager"]
    B["Codex task B<br/>STDIO MCP"] --> M
    M --> R["Per-user singleton<br/>Relay daemon"]
    R <--> P["Figma plugin<br/>one active instance"]
```

MCP 프로세스는 relay의 실행을 조정하지만 relay daemon 자체는 첫 MCP 프로세스에서 분리된다. 한 MCP가 재시작되거나 종료돼도 다른 MCP presence가 있으면 relay를 유지한다. 마지막 MCP presence가 사라졌을 때만 종료 절차를 시작한다.

## 7. Component Boundaries

### `src/relay-contract.ts`

- 관리 프로토콜 버전과 메시지 타입을 정의한다.
- plugin registration, managed MCP join, control API 요청과 응답을 검증한다.
- 채널, instance ID, lease ID, client ID 길이와 문자 제한을 중앙화한다.
- 기존 transport payload 상한을 재사용한다.

### `src/socket.ts`

- 기존 loopback WebSocket 메시지 중계를 유지한다.
- 단일 active plugin registry를 관리한다.
- MCP lease 예약과 data socket binding을 원자적으로 처리한다.
- 인증된 control HTTP API를 제공한다.
- presence heartbeat와 TTL을 관리한다.
- 마지막 MCP가 사라졌을 때 daemon 종료 callback을 호출한다.

### `src/relay-daemon.ts`

- relay 상태 파일을 원자적으로 기록한다.
- signal 및 정상 종료 시 WebSocket과 HTTP listener를 닫는다.
- 자신이 기록한 상태 파일만 제거한다.
- 마지막 MCP 종료 유예와 fatal error 정리를 담당한다.
- daemon 로그를 사용자 runtime 디렉터리에 기록한다.

### `src/mcp_server/relay-manager.ts`

- MCP 프로세스 시작 시 relay bootstrap을 즉시 시작한다.
- health, state identity, protocol version을 확인한다.
- cross-process startup lock으로 중복 daemon 실행을 방지한다.
- relay daemon을 hidden, detached process로 실행한다.
- MCP presence 생성, heartbeat, 정상 해제를 관리한다.
- control API의 인증된 status, acquire, release, shutdown 호출을 캡슐화한다.

### `src/mcp_server/figma-connection.ts`

- relay data WebSocket과 pending request map을 소유한다.
- 획득한 channel과 lease를 내부에만 유지한다.
- managed join 성공 후 Figma 명령을 전송한다.
- plugin disconnect, relay disconnect, timeout 시 pending 요청을 실패시키고 lease를 해제한다.

### `src/mcp_server/server.ts`

- MCP 도구와 prompt 등록을 유지한다.
- relay manager와 Figma connection을 조립한다.
- `prepare_figma`, `get_relay_status`, `shutdown_relay`를 노출한다.
- 기존 Figma 도구는 `figma-connection`을 통해 명령을 전송한다.

### `src/plugin/ui.html`

- 플러그인 실행 시 기존 1회 자동 Connect 동작을 유지한다.
- WebSocket 연결 후 channel을 생성하고 plugin registration을 전송한다.
- 자동 연결 실패 후 Connect 버튼을 수동 재시도로 유지한다.
- 두 번째 플러그인 거부 및 protocol mismatch를 명확히 표시한다.

### Build outputs

```text
dist/server.js
dist/server.cjs
dist/relay-daemon.js
dist/relay-daemon.cjs
```

Codex 설정의 기존 `bun run dist/server.js` 명령은 변경하지 않는다. daemon은 실행 중인 MCP와 같은 배포 디렉터리의 `relay-daemon.js`를 사용한다.

## 8. MCP Bootstrap

MCP는 relay bootstrap을 시작한 뒤 STDIO transport를 즉시 연결한다. relay나 plugin을 기다리느라 Codex의 MCP startup timeout을 소비하지 않는다.

```ts
const relayBootstrap = relayManager.bootstrap();
await server.connect(stdioTransport);
```

`bootstrap()`은 동일 프로세스에서 한 번만 실행되는 Promise를 반환한다. 순서는 다음과 같다.

1. `GET /healthz`로 3055의 서비스 종류와 protocol version을 확인한다.
2. 관리 대상 relay라면 runtime state의 control token으로 인증된 status를 확인한다.
3. relay가 없으면 startup lock을 획득한다.
4. lock 획득 후 다시 health를 확인하여 다른 MCP가 시작한 relay를 재사용한다.
5. 여전히 없으면 `dist/relay-daemon.js`를 hidden, detached process로 실행한다.
6. 최대 3초 동안 health와 state identity가 일치하는지 확인한다.
7. MCP presence를 등록한다.
8. 30초 heartbeat를 시작한다.

bootstrap 실패는 STDIO MCP 자체를 종료시키지 않는다. 실패 상태를 보존하고 `prepare_figma`가 동일한 ensure 절차를 다시 수행한다. 포트 충돌과 protocol mismatch는 자동 재시도 루프로 로그를 반복하지 않고 명시적 상태로 유지한다.

## 9. Per-user Runtime State

Windows의 기본 runtime 디렉터리는 다음과 같다.

```text
%LOCALAPPDATA%\LazyFigmaMCP\runtime\
├─ relay.json
├─ relay.lock
└─ relay.log
```

테스트에서는 `LAZY_FIGMA_RUNTIME_DIR`로 격리된 임시 디렉터리를 지정할 수 있다. 다른 플랫폼에서는 현재 사용자만 접근하는 runtime 또는 temp 하위 디렉터리를 사용하고 상태 파일 권한을 `0600`으로 제한한다.

`relay.json` 형식은 다음과 같다.

```json
{
  "protocolVersion": 2,
  "pid": 12345,
  "port": 3055,
  "instanceNonce": "128-bit-random-value",
  "controlToken": "256-bit-random-secret",
  "startedAt": "2026-08-06T00:00:00.000Z"
}
```

- 임시 파일을 완전히 기록한 뒤 rename하여 게시한다.
- control token과 channel은 로그에 기록하지 않는다.
- PID 하나만으로 관리 대상 프로세스를 판단하지 않는다.
- health의 service ID, protocol version, instance nonce와 상태 파일을 함께 검증한다.
- relay 종료 시 현재 프로세스의 instance nonce가 파일과 일치할 때만 상태 파일을 제거한다.

startup lock은 `relay.lock`을 exclusive create로 획득한다. 파일에는 lock holder의 PID, client ID와 생성 시각을 기록한다. lock holder는 relay health 확인 직후 lock을 제거하고, 다른 MCP는 최대 3초 동안 50ms 간격으로 health와 lock을 확인한다. lock holder PID가 존재하지 않고 lock 생성 후 5초가 지난 경우에만 stale lock을 제거한다. 이 검사는 중복 spawn 방지에만 사용하며 프로세스 종료 권한으로 사용하지 않는다.

## 10. Channel Registration and Acquisition

### Plugin registration

플러그인은 WebSocket open 후 현재와 같은 암호학적 난수 channel을 생성한다. 일반 `join` 대신 다음 registration 메시지를 전송한다.

```json
{
  "type": "register",
  "role": "figma-plugin",
  "protocolVersion": 2,
  "instanceId": "plugin-random-uuid",
  "channel": "generated-random-channel"
}
```

relay는 WebSocket 연결과 함께 다음 정보만 메모리에 보관한다.

```ts
type ActivePlugin = {
  instanceId: string;
  channel: string;
  socket: ServerWebSocket<RelaySocketData>;
  connectedAt: number;
};
```

두 번째 plugin registration은 기존 plugin을 교체하지 않는다. 두 번째 socket에 오류를 보내고 policy close하며, UI는 플러그인을 하나만 남기도록 안내한다.

### MCP acquire

`prepare_figma` 또는 수동 `join_channel`은 인증된 `POST /control/acquire`를 호출한다. 자동 준비 호출은 channel을 지정하지 않고 현재 active plugin을 요청한다. 수동 `join_channel`은 기존 공개 입력을 보존하기 위해 requested channel을 전달한다.

relay는 한 번에 하나의 reservation만 만든다.

```json
{
  "status": "acquired",
  "channel": "generated-random-channel",
  "leaseId": "one-time-random-lease",
  "expiresAt": 1785945000000
}
```

예약 TTL은 15초다. MCP data WebSocket이 다음 managed join으로 예약을 소비하면 lease는 해당 WebSocket 수명에 결합된다.

```json
{
  "type": "join",
  "role": "mcp",
  "channel": "generated-random-channel",
  "leaseId": "one-time-random-lease"
}
```

- 예약된 channel과 lease ID가 모두 일치해야 join한다.
- 두 번째 acquire는 `plugin_busy`를 반환한다.
- reservation이 15초 안에 소비되지 않으면 자동 해제한다.
- MCP socket이 닫히면 bound lease를 즉시 해제한다.
- 자동 managed workflow에서는 channel과 lease ID를 MCP tool 결과나 사용자 메시지에 포함하지 않는다. 기존 공개 계약을 보존하는 수동 `join_channel` 결과는 사용자가 입력한 channel을 계속 표시할 수 있다.

## 11. Control API

relay control API는 loopback에서만 접근 가능하며 `/healthz`를 제외한 모든 endpoint에 bearer token을 요구한다.

| Method and path | Purpose |
|---|---|
| `GET /healthz` | service ID, protocol version, instance nonce, readiness 확인 |
| `GET /control/status` | 인증된 relay, presence, plugin, lease 상태 확인 |
| `POST /control/presence` | MCP presence 등록 또는 heartbeat 갱신 |
| `DELETE /control/presence/:clientId` | MCP 정상 종료 presence 해제 |
| `POST /control/acquire` | 단일 plugin reservation 획득 |
| `POST /control/release` | 미사용 reservation 또는 bound lease 해제 |
| `POST /control/shutdown` | 응답 가능한 관리 relay의 정상 또는 강제 종료 |

status 응답은 channel, control token, lease ID를 포함하지 않는다. 채널은 성공한 acquire 응답에서만 인증된 MCP 내부로 전달된다.

## 12. Public MCP Tools

### `prepare_figma`

입력은 없다. 다음을 순서대로 수행한다.

1. relay bootstrap 또는 복구를 최대 10초 동안 기다린다.
2. active plugin을 최대 10초 동안 기다린다.
3. plugin reservation을 획득한다.
4. managed data WebSocket에 join한다.
5. `get_document_info`를 호출한다.
6. 실제 문서 응답이 성공한 경우에만 `ready`를 반환한다.

반환 상태는 다음 union을 사용한다.

```text
ready
plugin_not_connected
plugin_busy
plugin_conflict
relay_port_conflict
legacy_relay_detected
relay_unhealthy
protocol_mismatch
roundtrip_failed
```

`ready` 결과에는 document name, current page ID와 이름, page 요약을 포함할 수 있지만 channel, token, lease는 포함하지 않는다.

### `get_relay_status`

relay의 실행 여부, protocol version, MCP presence 수, plugin 연결 여부, lease 사용 여부를 반환한다. channel과 secret은 반환하지 않는다. 상태 확인만으로 relay를 시작하지 않는다.

### `shutdown_relay`

입력은 `{ force?: boolean }`이다.

- `force`가 false이거나 생략되면 다른 MCP presence 또는 active lease가 있을 때 거부한다.
- 호출한 MCP presence만 존재하고 active lease가 없으면 정상 종료한다.
- `force: true`는 응답 가능한 관리 relay에만 적용하며 모든 연결을 닫고 종료한다.
- health와 인증에 응답하지 않는 PID를 이 도구가 자동 종료하지 않는다.

### Existing tools

기존 `join_channel(channel)` 입력과 결과 계약은 유지한다. 구현은 control acquire에 requested channel을 전달한 뒤 managed join을 수행한다. 다른 Figma 도구의 이름, 입력 schema와 결과 shape는 변경하지 않는다.

## 13. Startup and Work Sequence

```mermaid
sequenceDiagram
    participant C as Codex Desktop
    participant M as STDIO MCP
    participant R as Relay daemon
    participant P as Figma plugin

    C->>M: Start or resume Codex task
    M->>R: Health check
    alt Relay absent
        M->>R: Acquire startup lock and spawn daemon
    end
    M->>R: Register MCP presence
    M-->>C: MCP tools ready
    Note over R: Wait for plugin
    P->>R: Auto Connect and register channel
    C->>M: prepare_figma
    M->>R: Authenticated acquire
    R-->>M: Internal channel and lease
    M->>R: Managed data join
    M->>P: get_document_info
    P-->>M: Document information
    M-->>C: ready without channel disclosure
```

플러그인이 relay보다 먼저 실행되어 자동 연결에 실패하면 사용자가 Connect를 눌러 재시도한다. 에이전트는 Connect를 대신 누르지 않는다.

## 14. Relay Lifetime and Port Release

### Normal MCP shutdown

1. MCP의 stdio가 닫히거나 정상 종료 signal을 받는다.
2. MCP가 `DELETE /control/presence/:clientId`를 전송한다.
3. 마지막 presence라면 relay가 5초 handoff grace를 시작한다.
4. 5초 안에 새 MCP presence가 등록되면 종료를 취소한다.
5. 새 presence가 없으면 pending 요청을 실패 처리한다.
6. plugin과 MCP WebSocket을 server shutdown code로 닫는다.
7. listener를 중지한다.
8. instance nonce가 일치하는 runtime state를 제거한다.
9. daemon process가 종료되어 3055 listening socket을 반환한다.

### Forced Desktop shutdown or MCP crash

- heartbeat 주기는 30초다.
- presence TTL은 90초다.
- 마지막 presence가 TTL로 제거된 뒤 동일한 5초 handoff grace를 적용한다.
- 따라서 relay 자체가 정상 동작하는 한 마지막 MCP crash 후 최대 약 95초 안에 종료한다.
- plugin이나 작업 lease는 MCP presence가 없는 relay의 수명을 연장하지 않는다.

### Relay crash

relay 프로세스가 종료되면 운영체제가 listener와 WebSocket handle을 정리한다. 다음 MCP bootstrap은 stale state를 감지하고 새 relay를 실행한다.

### Live but unresponsive relay

프로세스가 살아 있고 3055를 점유하지만 event loop가 응답하지 않는 경우 in-process heartbeat 정리도 실행되지 않을 수 있다. 이는 종료된 프로세스가 포트를 보유하는 zombie socket이 아니라 실제 살아 있는 hung process다.

- manager는 health timeout과 state identity를 보고 `relay_unhealthy`를 반환한다.
- 검증되지 않은 PID를 자동 종료하지 않는다.
- 응답 가능한 control API의 `shutdown_relay(force: true)`만 자동화된 강제 종료 경로로 허용한다.
- 응답하지 않는 프로세스는 사용자에게 PID와 검증 정보를 보고한 뒤 명시적인 운영체제 수준 종료가 필요하다.

## 15. Error Semantics

| Status | Meaning and action |
|---|---|
| `ready` | managed join과 Figma document roundtrip 성공 |
| `plugin_not_connected` | Figma 파일과 플러그인을 준비하고 자동 연결 실패 시 Connect 재시도 안내 |
| `plugin_busy` | 다른 MCP가 active plugin lease를 보유하므로 기존 작업을 방해하지 않음 |
| `plugin_conflict` | 두 번째 plugin registration 시도를 거부하고 하나만 남기도록 안내 |
| `relay_port_conflict` | 3055가 Lazy Figma relay가 아닌 서비스에 점유됨; 자동 종료 금지 |
| `legacy_relay_detected` | 구형 relay가 응답하지만 managed health/control을 제공하지 않음; 한 번의 검증된 재시작 필요 |
| `relay_unhealthy` | 관리 state는 있으나 relay가 health 또는 control 요청에 응답하지 않음 |
| `protocol_mismatch` | MCP, relay 또는 plugin protocol version 불일치; rebuild와 plugin reload 필요 |
| `roundtrip_failed` | plugin registration 이후 `get_document_info`가 실패; lease 해제 후 실패 보고 |

plugin 또는 relay가 연결 중 종료되면 모든 pending request를 즉시 reject한다. 기존 30초 command timeout은 유지하되 연결 종료를 기다리느라 timeout까지 지연하지 않는다.

## 16. Security

- 자동 관리되는 daemon은 항상 `127.0.0.1:3055`에 bind한다.
- 기존 `FIGMA_MCP_ALLOW_REMOTE=1`은 수동 `bun socket` 개발 경로의 호환성을 위해 유지하지만, remote-bound relay는 managed supervisor와 control API의 자동 관리 대상이 아니다.
- control token은 256비트 암호학적 난수다.
- channel은 기존 8-64자 검증 규칙과 암호학적 난수 생성을 유지한다.
- lease ID와 instance nonce는 최소 128비트 암호학적 난수다.
- token 비교는 timing-safe 비교를 사용한다.
- control request body에도 기존 payload 상한보다 더 작은 전용 상한을 둔다.
- channel과 secret은 log, health, status 또는 managed MCP result에 포함하지 않는다. 기존 수동 `join_channel` 결과의 channel echo는 공개 계약 호환 범위로 한정한다.
- relay log의 channel 표시는 기존 `maskChannel`을 사용한다.
- 알 수 없는 port owner나 검증되지 않은 PID는 종료하지 않는다.
- second plugin과 second active lease를 fail closed 방식으로 거부한다.

## 17. Compatibility and Migration

- Codex의 `[mcp_servers.lazy-figma-mcp]` command, args, cwd는 유지한다.
- 기존 Figma tool 이름과 schema는 유지한다.
- `join_channel`은 수동 복구와 호환성을 위해 유지한다.
- 플러그인 manifest ID와 `documentAccess: "dynamic-page"`는 변경하지 않는다.
- 구형 relay가 이미 3055에서 실행 중이면 새 MCP는 이를 자동 종료하지 않는다.
- 새 protocol 배포 시 현재 실행 중인 구형 relay를 명시적으로 한 번 종료하고 새 `dist/relay-daemon.js`로 재시작해야 한다.
- 플러그인 UI와 relay protocol이 함께 바뀌므로 새 코드 배포 후 Figma development plugin을 reload해야 한다.

## 18. Global Skill and Instructions

전역 `lazy-figma-mcp` Skill은 다음 recipe로 축약한다.

1. 직접 호출 또는 디자인 작업에서 `Figma MCP`, `figma mcp`, `피그마 MCP`가 명시된 경우에만 발동한다.
2. `prepare_figma`를 첫 MCP 도구로 호출한다.
3. `plugin_not_connected`이면 사용자가 파일을 열고 플러그인을 실행하도록 안내한다. 자동 연결 실패 상태라면 Connect 재시도도 안내한다.
4. `ready`일 때만 디자인 도구를 사용한다.
5. 작업 후 생성 또는 수정 노드를 다시 읽어 검증한다.

Skill에서 제거할 항목은 다음과 같다.

- PowerShell `curl` health check
- `Start-Process bun socket`
- Computer Use를 통한 channel 판독
- 사용자의 channel 복사 요청

전역 `AGENTS.md`의 책임 문구도 “플러그인 실행 시 자동 연결, 실패 시 사용자가 Connect 재시도”로 맞춘다.

## 19. Test Strategy

### Contract unit tests

- registration, managed join, presence, acquire schema의 정상 입력을 허용한다.
- 잘못된 role, protocol version, channel, lease ID, client ID를 거부한다.
- control token, channel, lease가 status와 log serialization에 포함되지 않는지 확인한다.

### Relay integration tests

- plugin 하나를 등록하고 second plugin을 거부한다.
- 인증되지 않은 status, presence, acquire, shutdown을 거부한다.
- 첫 MCP acquire가 성공하고 두 번째 acquire가 `plugin_busy`를 반환한다.
- 15초 reservation TTL과 data socket close release를 fake timer 또는 짧은 injected timeout으로 검증한다.
- 정상 presence 해제 후 5초 grace 종료를 injected timeout으로 검증한다.
- heartbeat TTL 후 종료를 injected timeout으로 검증한다.
- grace 중 새 presence가 등록되면 종료가 취소되는지 확인한다.
- 마지막 MCP가 사라지면 plugin과 lease가 있어도 종료하는지 확인한다.

### Relay manager tests

- healthy managed relay를 재사용한다.
- relay가 없으면 daemon spawn을 한 번 요청한다.
- 동시 ensure 호출이 startup lock 이후 하나의 spawn만 수행한다.
- stale state를 교체한다.
- unknown port conflict와 legacy relay를 구분한다.
- bootstrap 작업이 STDIO tool exposure를 차단하지 않는다.
- heartbeat 실패 후 다음 ensure에서 복구를 시도한다.

### Plugin UI tests

- plugin run이 1회 자동 Connect를 호출한다.
- 자동 연결 실패 후 무한 자동 재시도하지 않는다.
- Connect 버튼이 수동 재시도로 동작한다.
- 연결 성공 후 plugin registration을 보낸다.
- second plugin과 protocol mismatch 오류를 표시한다.

### MCP workflow tests

- plugin이 없으면 `plugin_not_connected`와 정확한 사용자 책임 안내를 반환한다.
- acquire, managed join, `get_document_info` 성공 후에만 `ready`를 반환한다.
- roundtrip 실패 시 lease를 해제한다.
- channel, token, lease가 `prepare_figma`와 `get_relay_status` 결과에 없는지 확인한다.
- 기존 `join_channel`과 기존 Figma tool schema가 유지되는지 확인한다.

### Skill behavior tests

Skill 편집 전에 기존 Skill 없이 baseline scenario를 실행하여 relay 수동 실행, Computer Use 채널 판독 또는 사용자 channel 요청이 발생하는지 기록한다. 편집 후 동일 scenario에서 다음을 확인한다.

- `$lazy-figma-mcp` 직접 호출이 Skill을 발동한다.
- `피그마 MCP를 활용하여` 형태의 디자인 요청이 Skill을 발동한다.
- MCP를 명시하지 않은 일반 Figma 요청은 Skill을 발동하지 않는다.
- 발동 시 첫 도구로 `prepare_figma`를 사용한다.
- Computer Use, 터미널 channel 판독, 사용자 channel 복사를 요청하지 않는다.

### Complete verification gate

```text
bun test
bun run build
cd src/mcp_server && bun run build
bun run security:check
MCP stdio startup
relay singleton startup, reuse, normal shutdown, crash TTL simulation
Figma Desktop actual roundtrip with current manifest, current build, current SHA
```

dependency audit, unit/integration tests, root build, nested build, STDIO startup, relay startup 및 실제 Figma Desktop 왕복을 완료 보고에서 구분한다.

## 20. Acceptance Criteria

1. Codex가 MCP 서버를 두 개 이상 실행해도 3055 listener는 하나다.
2. MCP bootstrap은 relay를 자동으로 시작하지만 plugin을 기다리며 STDIO startup을 막지 않는다.
3. 사용자가 플러그인을 실행하면 1회 자동 Connect가 성공하고 channel이 relay registry에 등록된다.
4. 에이전트는 UI, 터미널 또는 사용자 입력 없이 단일 plugin channel을 획득한다.
5. `prepare_figma`는 `get_document_info` 성공 전에는 `ready`를 반환하지 않는다.
6. 한 MCP만 plugin lease를 보유하며 다른 MCP는 `plugin_busy`를 받는다.
7. 마지막 MCP 정상 종료 후 약 5초 안에 relay가 종료되고 3055 listener가 사라진다.
8. MCP crash simulation 후 heartbeat TTL을 포함해 약 95초 이내에 relay가 종료된다.
9. plugin이나 lease만 남아 있어도 MCP presence가 없으면 relay가 종료된다.
10. 알 수 없는 3055 점유 프로세스와 검증되지 않은 PID는 자동 종료하지 않는다.
11. channel, control token, lease ID가 status, log 또는 managed MCP result에 노출되지 않는다. 수동 `join_channel`의 기존 channel echo만 호환 예외다.
12. 기존 Figma 도구 계약, plugin ID, dynamic-page access가 유지된다.
13. 전역 Skill은 승인된 두 trigger에만 발동하고 `prepare_figma` 기반 workflow를 사용한다.
