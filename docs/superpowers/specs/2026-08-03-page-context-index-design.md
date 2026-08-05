# 전체 페이지 컨텍스트 인덱스 설계

- 작성일: 2026-08-03
- 저장소: `lazyant91/lazy-figma-mcp`
- 업스트림: `grab/cursor-talk-to-figma-mcp`
- 기능 브랜치: `feat/page-context-index`
- 시작 SHA: `ddd90f3a6d454ea0b2fc29f1b084f50fd062b880`

## 1. 배경

현재 플러그인은 `documentAccess: "dynamic-page"`를 사용한다. 현재 페이지가 아닌 페이지의 내부 노드를 사용하려면 해당 `PageNode`를 먼저 로드해야 한다.

현재 `get_document_info`는 `figma.currentPage`만 조회하고 `pages`에도 현재 페이지 하나만 반환한다. 따라서 Material 3 Design Kit처럼 컴포넌트가 여러 페이지에 나뉜 파일에서는 AI 에이전트가 필요한 에셋이 있는 페이지를 효율적으로 선택하기 어렵다.

반대로 연결 직후 모든 페이지를 로드하고 모든 내부 노드를 탐색하는 방식도 비효율적이다. 실제 작업에서는 일부 페이지만 사용될 가능성이 높으므로, 페이지 메타데이터와 페이지 내부 탐색을 분리한다.

## 2. 목표

1. 작업 시작 시 전체 페이지의 ID, 이름, 순서, 현재 페이지 여부를 한 번에 얻는다.
2. 초기 인덱스 생성 시 다른 페이지의 내부 노드를 로드하거나 탐색하지 않는다.
3. 이후 명령은 저장된 `pageId`를 직접 사용한다.
4. 페이지 내부 데이터는 실제 기능 호출 시 해당 페이지만 지연 로드한다.
5. 조회와 조작은 기본적으로 Figma Desktop의 현재 화면을 전환하지 않는다.
6. 화면 전환은 명시적 페이지 전환이나 다른 페이지 노드 포커스에서만 수행한다.
7. 기존 MCP 호출 형식과 기본 동작을 가능한 한 유지한다.
8. 페이지 추가·삭제·이름 변경 시 인덱스를 갱신할 수 있다.

## 3. 비목표

이번 1차 단계에서는 다음을 구현하지 않는다.

- 연결 시 모든 페이지의 전체 노드 트리 탐색
- 모든 컴포넌트·프레임·스타일의 선제 캐시
- 페이지 인덱스의 `clientStorage` 영구 저장
- 외부 팀 라이브러리 전체 자동 수집
- 모든 MCP 도구에 일괄적인 `pageId` 추가
- 실시간 전체 문서 동기화 인덱서
- 보안 취약점 검증 및 보안 강화

보안 검증은 1차 기능 구현과 검증이 끝난 뒤 별도 2차 단계로 수행한다.

## 4. 핵심 설계 결정

### 4.1 메타데이터 인덱스와 내부 탐색 분리

초기화 단계에서는 `figma.root.children`에서 다음 정보만 수집한다.

- 페이지 ID
- 페이지 이름
- 문서 내 순서
- 현재 페이지 여부

초기화 중에는 다른 페이지에 대해 `page.loadAsync()`를 호출하지 않고 `page.children`도 읽지 않는다.

페이지 내부 노드가 필요한 명령에서만 대상 페이지를 로드한다.

### 4.2 화면 전환과 내부 로드 분리

`PageNode.loadAsync()`는 플러그인 내부에서 페이지 내용을 사용할 수 있게 만드는 동작이다. 사용자가 보고 있는 페이지를 변경하지 않는다.

화면 전환 없이 수행할 작업:

- 전체 페이지 목록 조회
- 특정 페이지의 최상위 노드 조회
- 특정 페이지의 컴포넌트 또는 노드 검색
- 다른 페이지의 노드 수정
- 다른 페이지에 노드 생성
- 다른 페이지를 대상으로 한 부모 변경

화면 전환이 가능한 작업:

