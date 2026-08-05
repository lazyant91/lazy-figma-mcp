# Lazy Figma MCP

개인용 로컬 환경에서 ChatGPT Desktop, Codex CLI 같은 MCP 클라이언트가 Figma Desktop의 열린 문서를 읽고 수정할 수 있게 연결하는 프로젝트다.

상세한 설치·실행 절차는 [`USAGE.md`](USAGE.md)를 기준으로 사용한다.

## 구성

```text
MCP client
  ↕ stdio
MCP server: dist/server.js
  ↕ WebSocket
Local relay: bun socket / 127.0.0.1:3055
  ↕ WebSocket channel
Figma Desktop plugin: src/plugin
  ↕ Figma Plugin API
Open Figma document
```

소스 구조:

- `src/mcp_server/` — TypeScript MCP 서버
- `src/plugin/` — Figma Desktop 개발 플러그인
- `src/socket.ts` — 로컬 WebSocket relay
- `src/socket-security.ts` — relay 입력·연결 제한
- `tests/` — Bun 자동 테스트
- `dist/server.js` — MCP 클라이언트가 실행하는 빌드 결과

## 고정 로컬 경로

```text
저장소
Z:\workspace\lazy-figma-mcp

Figma manifest
Z:\workspace\lazy-figma-mcp\src\plugin\manifest.json

MCP server
Z:\workspace\lazy-figma-mcp\dist\server.js
```

## 빠른 시작

### 1. 최신 빌드

```powershell
cd Z:\workspace\lazy-figma-mcp
bun install --frozen-lockfile
bun run security:check
```

### 2. Relay 실행

별도 PowerShell 창에서 실행한다.

```powershell
cd Z:\workspace\lazy-figma-mcp
bun socket
```

기본 주소는 `ws://127.0.0.1:3055`다.

### 3. Figma 개발 플러그인 등록

Figma Desktop의 개발 플러그인 메뉴에서 다음 manifest를 등록한다.

```text
Z:\workspace\lazy-figma-mcp\src\plugin\manifest.json
```

플러그인 표시명은 **Lazy Figma MCP**다.

### 4. MCP 클라이언트 설정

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

ChatGPT Desktop의 필드별 값과 Codex CLI의 TOML 예시는 [`USAGE.md`](USAGE.md)에 정리돼 있다.

### 5. 채널 연결

1. Figma에서 플러그인을 실행하고 `Connect`를 누른다.
2. 플러그인에 표시된 채널을 확인한다.
3. MCP 클라이언트에서 `join_channel`을 호출한다.
4. 연결 직후 `get_document_info`로 문서와 페이지 목록을 읽는다.

## 여러 Figma 페이지 작업

1. `join_channel` 이후 `get_document_info`를 한 번 호출한다.
2. 반환된 페이지 ID를 현재 작업 동안 재사용한다.
3. `get_page_info`, 페이지 범위 검색, 생성 도구에 `pageId`를 전달한다.
4. 다른 페이지의 조회·생성은 기본적으로 사용자가 보고 있는 페이지를 바꾸지 않는다.
5. 실제 화면 전환이 필요할 때만 `switch_page` 또는 다른 페이지 노드에 대한 `set_focus`를 사용한다.
6. 페이지를 추가·삭제·이름 변경·재정렬한 뒤에는 `get_document_info({ refresh: true })`를 호출한다.

예시:

```text
get_document_info()
get_local_components({ pageId: "BUTTONS_PAGE_ID" })
create_component_instance({
  componentId: "BUTTON_COMPONENT_ID",
  pageId: "WORKSPACE_PAGE_ID",
  x: 100,
  y: 100
})
set_focus({ nodeId: "NEW_INSTANCE_ID" })
```

## 주요 MCP 도구

### 문서와 선택

- `get_document_info`
- `get_page_info`
- `switch_page`
- `get_selection`
- `read_my_design`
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

```powershell
cd Z:\workspace\lazy-figma-mcp
bun test
bun run build
bun run security:check
```

하위 MCP TypeScript 패키지도 확인할 때:

```powershell
cd Z:\workspace\lazy-figma-mcp\src\mcp_server
bun install --frozen-lockfile
bun run build
bun audit
```

`bun run security:check`는 다음을 실행한다.

- 루트와 하위 패키지 보안 감사
- 전체 Bun 테스트
- `dist/server.js` 번들 빌드

소스를 다시 빌드한 뒤에는 MCP 클라이언트의 서버 프로세스를 재시작해야 최신 번들을 사용한다.

## 보안 기본값

- relay는 기본적으로 `127.0.0.1:3055`에만 바인딩된다.
- 플러그인은 암호학적 난수 채널을 생성한다.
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

이 저장소는 기존 오픈소스 Figma MCP 구현을 기반으로 개인용 로컬 운용, 전체 페이지 컨텍스트와 보안 강화를 적용한 포크다. 원본 이력과 저작권 정보는 Git 커밋 기록과 `LICENSE`에 보존돼 있다.

MIT License
