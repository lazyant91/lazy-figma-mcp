# Lazy Figma MCP 사용법

이 문서는 시간이 지난 뒤에도 로컬 실행 절차를 바로 복구할 수 있도록 만든 개인용 운영 메모다.

## 고정 경로

```text
저장소
Z:\workspace\lazy-figma-mcp

Figma Desktop 개발 플러그인 manifest
Z:\workspace\lazy-figma-mcp\src\plugin\manifest.json

MCP server 실행 파일
Z:\workspace\lazy-figma-mcp\dist\server.js

WebSocket relay 실행 위치
Z:\workspace\lazy-figma-mcp
```

위 경로를 기준으로 사용한다. 소스를 수정하더라도 ChatGPT Desktop과 다른 MCP 클라이언트의 서버 경로는 계속 `dist\server.js`로 유지한다.

## 최초 설치 또는 최신 빌드

PowerShell에서 다음을 실행한다.

```powershell
cd Z:\workspace\lazy-figma-mcp
bun install --frozen-lockfile
bun run security:check
cd src\mcp_server
bun install --frozen-lockfile
bun run build
cd ..\..
```

`bun run security:check`는 의존성 감사, 전체 자동 테스트와 루트 MCP 번들 빌드를 함께 실행한다. 성공하면 최신 런타임이 `dist\server.js`에 생성된다.

단순히 소스 변경 후 다시 빌드할 때는 저장소 루트에서 다음만 실행해도 된다.

```powershell
bun run build
```

## ChatGPT Desktop MCP 설정

ChatGPT Desktop의 MCP 서버 설정에서 다음 값을 사용한다.

```text
이름: lazy-figma-mcp
실행 명령: bun
인자 1: run
인자 2: Z:\workspace\lazy-figma-mcp\dist\server.js
작업 디렉터리: Z:\workspace\lazy-figma-mcp
```

JSON 형식을 받는 클라이언트에서는 다음과 같다.

```json
{
  "mcpServers": {
    "lazy-figma-mcp": {
      "command": "bun",
      "args": [
        "run",
        "Z:\\workspace\\lazy-figma-mcp\\dist\\server.js"
      ]
    }
  }
}
```

빌드 후 이미 실행 중인 MCP 프로세스는 이전 번들을 계속 사용할 수 있다. `dist\server.js`를 다시 빌드했다면 ChatGPT Desktop에서 해당 MCP 서버를 재시작한다.

## Codex CLI MCP 설정

Codex의 사용자 설정 파일 `%USERPROFILE%\.codex\config.toml`에 다음 stdio 서버 항목을 추가한다.

```toml
[mcp_servers.lazy-figma-mcp]
command = "bun"
args = ["run", "Z:\\workspace\\lazy-figma-mcp\\dist\\server.js"]
startup_timeout_ms = 20_000
```

설정 후 Codex를 다시 시작하고 MCP 서버 목록에서 `lazy-figma-mcp`를 확인한다. Codex의 설정 형식은 버전에 따라 확장될 수 있으므로, 오랜 시간이 지난 뒤 다시 설정할 때는 당시의 공식 Codex MCP 문서와 함께 확인한다.

## Figma Desktop 개발 플러그인 등록

1. Figma Desktop을 연다.
2. `Plugins` → `Development` → `Import plugin from manifest` 또는 `Link existing plugin`으로 이동한다.
3. 다음 파일을 선택한다.

```text
Z:\workspace\lazy-figma-mcp\src\plugin\manifest.json
```

4. 개발 플러그인 목록에서 **Lazy Figma MCP**를 실행한다.
5. 포트가 `3055`인지 확인한다.

폴더 경로가 변경됐거나 기존 개발 플러그인이 이전 manifest를 가리키면 기존 항목을 제거한 뒤 위 manifest를 다시 등록한다.

## WebSocket relay 실행

MCP 서버와 Figma 플러그인 사이를 연결하는 relay는 별도 터미널에서 계속 실행해야 한다.

```powershell
cd Z:\workspace\lazy-figma-mcp
bun socket
```

정상 시작 메시지는 다음 형태다.

```text
WebSocket relay running on ws://127.0.0.1:3055
```

기본값은 현재 PC에서만 접속 가능한 `127.0.0.1`이다. 개인용 로컬 사용에서는 외부 바인딩 환경변수를 설정하지 않는다.

