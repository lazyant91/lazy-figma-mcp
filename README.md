# Lazy Figma MCP

ChatGPT Desktop, Codex 같은 MCP 호스트와 웹 ChatGPT의 Remote 작업 세션이 Figma Desktop에서 현재 열린 문서를 읽고 수정할 수 있게 연결하는 로컬 MCP 프로젝트다.

상세 설치·운영·문제 해결 절차는 [`USAGE.md`](USAGE.md)를 기준으로 사용한다.

## 경로 표기

이 문서에서 `<repo-root>`는 각 사용자가 이 저장소를 clone 또는 fork한 디렉터리를 뜻한다. 설치 위치는 사용자마다 다르며 `<repo-root>`를 그대로 입력하지 말고 실제 checkout 경로로 바꿔야 한다.

저장소 안의 주요 경로는 다음과 같다.

- MCP source: `src/mcp_server/`
- Figma plugin: `src/plugin/`
- Figma manifest: `src/plugin/manifest.json`
- Managed relay: `src/socket.ts`, `src/relay-daemon.ts`
- Built MCP entry: `dist/server.js`
- Built relay daemon: `dist/relay-daemon.js`
- Built Remote client: `dist/remote-figma-client.js`
- Remote agent Skill: `skills/remote-figma/SKILL.md`
- Tests: `tests/`

## 구성

```text
MCP client
  ↕ stdio
MCP server (dist/server.js, client session process)
  ↕ presence / control API / WebSocket
Managed relay daemon (127.0.0.1:3055, per-user singleton)
  ↕ private channel + single lease
Figma Desktop plugin (src/plugin)
  ↕ Figma Plugin API
Open Figma document
```

MCP server가 relay 상태를 확인하고 필요할 때 `dist/relay-daemon.js`를 자동 실행한다. 일반적인 디자인 작업에서는 별도의 relay 터미널을 열지 않는다.

웹 ChatGPT가 Remote로 작업할 때는 `dist/remote-figma-client.js`가 MCP client 역할을 맡아 `dist/server.js`를 자식 프로세스로 소유한다. 에이전트는 raw MCP 메시지를 직접 만들지 않고 전용 클라이언트의 `start`, `tools`, `describe`, `call`, `export`, `end` 액션만 사용한다.

## 빠른 시작

### 1. 의존성 설치와 빌드

PowerShell 또는 사용 중인 셸에서 실제 checkout으로 이동한다.

```powershell
cd <repo-root>
bun install --frozen-lockfile
bun run security:check
```

`<repo-root>`는 명령용 고정 문자열이 아니라 실제 clone 경로의 자리표시자다.

### 2. MCP 클라이언트 설정

Git Bash 또는 호환 Bash 환경에서는 다음 스크립트가 현재 checkout 위치를 계산하여 빌드하고, Git이 무시하는 로컬 `.mcp.json`과 `.cursor/mcp.json`을 생성한다.

```bash
cd <repo-root>
bash scripts/setup.sh
```

수동 설정 시 `.mcp.json.example`을 복사하고 예시 경로를 자신의 절대 checkout 경로로 바꾼다. 예를 들어 Windows에서 저장소가 `C:\path\to\lazy-figma-mcp`에 있다면 서버 경로는 다음과 같다.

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

`.mcp.json.example`은 공개 예시이고 실제 `.mcp.json`은 사용자별 로컬 파일이다. 클라이언트별 필드와 Codex TOML 예시는 [`USAGE.md`](USAGE.md)에 있다.

### 3. 웹 ChatGPT + Remote 세션

웹 ChatGPT 프로젝트에서는 `skills/remote-figma/SKILL.md`와 `skills/remote-figma/TOOL_GUIDE.md`를 프로젝트 지침에 등록한다. 복사 가능한 지침은 `skills/remote-figma/PROJECT_INSTRUCTIONS.md`에 있다.

사용자가 **Figma 작업 시작**이라고 하면 에이전트가 Remote로 다음 built client를 대화형 프로세스로 실행한다.

```powershell
cd <repo-root>
bun run dist/remote-figma-client.js
```

에이전트는 반환된 Remote PID를 기록하고 `start` 액션을 보낸다. 전용 클라이언트가 MCP 초기화, live `tools` 목록 수집과 `prepare_figma`를 처리한다. 필요한 도구는 `describe`로 정확한 스키마를 확인한 뒤 `call`한다.

한 번 시작한 Figma 세션은 자연어 디자인 요청이 여러 번 이어져도 **같은 PID**로 유지한다. 부모 frame을 만든 뒤 반환 node ID를 자식의 `parentId`로 사용하고, 의존 쓰기는 순차 실행한다. 화면 단위 결과는 구조 재조회 후 전용 `export` 액션으로 `.remote-temp/figma/`에 저장한다.

사용자가 **Figma 작업 종료**라고 하면 같은 PID에 `end`를 보내고 `childClosed: true`와 Remote 프로세스 종료를 확인한다. 요청 하나가 끝날 때마다 서버를 종료하지 않는다.

### 4. Figma 개발 플러그인 등록

Figma Desktop의 `Plugins` → `Development` 메뉴에서 다음 manifest를 등록한다.

```text
<repo-root>\src\plugin\manifest.json
```

저장소 상대 경로는 `src/plugin/manifest.json`이며 플러그인 표시명은 **Lazy Figma MCP**다.

### 5. 관리형 연결 준비와 작업

