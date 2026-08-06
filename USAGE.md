# Lazy Figma MCP 사용법

이 문서는 임의 위치에 clone 또는 fork한 저장소에서 Lazy Figma MCP의 관리형 relay 워크플로를 설치·운영·복구하는 방법을 설명한다.

## 경로 표기

`<repo-root>`는 각 사용자의 Lazy Figma MCP checkout 루트다. 사용자마다 위치가 다르므로 명령과 설정에서 실제 절대 경로로 바꿔야 한다. `<repo-root>`를 그대로 입력하지 않는다.

저장소 상대 경로:

```text
Figma Desktop 개발 플러그인 manifest: src/plugin/manifest.json
MCP server 실행 파일: dist/server.js
관리형 relay daemon: dist/relay-daemon.js
Remote 전용 client: dist/remote-figma-client.js
Remote agent Skill: skills/remote-figma/SKILL.md
공개 MCP 설정 예시: .mcp.json.example
로컬 생성 MCP 설정: .mcp.json
```

ChatGPT Desktop과 다른 MCP 클라이언트는 `dist/server.js`만 실행한다. MCP server가 같은 빌드의 `dist/relay-daemon.js`를 필요할 때 자동 실행하므로 평소에는 별도 relay 터미널을 열지 않는다.

## 최초 설치 또는 최신 빌드

PowerShell에서 실제 checkout 루트로 이동한다.

```powershell
cd <repo-root>
bun install --frozen-lockfile
bun run security:check
cd src\mcp_server
bun install --frozen-lockfile
bun run build
cd ..\..
```

`bun run security:check`는 의존성 감사, 전체 Bun 테스트와 루트 번들 빌드를 수행한다. 루트 빌드는 `dist/server.js`, `dist/relay-daemon.js`, `dist/remote-figma-client.js`를 함께 만든다. 단순 재빌드는 저장소 루트에서 `bun run build`를 실행한다.

빌드 후 실행 중인 MCP 프로세스는 이전 번들을 계속 사용할 수 있다. MCP client에서 Lazy Figma MCP를 재시작해야 새 server와 relay daemon이 사용된다.

## 로컬 MCP 설정 생성

Git Bash 또는 호환 Bash 환경에서는 setup script가 현재 checkout의 실제 절대 경로를 계산한다.

```bash
cd <repo-root>
bash scripts/setup.sh
```

스크립트는 빌드 후 `.mcp.json`과 `.cursor/mcp.json`을 생성한다. 실제 `.mcp.json`은 사용자별 로컬 파일이며 Git이 무시한다. 공개 저장소에는 `.mcp.json.example`만 포함된다.

스크립트를 사용하지 않는 경우 `.mcp.json.example`을 복사한 뒤 모든 예시 경로를 자신의 실제 clone 경로로 바꾼다.

## MCP client 수동 설정

아래 Windows 경로는 형식 설명을 위한 예시다. 실제 저장소가 다른 위치에 있으면 `C:\path\to\lazy-figma-mcp` 전체를 자신의 절대 checkout 경로로 바꾼다.

ChatGPT Desktop MCP 설정:

```text
이름: lazy-figma-mcp
실행 명령: bun
인자 1: run
인자 2: C:\path\to\lazy-figma-mcp\dist\server.js
작업 디렉터리: C:\path\to\lazy-figma-mcp
```

JSON 형식을 받는 client:

```json
{
  "mcpServers": {
    "lazy-figma-mcp": {
      "command": "bun",
      "args": [
        "run",
        "C:\\path\\to\\lazy-figma-mcp\\dist\\server.js"
      ]
    }
  }
}
```

Codex의 `%USERPROFILE%\.codex\config.toml`:

```toml
[mcp_servers.lazy-figma-mcp]
command = "bun"
args = ["run", "C:\\path\\to\\lazy-figma-mcp\\dist\\server.js"]
startup_timeout_ms = 20_000
```