- `switch_page`
- 현재 페이지가 아닌 노드에 대한 `set_focus`
- 다른 페이지의 노드들을 실제 Figma selection으로 표시하는 작업

화면 전환이 발생하는 도구는 설명과 결과에 부작용을 명시한다.

### 4.3 세션 메모리만 사용

페이지 컨텍스트는 플러그인 실행 세션 동안만 유지한다. 영구 캐시는 페이지 삭제·복제·이름 변경 후 오래된 ID를 재사용할 위험이 있으므로 사용하지 않는다.

AI 에이전트는 `get_document_info` 결과의 페이지 ID를 현재 작업 대화에서 재사용한다. 플러그인은 동일 세션에서 페이지 인덱스와 로드 상태를 관리한다.

### 4.4 필요한 도구만 확장

노드 ID만으로 동작하는 수정 도구는 원칙적으로 변경하지 않는다. 우선 확장 대상은 페이지 문맥이 필요한 다음 영역이다.

- 페이지 인덱스와 페이지 정보
- 페이지 범위 검색
- 페이지 범위 로컬 컴포넌트 검색
- 부모 없이 생성되는 도구
- 페이지 전환과 포커스
- 현재 페이지를 암묵적으로 사용하는 선택 작업

## 5. 플러그인 내부 상태

```javascript
const documentContext = {
  revision: 0,
  initializedAt: null,
  currentPageIdAtRefresh: null,
  pagesById: new Map(),
  pageIdsByNormalizedName: new Map(),
  loadedPageIds: new Set(),
};
```

### `pagesById`

페이지 ID를 키로 메타데이터를 저장한다.

```javascript
{
  id: "4:10",
  name: "Buttons",
  index: 3
}
```

실제 `PageNode` 객체를 장기 캐시하지 않는다. 필요할 때 현재 `figma.root.children`에서 동일 ID의 페이지를 확인한다.

### `pageIdsByNormalizedName`

페이지 이름을 소문자와 앞뒤 공백 제거 형태로 정규화해 ID 배열에 연결한다.

```javascript
{
  "buttons": ["4:10"],
  "components": ["8:20", "12:30"]
}
```

중복 이름은 자동 선택하지 않고 후보 ID를 반환한다.

### `loadedPageIds`

현재 세션에서 `loadAsync()`가 완료된 페이지 ID를 기록한다. 인덱스 갱신 시 삭제된 페이지 ID는 제거한다.

### `revision`

페이지 인덱스를 갱신할 때마다 증가한다. MCP 결과에 포함해 AI 에이전트가 페이지 목록의 세대를 식별할 수 있게 한다.

## 6. 공통 헬퍼

### `refreshDocumentContext()`

- `figma.root.children`을 한 번 순회한다.
- 페이지 메타데이터 인덱스를 재구성한다.
- 이름 인덱스를 재구성한다.
- 삭제된 페이지를 `loadedPageIds`에서 제거한다.
- 현재 페이지 ID를 기록한다.
- `revision`을 증가시킨다.
- 페이지 내부 노드에는 접근하지 않는다.

### `ensureDocumentContext()`

인덱스가 없으면 초기화하고, 있으면 기존 인덱스를 재사용한다.

### `resolvePage(pageId)`

1. 컨텍스트 초기화 여부를 확인한다.
2. `pagesById`에서 대상 ID를 검사한다.
3. 현재 `figma.root.children`에서 동일 ID의 `PageNode`를 찾는다.
4. 찾지 못하면 인덱스를 한 번만 자동 갱신한다.
5. 재시도 후에도 없으면 `PAGE_NOT_FOUND` 오류를 반환한다.

### `ensurePageLoaded(pageId)`

`resolvePage(pageId)` 후 필요한 경우에만 `page.loadAsync()`를 호출한다. 이 함수는 화면을 전환하지 않는다.

### `getPageForNode(node)`

부모 체인을 따라 `PAGE` 타입 조상을 찾아 포커스와 선택 검증에 사용한다.

## 7. MCP 도구 설계

