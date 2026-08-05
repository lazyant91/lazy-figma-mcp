# Lazy Figma MCP 명칭 및 운영 경로 정리 설계

- 작성일: 2026-08-05
- 저장소: `lazyant91/lazy-figma-mcp`
- 브랜치: `chore/lazy-figma-mcp-rename`
- 기준 SHA: `92b6df05e6d78028930ae942d96c7811e30aaaf8`

## 목표

개인용 로컬 Figma MCP의 명칭, 경로와 실행 절차를 `lazy-figma-mcp` 기준으로 통일한다. 시간이 지난 뒤에도 `USAGE.md`만 보고 ChatGPT Desktop 또는 Codex CLI, Figma Desktop 플러그인과 WebSocket relay를 다시 연결할 수 있어야 한다.

## 고정 운영 경로

```text
저장소:
Z:\workspace\lazy-figma-mcp

Figma Desktop 개발 플러그인:
Z:\workspace\lazy-figma-mcp\src\plugin\manifest.json

ChatGPT Desktop MCP server:
Z:\workspace\lazy-figma-mcp\dist\server.js

WebSocket relay:
cd Z:\workspace\lazy-figma-mcp
bun socket
```

## 소스 구조

다음 두 디렉터리를 역할 중심 이름으로 변경한다.

```text
src/cursor_mcp_plugin -> src/plugin
src/talk_to_figma_mcp -> src/mcp_server
```

빌드 설정, 테스트, Dockerfile, setup script, manifest 참조와 문서를 모두 새 경로에 맞춘다. MCP 도구 계약과 WebSocket 프로토콜은 변경하지 않는다.

## 명칭 정책

| 대상 | 최종 값 |
|---|---|
| 표시명 | `Lazy Figma MCP` |
| 패키지명 | `lazy-figma-mcp` |
| 실행 bin | `lazy-figma-mcp` |
| MCP 설정 키 | `lazy-figma-mcp` |
| MCP 내부 서버명 | `LazyFigmaMCP` |
| Figma 플러그인명 | `Lazy Figma MCP` |

`TalkToFigma`, `TalkToFigmaMCP`, `Talk to Figma MCP`, `Cursor Talk to Figma MCP`, `cursor-talk-to-figma-mcp`는 패키지 메타데이터, 실행 설정, 사용자 문서와 UI에서 제거한다.

원 프로젝트 출처를 설명하는 업스트림 URL과 라이선스 기록은 사실 관계 보존을 위해 `Upstream` 문맥으로 유지한다. Git remote와 GitHub 저장소 주소는 바꾸지 않는다.

## 로컬 MCP 설정

`.mcp.json`은 로컬 빌드 결과를 직접 실행하도록 한다.

```json
{
  "mcpServers": {
    "lazy-figma-mcp": {
      "command": "bun",
      "args": ["run", "Z:\\workspace\\lazy-figma-mcp\\dist\\server.js"]
    }
  }
}
```

ChatGPT Desktop 안내는 다음 한 가지 방식으로 통일한다.

```text
실행 명령: bun
인자: run
인자: Z:\workspace\lazy-figma-mcp\dist\server.js
작업 디렉터리: Z:\workspace\lazy-figma-mcp
```

Codex CLI 예시는 현재 설치된 CLI의 도움말을 실제로 확인한 뒤 작성하며, 검증하지 못한 문법은 확정 명령으로 적지 않는다.

## 문서

루트에 `USAGE.md`를 추가한다.

필수 내용:

1. 최초 설치와 최신 빌드
2. ChatGPT Desktop MCP 설정
3. Codex CLI MCP 설정
4. Figma Desktop 개발 플러그인 등록
5. `bun socket` 실행
6. 플러그인 채널 생성과 MCP `join_channel`
7. 평소 실행 순서
8. 소스 변경 후 재빌드
9. 데이터 흐름
10. 연결 실패 시 점검 순서

데이터 흐름은 다음과 같다.

```text
ChatGPT Desktop / Codex CLI
  <-> stdio
Lazy Figma MCP server (dist/server.js)
  <-> WebSocket
Local relay (bun socket, 127.0.0.1:3055)
  <-> WebSocket
Figma Desktop development plugin (src/plugin)
  <-> Figma document
```

`README.md`, `AGENTS.md`, `CLAUDE.md`, `.mcp.json`, `scripts/setup.sh`, `smithery.yaml`, 패키지 파일과 테스트의 경로·명칭을 갱신한다. 현재 개인용 운영과 충돌하는 오래된 업스트림 설치 안내 `DRAGME.md`는 구현 단계에서 제거하고, 현재 사용법은 README와 `USAGE.md`에만 유지한다.

## 빌드와 검증

최종 작업 SHA에서 다음을 실행한다.

```powershell
cd Z:\workspace\lazy-figma-mcp
bun install --frozen-lockfile
bun run security:check
cd src\mcp_server
bun run build
```

추가 확인:

- 루트와 하위 패키지 보안 감사 취약점 0건
- 전체 테스트 통과
- 최신 `dist/server.js` 생성
- MCP stdio 시작 확인
- relay loopback 시작 확인
- `src/plugin/manifest.json` 확인
- 오래된 제품명은 업스트림 출처 문맥에만 남는지 검색
- `git diff --check`
- 최종 작업 트리 clean

경로가 변경되므로 실제 Figma Desktop 왕복 검증은 새 manifest와 새 `dist/server.js`를 등록한 뒤 사용자 수동 검증 항목으로 남긴다.

## 비목표

- MCP 도구 입력·출력 변경
- WebSocket 프로토콜 변경
- 보안 제한값 변경
- Figma 문서 조작 동작 변경
- 저장소 또는 remote URL 변경
- Figma 플러그인 ID 변경

## 완료 조건

1. `src/plugin`, `src/mcp_server` 구조가 적용된다.
2. 사용자 노출 명칭이 `Lazy Figma MCP`로 통일된다.
3. 패키지명과 MCP 설정 키가 `lazy-figma-mcp`로 통일된다.
4. README와 `USAGE.md`에 고정 경로가 동일하게 기록된다.
5. 최신 `dist/server.js`가 생성된다.
6. 테스트, 보안 감사와 빌드가 통과한다.
7. 실제 Figma 재등록과 검증 체크리스트가 제공된다.