설정 후 MCP client를 재시작하고 `lazy-figma-mcp` 도구가 보이는지 확인한다.

## 웹 ChatGPT + Remote 전용 세션

웹 ChatGPT의 Remote 환경에서는 일반 MCP host 설정 대신 저장소에 포함된 전용 client와 Skill을 사용한다.

프로젝트 지침 등록:

1. `skills/remote-figma/PROJECT_INSTRUCTIONS.md`를 연다.
2. `<LOCAL_CHECKOUT>`을 실제 checkout 절대 경로로 바꿔 ChatGPT 프로젝트 지침에 복사한다.
3. 프로젝트 지침이 `skills/remote-figma/SKILL.md`와 `skills/remote-figma/TOOL_GUIDE.md`를 Remote로 직접 읽도록 유지한다.

사용자가 **Figma 작업 시작**이라고 하면 에이전트는 Remote에서 다음 built client를 대화형 프로세스로 실행한다.

```powershell
cd <repo-root>
bun run dist/remote-figma-client.js
```

전용 client는 한 줄 JSON 명령을 받으며 다음 역할을 내부에서 처리한다.

- `dist/server.js` 자식 프로세스 실행과 종료
- MCP 초기화
- live tool catalog 수집
- 요청 ID와 응답 파싱
- Figma 쓰기 직렬화
- 이미지 base64를 파일로 저장
- 정상 종료 확인

에이전트는 반환된 Remote PID를 Figma session PID로 기록하고 다음 순서로 사용한다.

```text
start
→ tools 또는 describe
→ call을 통한 문서 조회와 디자인 작업
→ get_node_info/get_nodes_info 구조 검증
→ 화면 단위면 export
→ 사용자가 종료할 때 end
```

세션 시작 명령:

```json
{"id":"session-start-1","action":"start"}
```

도구 목록과 스키마 확인:

```json
{"id":"tools-1","action":"tools"}
{"id":"describe-1","action":"describe","tools":["get_document_info","create_frame","create_text"]}
```

일반 도구 호출:

```json
{"id":"doc-1","action":"call","tool":"get_document_info","arguments":{}}
```

화면 구조는 부모부터 만든다. `create_frame` 응답의 node ID를 기다린 뒤 그 안에 보이는 텍스트·버튼·카드 요소에 해당 ID를 `parentId`로 전달한다. 의존 쓰기는 동시에 보내지 않는다.

화면 단위 검증은 구조 재조회 후 전용 `export` 액션을 사용한다.

```json
{"id":"export-1","action":"export","nodeId":"ROOT_FRAME_ID","format":"PNG","scale":0.5,"outputPath":".remote-temp/figma/result.png"}
```

export 파일을 만들었더라도 이미지 내용을 실제로 열지 못했다면 시각 검토를 수행했다고 표현하지 않는다.

자연어 작업 요청이 여러 번 이어져도 **같은 PID**를 유지한다. 작업 하나가 끝날 때마다 `end`를 보내지 않는다. 사용자가 **Figma 작업 종료**라고 명시할 때만 다음을 보내고 `childClosed: true`와 Remote 프로세스 종료를 확인한다.

```json
{"id":"session-end-1","action":"end"}
```

세부 오류 처리, 계층 생성 규칙과 도구 선택표는 `skills/remote-figma/SKILL.md`를 기준으로 한다.

## Figma Desktop 개발 플러그인 등록

1. Figma Desktop을 연다.
2. `Plugins` → `Development` → `Import plugin from manifest` 또는 `Link existing plugin`으로 이동한다.
3. `<repo-root>\src\plugin\manifest.json`을 선택한다.
4. 개발 플러그인 목록에서 **Lazy Figma MCP**를 실행한다.
5. 포트가 `3055`인지 확인한다.