### 7.1 `get_document_info` 확장

기존 도구 이름을 초기 페이지 컨텍스트 진입점으로 사용한다.

입력:

```typescript
{
  refresh?: boolean
}
```

- 생략 또는 `false`: 기존 인덱스 재사용
- `true`: 페이지 메타데이터 인덱스 재생성

출력은 기존 필드를 가능한 한 유지하면서 전체 페이지 목록과 `contextRevision`을 추가한다.

```json
{
  "name": "Cover",
  "id": "1:2",
  "type": "PAGE",
  "children": [],
  "contextRevision": 1,
  "currentPage": {
    "id": "1:2",
    "name": "Cover",
    "index": 0,
    "childCount": 12
  },
  "pages": [
    {
      "id": "1:2",
      "name": "Cover",
      "index": 0,
      "isCurrent": true
    },
    {
      "id": "4:10",
      "name": "Buttons",
      "index": 1,
      "isCurrent": false
    }
  ]
}
```

현재 페이지의 최상위 `children` 요약은 기존 호환성을 위해 유지한다. 다른 페이지의 `children`과 `childCount`는 초기화 단계에서 읽지 않는다.

### 7.2 `get_page_info` 추가

입력:

```typescript
{
  pageId: string
}
```

대상 페이지만 로드하고 최상위 자식의 ID, 이름, 타입을 반환한다. 깊은 재귀 탐색은 하지 않으며 화면도 전환하지 않는다.

### 7.3 `switch_page` 추가

입력:

```typescript
{
  pageId: string
}
```

대상 페이지를 로드한 뒤 `figma.setCurrentPageAsync(page)`를 호출한다. 이 도구는 실제 Figma Desktop 화면이 변경된다는 점을 설명에 명시한다.

### 7.4 페이지 범위 검색

`scan_nodes_by_types`, `scan_text_nodes`, `get_local_components`에 선택적 범위를 추가한다.

```typescript
{
  pageId?: string,
  pageIds?: string[]
}
```

규칙:

1. `pageId`와 `pageIds`를 동시에 허용하지 않는다.
2. `pageId`는 한 페이지만 로드하고 검색한다.
3. `pageIds`는 지정된 페이지만 순차적으로 로드한다.
4. 둘 다 없을 때는 기존 도구 동작을 유지한다.
5. 신규 사용 흐름은 초기 인덱스에서 필요한 ID를 골라 전달하도록 문서화한다.
6. 전체 페이지 검색은 기존 무인자 동작 또는 명시적 요청에서만 수행한다.

`get_local_components()`의 기존 무인자 전체 페이지 검색은 호환성을 위해 유지한다.

### 7.5 생성 도구의 `pageId`

다음 도구에 선택적 `pageId`를 추가한다.

- `create_rectangle`
- `create_frame`
- `create_text`
- `create_section`
- `create_component_instance`

대상 결정 우선순위:

1. `parentId`가 있으면 해당 부모에 생성
2. `parentId`가 없고 `pageId`가 있으면 해당 페이지 최상위에 생성
3. 둘 다 없으면 기존처럼 현재 페이지에 생성

`parentId`와 `pageId`가 동시에 주어졌고 서로 다른 페이지를 가리키면 `PARENT_PAGE_MISMATCH` 오류를 반환한다. 지정 페이지를 로드하더라도 화면은 전환하지 않는다.

### 7.6 `set_focus` 개선

- 대상 노드가 현재 페이지에 있으면 기존처럼 선택하고 viewport를 이동한다.
- 다른 페이지에 있으면 소속 페이지를 로드하고 전환한 뒤 선택과 viewport 이동을 수행한다.
- 결과에 `pageChanged`와 대상 페이지 ID를 포함한다.

### 7.7 `set_selections` 개선

1. 모든 유효 노드의 소속 페이지를 계산한다.
2. 서로 다른 페이지가 섞이면 `CROSS_PAGE_SELECTION_NOT_SUPPORTED` 오류를 반환한다.
3. 대상 페이지가 현재 페이지와 다르면 해당 페이지로 전환한다.
4. 같은 페이지의 노드만 선택하고 viewport를 이동한다.
5. 결과에 페이지 전환 여부를 포함한다.