1. 사용자가 Figma Desktop에서 대상 파일을 열고 Lazy Figma MCP 플러그인을 실행한다.
2. 플러그인은 relay가 아직 없으면 대기 상태에서 capped backoff로 자동 재연결한다.
3. 에이전트 또는 전용 Remote client가 디자인 도구보다 먼저 `prepare_figma`를 호출한다.
4. MCP가 relay를 확인하고 필요하면 시작한 뒤 단일 플러그인, lease와 문서 왕복을 검증한다.
5. `prepare_figma`가 `ready`를 반환하면 에이전트가 디자인을 읽고 작업한 뒤 다시 읽어 검증한다.
6. 수동 `Connect`는 사용자가 직접 Disconnect했거나 자동 재연결이 치명적 오류로 중단된 뒤 명시적으로 다시 연결할 때만 사용한다.

에이전트는 relay 터미널에서 채널명을 읽지 않으며 사용자는 채널을 복사할 필요가 없다. 현재 워크플로는 연결된 Figma 플러그인 하나와 활성 작업 lease 하나를 지원한다.

## 여러 Figma 페이지 작업

1. `prepare_figma`가 성공한 뒤 필요하면 `get_document_info`로 페이지 목록을 확인한다.
2. 반환된 페이지 ID를 현재 작업 동안 재사용한다.
3. `get_page_info`, 페이지 범위 검색, 생성 도구에 `pageId`를 전달한다.
4. 다른 페이지의 조회·생성은 기본적으로 사용자가 보고 있는 페이지를 바꾸지 않는다.
5. 실제 화면 전환이 필요할 때만 `switch_page` 또는 다른 페이지 노드에 대한 `set_focus`를 사용한다.
6. 페이지를 추가·삭제·이름 변경·재정렬한 뒤에는 `get_document_info({ refresh: true })`를 호출한다.

## 주요 MCP 도구

### 관리와 문서 상태

- `prepare_figma`
- `get_relay_status`
- `shutdown_relay`
- `get_document_info`, `get_page_info`, `switch_page`
- `get_selection`, `read_my_design`
- `get_node_info`, `get_nodes_info`
- `set_focus`, `set_selections`

### 조회와 검색

- `get_local_components`
- `get_styles`
- `scan_nodes_by_types`
- `scan_text_nodes`
- `get_annotations`
- `get_reactions`

### 생성과 수정

- `create_rectangle`, `create_frame`, `create_section`, `create_text`
- `create_component_instance`
- `set_text_content`, `set_multiple_text_contents`
- `set_fill_color`, `set_stroke_color`, `set_image_fill`
- `move_node`, `resize_node`, `clone_node`, `rename_node`, `set_parent`
- Auto Layout 관련 도구

### 삭제·내보내기·연결

- `delete_node`, `delete_multiple_nodes`
- `export_node_as_image`
- `create_connections`, `set_default_connector`

## 빌드와 테스트

저장소 루트에서 실행한다.

```powershell
cd <repo-root>
bun test
bun run build
bun run security:check
```

하위 MCP TypeScript 패키지를 별도로 확인할 때:

```powershell
cd <repo-root>\src\mcp_server
bun install --frozen-lockfile
bun run build
bun audit
```

`bun run security:check`는 루트와 하위 패키지 의존성 감사, 전체 Bun 테스트와 루트 tsup 빌드를 실행한다. 소스를 다시 빌드한 뒤에는 MCP 클라이언트의 서버 프로세스를 재시작해야 최신 번들을 사용한다.

## Relay 수동 진단

`bun socket`은 relay 자체를 개발하거나 legacy protocol을 진단할 때만 사용한다.

```powershell
cd <repo-root>
bun socket
```

수동 relay는 관리형 daemon과 동시에 실행하지 않는다. 포트 충돌이 발생하면 프로세스의 명령행과 소유자를 확인하기 전에는 임의로 종료하지 않는다.

## 보안 기본값

- relay는 기본적으로 `127.0.0.1:3055`에만 바인딩된다.
- 플러그인은 암호학적 난수 채널을 내부적으로 생성한다.
- relay는 연결 수, 채널 수, 메시지 속도와 payload 크기를 제한한다.
- 플러그인은 외부 analytics를 전송하지 않는다.
- 원격 이미지 URL은 로컬·사설·예약 주소로 해석되면 차단된다.
- 개인용 로컬 사용에서는 외부 바인딩 환경변수를 설정하지 않는다.

자세한 검토 기록은 `docs/security/2026-08-05-security-review.md`에 있다.

## 개발 시 주의사항

- Figma 플러그인은 별도 번들 없이 `src/plugin/code.js`를 직접 실행한다.
- MCP 프로토콜은 stdout을 사용하므로 서버 로그는 stderr로만 출력한다.
- 큰 작업은 progress update와 chunking을 사용한다.
- 노드 수정 전에 `get_selection`, `read_my_design` 또는 대상 조회 도구로 현재 상태를 확인한다.
- 페이지가 필요한 작업은 `get_document_info`에서 받은 ID를 사용한다.

## Upstream과 라이선스

이 저장소는 기존 오픈소스 Figma MCP 구현을 기반으로 로컬 운용, 전체 페이지 컨텍스트와 보안 강화를 적용한 포크다. 원본 이력과 저작권 정보는 Git 커밋 기록과 `LICENSE`에 보존돼 있다.

MIT License