manifest의 저장소 상대 경로는 `src/plugin/manifest.json`이다. checkout 위치가 변경됐거나 기존 항목이 이전 manifest를 가리키면 기존 개발 플러그인 항목을 제거하고 현재 manifest를 다시 등록한다.

## 평소 작업 순서

1. 사용자는 Figma Desktop에서 대상 파일을 연다.
2. 사용자는 **Lazy Figma MCP** 플러그인을 실행한다.
3. 플러그인은 relay가 없으면 `Waiting for relay` 상태에서 capped backoff로 자동 재연결한다.
4. MCP host 또는 Remote 전용 client가 디자인 도구보다 먼저 `prepare_figma`를 호출한다.
5. `prepare_figma`가 `ready`를 반환하면 에이전트가 기존 디자인을 읽고 작업한 뒤 다시 읽어 검증한다.
6. 수동 Disconnect를 눌렀거나 `plugin_conflict`·`protocol_mismatch` 같은 치명적 상태가 발생한 경우에만 자동 재연결이 중단된다. 이때 사용자가 문제를 해결한 뒤 Connect로 다시 활성화할 수 있다.

사용자는 채널명을 읽거나 복사할 필요가 없다. 에이전트도 relay 터미널이나 Figma UI에서 채널을 추출하지 않는다. `prepare_figma`가 relay 준비, 단일 플러그인 등록 확인, 내부 lease 획득, 비공개 채널 접속과 `get_document_info` 왕복을 한 번에 검증한다.

현재 운영 모드는 연결된 Figma 플러그인 하나와 활성 작업 lease 하나만 지원한다. 여러 파일에서 플러그인을 동시에 켜지 않는다.

## 관리형 relay 동작

```text
ChatGPT Desktop 또는 Codex
  ↕ stdio
Lazy Figma MCP server (세션별 프로세스)
  ↕ presence / 제어 API / WebSocket
관리형 relay daemon (사용자당 singleton, 127.0.0.1:3055)
  ↕ 비공개 channel + 단일 lease
Figma Desktop 플러그인
  ↕ Figma Plugin API
현재 열린 Figma 문서
```

- MCP server는 시작하면서 `127.0.0.1:3055`와 런타임 상태를 검증한다. relay가 없으면 숨겨진 독립 daemon을 한 번만 시작한다.
- 여러 MCP 세션은 같은 relay를 재사용하며 각각 presence와 heartbeat를 등록한다.
- relay가 작업 가능하다는 판정은 포트 응답만이 아니라 service ID, protocol version과 instance nonce가 로컬 런타임 상태와 일치할 때만 내려진다.
- 마지막 MCP가 정상 종료되면 presence가 즉시 제거되고 약 5초 후 relay가 종료된다.
- Codex/ChatGPT Desktop 또는 MCP가 비정상 종료되어 정리 요청을 보내지 못하면 presence TTL 90초와 종료 유예 5초가 적용되어 마지막 heartbeat 후 최대 약 95초 안에 relay가 종료된다.
- Figma 플러그인이나 lease가 남아 있어도 MCP presence가 하나도 없으면 relay 종료를 막지 않는다.
- 새 MCP가 5초 유예 중 시작되면 종료가 취소되고 기존 relay를 재사용한다.

따라서 relay는 MCP와 별도 프로세스이지만 포트 `3055`를 영구 점유하도록 방치되지 않는다. daemon이 끝나면 listener와 일치하는 런타임 상태 파일이 함께 정리된다.

런타임 진단 파일은 `%LOCALAPPDATA%\LazyFigmaMCP\runtime`의 `relay.json`, `relay.lock`, `relay.log`에 있다. `relay.json`의 인증 값은 로컬 제어용 비밀이므로 출력하거나 공유하지 않는다.

## 관리 도구