## 8. 오류 모델

기존 WebSocket 오류 경로를 유지하면서 메시지 앞부분에 안정적인 코드를 포함한다.

- `PAGE_NOT_FOUND`
- `PAGE_CONTEXT_STALE`
- `PAGE_LOAD_FAILED`
- `AMBIGUOUS_PAGE_NAME`
- `PARENT_PAGE_MISMATCH`
- `CROSS_PAGE_SELECTION_NOT_SUPPORTED`

예시:

```text
PAGE_NOT_FOUND: Page 4:10 does not exist in the current document.
```

전체 서버 오류 체계를 이번 단계에서 재설계하지 않는다.

## 9. 캐시와 갱신 정책

### 초기화

첫 `get_document_info` 또는 페이지 문맥이 필요한 첫 명령에서 페이지 인덱스를 만든다. 권장 흐름은 `join_channel` 직후 `get_document_info`를 한 번 호출하는 것이다.

### 재사용

동일 플러그인 세션에서는 페이지 인덱스를 재사용한다. AI 에이전트도 반환된 페이지 ID를 현재 작업 동안 재사용한다.

### 명시적 갱신

`get_document_info({ refresh: true })`로 페이지 목록을 갱신한다. 기능 중복을 피하기 위해 별도 `refresh_document_context` 도구는 추가하지 않는다.

### 제한적 자동 갱신

저장된 페이지 ID를 실제 문서에서 찾지 못했을 때만 한 번 갱신 후 재시도한다. 재시도 후에도 없으면 오류를 반환한다.

### 노드와 컴포넌트 ID

검색 결과를 영구 신뢰하지 않는다. 실제 조작 직전에 기존처럼 `getNodeByIdAsync`로 존재 여부를 다시 확인한다.

## 10. 대표 데이터 흐름

### 작업 시작

```text
AI agent
  -> join_channel
  -> get_document_info
MCP server
  -> command forwarding
Figma plugin
  -> page metadata index only
  -> no non-current page load
AI agent
  -> retain page IDs
```

### 특정 페이지 컴포넌트 검색

```text
AI agent
  -> get_local_components(pageId = Buttons page ID)
Figma plugin
  -> ensurePageLoaded(Buttons)
  -> search Buttons only
  -> return component IDs
```

### 다른 페이지에 인스턴스 생성

```text
AI agent
  -> create_component_instance(
       componentId = source component ID,
       pageId = target page ID
     )
Figma plugin
  -> resolve component
  -> load target page if needed
  -> append instance to target page
  -> keep current Figma page unchanged
```

### 결과 표시

```text
AI agent
  -> set_focus(new instance ID)
Figma plugin
  -> determine node page
  -> switch only if necessary
  -> select and focus node
```

## 11. 호환성

- 기존 무인자 `get_document_info` 호출을 유지한다.
- 기존 현재 페이지 요약 필드를 유지한다.
- 생성 도구의 `pageId`는 선택 사항이다.
- `parentId`가 있거나 `pageId`가 없는 기존 호출 동작을 유지한다.
- 기존 `get_local_components()` 무인자 전체 페이지 검색을 유지한다.
- 페이지 범위 입력을 사용하지 않는 기존 클라이언트가 깨지지 않아야 한다.
- `documentAccess: "dynamic-page"`를 유지한다.

## 12. 테스트 전략

현재 저장소에는 테스트 프레임워크가 없다. Bun 내장 테스트 러너를 사용하고, 페이지 컨텍스트 로직은 Figma 전역 객체에서 가능한 범위만큼 분리한다.

### 단위 테스트

- 페이지 메타데이터 인덱스 생성
- 페이지 이름 정규화
- 중복 페이지 이름 처리
- 갱신 시 삭제된 페이지 로드 상태 제거
- `pageId`와 `pageIds` 동시 입력 거부
- 생성 대상 우선순위
- 부모와 명시적 페이지 불일치 감지
- 교차 페이지 selection 거부
- 페이지 미발견 시 자동 갱신 1회 제한

