# Public Repository Path Safety 설계

- 작성일: 2026-08-06
- 저장소: `lazyant91/lazy-figma-mcp`
- 브랜치: `codex/public-repository-path-safety`
- 기준 SHA: `e60a7b3878cf6a85b9b71790a995c192751bc1f4`

## 배경

현재 공개 저장소의 README, 운영 문서, 에이전트 지침, MCP 설정 예시, 테스트와 과거 설계·계획 문서에는 특정 사용자의 로컬 저장소 경로와 사용자 프로필 경로가 포함되어 있다. 이 경로는 Lazy Figma MCP의 제품 제약이 아니며, clone 또는 fork한 사용자의 설치 위치와도 일치하지 않는다.

이번 변경은 공개된 Git 이력을 재작성하지 않는다. 현재 `main`을 기준으로 새 수정 커밋을 추가하여 최신 파일만 정리한다. 따라서 과거 커밋을 직접 조회하면 기존 경로가 남아 있을 수 있다.

## 목표

1. 현재 추적 파일에서 특정 사용자의 저장소 경로와 사용자 프로필 경로를 제거한다.
2. README와 `USAGE.md`가 임의 위치에 clone 또는 fork한 사용자에게 적용되도록 만든다.
3. `AGENTS.md`와 `CLAUDE.md`는 저장소 상대 경로만 사용하여 clone 위치와 무관하게 해석되도록 만든다.
4. MCP 실행 설정은 사용자별 절대 경로를 공개 저장소에 커밋하지 않고 로컬에서 생성하도록 한다.
5. 추적 파일에 구체적인 개인 경로가 다시 들어오면 테스트가 실패하도록 한다.
6. README의 수동 relay·채널 복사 절차를 현재의 `prepare_figma` 관리형 워크플로와 일치시킨다.

## 비목표

- 기존 커밋의 amend, rebase 또는 filter-repo 처리
- `main` 강제 푸시와 GitHub 캐시·PR 참조 제거
- 사용자의 전역 Codex 파일처럼 공개 저장소 밖에 있는 로컬 파일 변경
- MCP 도구 계약, relay 프로토콜, 포트, 보안 제한 또는 플러그인 ID 변경
- 멀티 플러그인 지원 추가
- 새로운 설치 프로그램 또는 CI 워크플로 추가

## 선택한 접근

현재 트리를 포괄적으로 정리하고 자동 회귀 검사를 추가한다.

- 문서만 수정하는 방식은 `.mcp.json`, 플러그인 UI와 테스트가 개인 경로를 계속 고정하므로 제외한다.
- 공개 이력을 재작성하는 방식은 커밋 SHA, 기존 clone과 병합된 PR에 영향을 주며 이번 합의 범위를 넘으므로 제외한다.
- 새 커밋은 기존 공개 이력을 그대로 보존하면서 현재 사용 안내와 구성 예시를 안전하게 만든다.

## 공개 경로 표기 정책

문서에서는 다음 표기만 사용한다.

| 표기 | 의미 |
|---|---|
| `<repo-root>` | 사용자가 Lazy Figma MCP를 clone한 저장소 루트 |
| `<codex-home>` | 사용자별 Codex 설정 디렉터리 |
| `src/plugin/manifest.json` | 저장소 루트 기준 Figma 플러그인 manifest |
| `dist/server.js` | 저장소 루트 기준 빌드된 MCP 진입점 |

`<repo-root>`와 `<codex-home>`는 그대로 실행하는 문자열이 아니라 사용자의 실제 경로로 바꾸는 자리표시자임을 README와 `USAGE.md`에서 명시한다. Windows JSON 예시는 `C:\\path\\to\\lazy-figma-mcp\\dist\\server.js`처럼 명백한 예시 경로를 사용하며, 실제 설치 위치가 사용자마다 다름을 인접 문장으로 설명한다.

에이전트 지침은 명령을 저장소 루트에서 실행한다는 전제와 상대 경로만 기록한다. 특정 드라이브 문자, `workspace` 디렉터리 또는 사용자 이름을 저장소의 고정 조건으로 취급하지 않는다.

## 로컬 MCP 설정 수명주기

사용자별 절대 경로가 필요한 실제 `.mcp.json`은 생성 산출물로 취급한다.

1. 추적 중인 `.mcp.json`을 `.mcp.json.example`로 바꾼다.
2. `.mcp.json.example`에는 사용자가 치환해야 하는 명백한 절대 경로 예시만 둔다.
3. 실제 `.mcp.json`은 `.gitignore`에 추가한다.
4. `scripts/setup.sh`는 현재 checkout 위치를 계산하여 `.mcp.json`과 `.cursor/mcp.json`에 실제 절대 경로를 기록하는 기존 동작을 유지한다.
5. 플러그인 UI가 표시하는 JSON도 예시 경로를 사용하고, 복사한 뒤 실제 clone 경로로 바꿔야 함을 UI 문구로 안내한다.

이 구조에서는 clone 위치가 달라도 setup script가 정확한 로컬 설정을 만들며, 생성된 개인 경로는 Git의 추적 대상이 되지 않는다. setup script를 사용하지 않는 사용자는 `.mcp.json.example` 또는 문서의 클라이언트별 예시를 복사하여 경로를 직접 치환한다.

## 파일별 변경

### 사용자·에이전트 문서

- `README.md`: `<repo-root>` 정의, clone 위치 가변성, 로컬 설정 생성 절차와 현재 관리형 `prepare_figma` 흐름을 중심으로 갱신한다.
- `USAGE.md`: 모든 고정 로컬 경로를 상대 경로 또는 자리표시자로 바꾸고, 기존 관리형 relay 운영 설명을 유지한다.
- `AGENTS.md`, `CLAUDE.md`: canonical local path 섹션을 저장소 상대 경로 정책으로 바꾸고 수동 `bun socket`/`join_channel` 기본 흐름을 `prepare_figma` 기본 흐름으로 교체한다. 수동 relay 명령은 진단용 명령으로만 남길 수 있다.