- `prepare_figma`: relay를 준비하고 플러그인을 기다린 뒤 lease, 채널 접속과 실제 문서 왕복까지 검증한다. 디자인 작업의 첫 호출이다.
- `get_relay_status`: 인증 정보나 채널 없이 relay, 플러그인, conflict와 lease 상태를 조회한다.
- `shutdown_relay`: 검증된 관리형 relay에만 종료를 요청한다. 다른 MCP presence나 활성 lease가 있으면 기본 요청은 거부된다.

`shutdown_relay`는 알 수 없는 포트 소유자를 PID로 종료하지 않는다.

## 상태별 조치

| 상태 | 의미와 조치 |
|---|---|
| `ready` | 문서 왕복까지 성공했다. 디자인 작업을 계속한다. |
| `plugin_not_connected` | 사용자가 대상 파일을 열고 플러그인을 실행한다. 플러그인이 열려 있으면 자동 재연결 중이므로 같은 세션에서 `prepare` 또는 `prepare_figma`를 다시 시도한다. Connect를 먼저 요구하지 않는다. |
| `plugin_busy` | 다른 MCP 작업이 단일 lease를 사용 중이다. 그 작업이 끝난 뒤 다시 시도한다. |
| `plugin_conflict` | 플러그인이 둘 이상 연결됐다. 하나만 남기고 다시 시도한다. |
| `legacy_relay_detected` | 이전 수동 `bun socket` relay가 포트에 있다. 아래의 검증된 migration 절차를 따른다. |
| `relay_port_conflict` | 포트 `3055`가 다른 서비스에 점유됐다. 소유자를 확인하고 임의 종료하지 않는다. |
| `protocol_mismatch` | server, daemon 또는 plugin 빌드가 서로 다르다. 모두 현재 빌드로 재시작한다. |
| `relay_unhealthy` | 런타임 상태와 실제 relay의 identity/health가 일치하지 않는다. 로그와 상태 파일을 점검한다. |
| `roundtrip_failed` | 플러그인 등록 뒤 실제 Figma 명령 응답이 오지 않았다. 플러그인 연결을 확인하고 다시 실행한다. |

## 이전 수동 relay에서 migration

관리형 MCP는 `3055`를 점유한 프로세스를 자동 종료하지 않는다. `legacy_relay_detected`가 나오면 PowerShell에서 먼저 정확한 소유자를 확인한다.

```powershell
$relayConnection = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 3055 -State Listen
$relayOwnerPid = $relayConnection.OwningProcess
Get-CimInstance Win32_Process -Filter "ProcessId = $relayOwnerPid" |
  Select-Object ProcessId, ExecutablePath, CommandLine
```

명령행과 작업 위치가 이 저장소에서 사용자가 직접 시작한 이전 `bun socket`임을 확인한 경우에만 그 PID를 종료한다.

```powershell
Stop-Process -Id $relayOwnerPid
```

그 다음 MCP server를 재시작하거나 `prepare_figma`를 다시 호출한다. 소유자가 다르거나 확신할 수 없으면 종료하지 말고 포트 충돌로 보고한다.

## 개발용 수동 relay

`bun socket`은 relay 자체를 개발하거나 legacy protocol을 시험할 때만 사용한다.

```powershell
cd <repo-root>
bun socket
```

이 프로세스는 관리형 daemon이 아니므로 MCP 운영 흐름과 동시에 실행하지 않는다. 평소 Figma 디자인 작업에서는 MCP server의 자동 bootstrap을 사용한다.

## 소스 변경 후 재시작

1. 저장소 루트에서 `bun run security:check`를 실행한다.
2. MCP client의 Lazy Figma MCP server를 재시작한다.
3. plugin의 `code.js`, `ui.html` 또는 `manifest.json`이 바뀌었다면 Figma에서 개발 플러그인을 다시 실행한다.
4. relay 코드가 바뀌었다면 기존 관리형 relay가 종료된 뒤 새 MCP가 현재 `dist/relay-daemon.js`를 시작하게 한다.

Git HEAD가 최신이어도 실행 중인 프로세스는 재시작 전까지 이전 코드를 사용한다.