### 플러그인 명령 테스트

- `get_document_info`가 다른 페이지의 `loadAsync()`를 호출하지 않음
- `get_page_info`가 대상 페이지만 로드함
- 동일 페이지 반복 조회가 불필요한 재로드를 피함
- 다른 페이지 생성이 `currentPage`를 바꾸지 않음
- `switch_page`가 `setCurrentPageAsync()`를 호출함
- 다른 페이지 노드 포커스가 페이지를 전환함
- 교차 페이지 선택이 명확한 오류를 반환함

### 자동 검증

- `bun install`
- `bun test`
- `bun run build`
- 생성된 MCP 서버 진입점 실행 확인

### 실제 Figma 검증

최소 세 페이지를 가진 테스트 파일을 사용한다.

1. `Cover` 화면에서 전체 페이지 인덱스 조회
2. 화면이 `Cover`에 유지되는지 확인
3. `Buttons` 페이지 정보와 컴포넌트 조회
4. 화면이 `Cover`에 유지되는지 확인
5. `Workspace`에 프레임 또는 인스턴스 생성
6. 화면이 `Cover`에 유지되는지 확인
7. 생성 노드에 `set_focus`
8. 화면이 `Workspace`로 전환되고 노드가 선택되는지 확인
9. 페이지 추가 후 `refresh: true` 갱신 확인
10. 서로 다른 페이지 노드의 `set_selections` 오류 확인

실제 Figma 검증은 자동 테스트 및 빌드 검증과 구분해 보고한다.

## 13. 구현 경계

주요 변경 대상:

- `src/cursor_mcp_plugin/code.js`
  - 페이지 컨텍스트 상태와 헬퍼
  - 페이지 조회·생성·검색·포커스 동작
- `src/talk_to_figma_mcp/server.ts`
  - 새 MCP 도구
  - 기존 도구의 선택적 페이지 범위 스키마
  - 도구 설명과 결과 형식
- `README.md`
  - 권장 페이지 인덱스 흐름
  - 화면 전환 여부 설명
- 테스트 파일
  - 페이지 컨텍스트 및 명령 테스트

플러그인 전체 TypeScript 전환이나 대규모 모듈 분해는 포함하지 않는다. 테스트 가능한 헬퍼 분리는 필요한 최소 범위에서만 수행한다.

## 14. 완료 조건

1. 한 번의 `get_document_info` 호출로 전체 페이지 ID와 이름을 얻는다.
2. 초기 호출은 현재 페이지 외 페이지 내부를 로드하지 않는다.
3. 저장된 `pageId`로 특정 페이지 정보와 컴포넌트를 조회한다.
4. 지정 페이지 조회와 생성은 실제 Figma 화면을 전환하지 않는다.
5. 다른 페이지 노드 포커스는 필요할 때만 페이지를 전환한다.
6. 기존 페이지 미지정 호출의 주요 동작을 유지한다.
7. 페이지 인덱스 갱신과 오래된 ID 오류 처리가 동작한다.
8. 자동 테스트와 빌드가 최종 SHA에서 통과한다.
9. 가능한 환경에서 실제 Figma 시나리오를 검증하고, 실행하지 못한 검증을 명확히 보고한다.

## 15. 2차 목표 경계

1차 기능이 안정화된 뒤 다음 영역을 별도 보안 검증 대상으로 다룬다.

- WebSocket 릴레이 채널 격리
- 인증 및 채널 추측 가능성
- 플러그인 UI와 릴레이 간 메시지 검증
- MCP 명령 입력 검증
- 파괴적 명령 오용
- Google Analytics 전송과 개인정보 영향
- 네트워크 허용 도메인
- 의존성 및 공급망 위험

1차 구현 중 발견한 보안 이슈는 기록하되 기능 범위를 임의로 확대해 함께 수정하지 않는다.