## 평소 실행 순서

매번 사용할 때는 다음 순서만 기억하면 된다.

1. 저장소 루트에서 `bun socket`을 실행한다.
2. Figma Desktop에서 **Lazy Figma MCP** 개발 플러그인을 실행한다.
3. 플러그인의 `Connect` 버튼을 누른다.
4. 플러그인에 표시된 채널 문자열을 확인한다.
5. ChatGPT Desktop 또는 Codex에서 `join_channel` 도구에 그 채널을 전달한다.
6. 연결 후 `get_document_info`를 호출한다.
7. 이후 필요한 Figma 도구를 사용한다.

MCP 클라이언트가 이미 켜져 있어도 relay와 Figma 플러그인은 별도로 실행하고 연결해야 한다.

## 연결 후 첫 명령

플러그인에 표시된 채널이 예를 들어 `abc123...`이라면 MCP 클라이언트에서 다음 순서로 호출한다.

```text
join_channel({ channel: "플러그인에 표시된 채널" })
get_document_info()
```

전체 페이지 작업에서는 `get_document_info`가 반환한 `pageId`를 보관한 뒤 `get_page_info`, 페이지 범위 검색, 생성 도구에 사용한다. 화면을 실제로 바꿔야 할 때만 `switch_page`를 사용한다.

## 동작 흐름

```text
ChatGPT Desktop 또는 Codex CLI
  ↕ stdio
Lazy Figma MCP server
Z:\workspace\lazy-figma-mcp\dist\server.js
  ↕ WebSocket
Local relay
bun socket / 127.0.0.1:3055
  ↕ WebSocket + channel
Figma Desktop 개발 플러그인
Z:\workspace\lazy-figma-mcp\src\plugin\manifest.json
  ↕ Figma Plugin API
현재 열린 Figma 문서
```

MCP 클라이언트는 `dist\server.js`를 실행한다. 서버는 relay에 연결하고, relay는 같은 채널에 참가한 Figma 플러그인과 명령·응답을 전달한다.

## 소스 변경 후 재빌드

1. 실행 중인 MCP 작업이 있다면 종료하거나 잠시 중단한다.
2. 저장소 루트에서 빌드한다.

```powershell
cd Z:\workspace\lazy-figma-mcp
bun run security:check
```

3. ChatGPT Desktop 또는 Codex의 MCP 서버를 재시작한다.
4. `src\plugin\code.js`, `ui.html` 또는 `manifest.json`을 바꿨다면 Figma에서 개발 플러그인을 다시 실행한다.
5. relay 코드가 바뀌었다면 `bun socket` 터미널도 재시작한다.

Git HEAD가 최신이어도 이미 실행 중인 프로세스는 재시작 전까지 이전 코드를 사용할 수 있다는 점을 기억한다.

## 문제 해결

### MCP 도구가 보이지 않음

- MCP 경로가 `Z:\workspace\lazy-figma-mcp\dist\server.js`인지 확인한다.
- `dist\server.js`가 없으면 `bun run build`를 실행한다.
- MCP 클라이언트를 완전히 재시작한다.

### 플러그인이 relay에 연결되지 않음

- 저장소 루트에서 `bun socket`이 실행 중인지 확인한다.
- relay 출력이 `127.0.0.1:3055`인지 확인한다.
- 플러그인의 포트가 `3055`인지 확인한다.

### `join_channel` 이후 명령이 실패함

- Figma 플러그인에 표시된 최신 채널을 사용했는지 확인한다.
- 플러그인을 다시 연결하면 채널이 새로 생성될 수 있다.
- relay, Figma 플러그인, MCP 클라이언트 세 구성요소가 모두 실행 중인지 확인한다.

### 빌드했는데 이전 동작이 계속됨

- 실행 중인 MCP 서버를 재시작한다.
- 실행 명령이 다른 worktree나 오래된 폴더를 가리키지 않는지 확인한다.
- Figma 개발 플러그인이 `src\plugin\manifest.json`을 가리키는지 확인한다.

### 포트 3055를 사용할 수 없음

다른 relay 또는 이전 프로세스가 실행 중일 수 있다. 먼저 해당 프로세스가 사용자 작업인지 확인하고, 불필요한 프로세스만 종료한 뒤 `bun socket`을 다시 실행한다.