### 구성과 UI

- `.mcp.json`을 추적 대상에서 제거하고 `.mcp.json.example`을 추가한다.
- `.gitignore`에 실제 `.mcp.json`을 추가한다.
- `src/plugin/ui.html`의 MCP JSON에 예시 절대 경로와 치환 안내를 사용한다.
- `scripts/setup.sh`는 checkout 기반 절대 경로를 생성하는지 테스트로 보존한다.

### 테스트

- `tests/public-repository-path-safety.test.ts`를 추가한다.
- 테스트는 `git ls-files`로 현재 공개 커밋에 포함되는 추적 파일을 열거한다. 따라서 일반 검색에서 빠지기 쉬운 ignored-but-tracked 문서도 검사한다.
- UTF-8 텍스트 파일을 검사해 구체적인 Windows 사용자 프로필 경로, macOS/Linux 홈 경로와 특정 workspace 기반 저장소 절대 경로를 거부한다.
- relay runtime 테스트의 `C:\\Users\\tester\\AppData\\Local`처럼 경로 처리 자체를 검증하는 명시적 합성 fixture만 파일과 값 단위 allowlist로 허용한다.
- 안전성 테스트 자체에는 실제 사용자 이름이나 현재 노출 경로를 문자열로 복사하지 않는다. 일반화된 패턴으로 탐지한다.
- `tests/project-identity.test.ts`와 `tests/supply-chain-security.test.ts`는 `.mcp.json.example`, setup script의 checkout 기반 경로 생성과 UI의 예시 경로를 검증하도록 바꾼다.
- 문서 계약 테스트 이름과 기대값에서 `fixed personal workflow` 개념을 제거하고 portable managed workflow를 검증한다.

### 과거 설계·계획 문서

현재 추적 중인 `docs/superpowers/plans`와 `docs/superpowers/specs`의 구체적인 로컬 경로도 `<repo-root>`와 `<codex-home>`로 바꾼다. 문서가 설명하는 당시 결정과 명령의 의미는 유지하고 경로만 일반화한다. Git 과거 커밋은 변경하지 않는다.

## 관리형 Figma 워크플로 문서 기준

최신 안내의 기본 순서는 다음과 같다.

1. 사용자가 Figma Desktop에서 대상 파일을 열고 Lazy Figma MCP 플러그인을 실행한다.
2. 에이전트가 `prepare_figma`를 호출한다.
3. MCP가 관리형 relay의 상태를 확인하고 필요하면 단일 relay를 시작한다.
4. 플러그인의 자동 연결을 기다리고, 최초 자동 연결이 이미 실패한 경우에만 사용자가 `Connect`를 눌러 재시도한다.
5. `prepare_figma`가 단일 플러그인, lease와 문서 왕복을 확인한 뒤 에이전트가 작업한다.

사용자에게 relay 터미널 로그나 채널명을 읽도록 요구하지 않는다. `bun socket`과 `join_channel`은 관리형 기본 절차로 소개하지 않는다.

## 오류 처리와 호환성

- setup script 실행 전 `.mcp.json`이 없다는 사실은 의도된 상태이며 README가 생성 또는 수동 복사 절차를 바로 안내한다.
- 예시 파일의 경로를 치환하지 않고 사용한 경우 MCP가 시작되지 않을 수 있음을 문서에 명시한다.
- 기존에 사용자가 로컬에서 생성한 `.mcp.json`은 ignore 대상이므로 이후 개인 경로가 다시 커밋 후보에 포함되지 않는다.
- 현재 동작 중인 MCP·relay 프로세스, 글로벌 MCP 등록과 전역 Skill 파일은 변경하지 않는다.

## 검증

구현은 다음 순서로 검증한다.

1. 새 안전성 테스트를 먼저 추가하고 현재 개인 경로 때문에 예상대로 실패하는지 확인한다.
2. 구성, 테스트와 문서를 치환한 후 안전성 테스트가 통과하는지 확인한다.
3. `bun test`로 전체 테스트를 실행한다.
4. `bun run security:check`로 의존성 감사, 전체 테스트와 루트 빌드를 실행한다.
5. `src/mcp_server`에서 `bun run build`를 실행한다.
6. `git diff --check`와 추적 파일 경로 검색을 실행한다.
7. 변경이 문서·구성과 회귀 테스트에만 한정되고 MCP/relay 런타임 계약이 바뀌지 않았는지 diff를 검토한다.

실제 Figma Desktop 왕복은 MCP나 플러그인 동작을 변경하지 않으므로 이번 완료 조건에 포함하지 않는다.

## 완료 조건

1. 현재 브랜치의 추적 파일에 구체적인 개인 저장소·프로필 경로가 없다.
2. clone/fork 위치가 다른 사용자가 README와 `USAGE.md`를 따라 자신의 경로로 구성할 수 있다.
3. 실제 `.mcp.json`은 로컬 생성 파일이며 Git이 무시한다.
4. agent 문서는 저장소 상대 경로와 관리형 `prepare_figma` 흐름을 사용한다.
5. 안전성 테스트가 추적 파일 전체를 검사하고 합성 fixture 이외의 구체적인 개인 경로를 거부한다.
6. 전체 테스트, 보안 검사, 빌드와 diff 검증이 통과한다.
7. 기존 공개 커밋과 `main` 이력은 재작성하지 않는다.
