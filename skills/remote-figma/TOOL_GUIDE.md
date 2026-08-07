# Lazy Figma MCP 도구 선택 가이드

이 문서는 자연어 작업을 현재 MCP 도구로 연결하기 위한 선택표다. 도구 이름과 목적을 찾는 데 사용하고, 실제 인수는 호출 직전에 전용 클라이언트의 `describe` 액션으로 확인한다.

**도구 스키마는 항상 `describe`로 확인한다.** 이 문서의 설명은 선택 가이드이며 live `inputSchema`를 대신하지 않는다.

## 기본 선택 순서

1. 세션이 준비되지 않았다면 `start` 또는 `prepare`를 사용한다.
2. 무엇을 수정할지 모르면 문서·페이지·선택·노드를 읽는다.
3. 기존 스타일·컴포넌트를 재사용할지 확인한다.
4. 생성할 구조를 부모→자식 트리로 계획한다.
5. 관련 도구를 `describe`한다.
6. 단순 쓰기는 `call`, 같은 논리 그룹의 의존 쓰기는 적당한 크기의 `sequence`로 직렬 실행한다.
7. 변경한 논리 그룹은 `get_nodes_info`로 batch verification 하고, 화면 단위면 전용 `export` 액션을 사용한다.

## 전용 클라이언트 액션과 MCP 도구 구분

- `start`, `prepare`, `status`, `tools`, `describe`, `call`, `sequence`, `request_status`, `export`, `end`는 Remote 전용 클라이언트 액션이다.
- `sequence`는 MCP 도구가 아니라 Remote 왕복을 줄이는 client 기능이다. step은 Figma에 순차 전달되고 이전 step 결과를 제한된 `$ref`로 참조한다.
- `request_status`는 이미 접수된 request의 상태만 읽으며 Figma 작업을 재실행하지 않는다.
- 아래 백틱 이름은 `call` 또는 `sequence.steps[].tool`의 MCP 도구 이름이다.
- 이미지 저장은 MCP `export_node_as_image`를 일반 호출하지 말고 전용 클라이언트 `export` 액션을 사용한다.

## 1. 세션과 relay

### `prepare_figma`

목적: relay 준비, 플러그인 감지, lease 획득, 실제 문서 roundtrip 확인.

일반 사용: 전용 클라이언트의 `start`와 `prepare` 액션이 대신 호출한다. 직접 `call`할 필요가 거의 없다.

### `get_relay_status`

목적: relay 상태를 읽기만 한다. relay를 시작하지 않는다.

일반 사용: 전용 클라이언트 `status` 액션이 세션 상태와 함께 호출한다.

### `shutdown_relay`

목적: 인증된 managed relay 전체 종료.

주의: 일반 Figma 세션 종료에는 사용하지 않는다. 다른 살아 있는 MCP presence에 영향을 줄 수 있다. 보안·lifecycle 진단에서 명시적으로 필요할 때만 사용한다.

### `join_channel`

목적: 구형·수동 복구 호환 경로.

주의: managed workflow의 일반 작업에서는 사용하지 않는다. channel을 사용자에게 묻거나 relay runtime에서 추출하지 않는다.

## 2. 문서와 페이지 이해

### `get_document_info`

사용할 때:

- 새 세션의 첫 문서 조회
- 현재 페이지와 전체 페이지 목록 확인
- 페이지 추가·삭제·이름 변경·순서 변경 뒤 refresh

반환된 page ID는 이후 `pageId` 기반 읽기·생성에 재사용한다.

### `get_page_info`

사용할 때:

- 특정 페이지의 최상위 노드를 읽을 때
- 현재 보이는 페이지를 바꾸지 않고 다른 페이지를 조사할 때

### `switch_page`

사용할 때:

- 사용자가 Figma 화면에서도 다른 페이지로 이동하기를 원할 때

사용하지 않을 때:

- 다른 페이지를 배경에서 읽거나 생성만 할 때. 이때는 `pageId`를 사용한다.

### `get_selection`

사용할 때:

- 사용자가 “선택한 요소”를 대상으로 요청했을 때
- 현재 선택 ID와 기본 정보를 확인할 때

### `read_my_design`

사용할 때:

- 선택된 디자인의 계층과 내용을 더 자세히 읽고 작업 맥락을 잡을 때
- 기존 선택 영역의 디자인 언어를 파악할 때

### `get_node_info`

사용할 때:

- 한 노드의 속성·텍스트·위치·크기·children 확인
- 생성 또는 수정 직후 구조 검증
- `parentId` 계층 검증

### `get_nodes_info`

사용할 때:

- 여러 관련 노드를 한 번에 검증
- 카드 묶음, 버튼과 라벨, 여러 텍스트의 상태 비교

## 3. 기본 노드 생성

### `create_rectangle`

사용할 때:

- 단순 도형, 배경 블록, 장식 요소
- 자식을 가질 필요 없는 사각형

컨테이너가 필요하면 `create_frame`을 사용한다.

### `create_frame`

사용할 때:

- 화면 루트
- 카드, 버튼, 검색 필드, 사이드바, 패널, 차트 영역
- Auto Layout을 적용할 컨테이너
- 자식 노드를 포함할 모든 시각 컨테이너

핵심: 응답의 node ID를 자식의 `parentId`로 사용한다. 버튼 라벨, 카드 내용, 검색 placeholder를 루트의 형제로 만들지 않는다. live schema에 `cornerRadius`가 있으면 생성 시 이미 알고 있는 동일 반경을 함께 전달해 별도 setter 왕복을 줄인다.

### `create_text`

사용할 때:

- 제목, 본문, 라벨, 버튼 문구, 수치, 도움말

핵심: 시각적으로 포함된 컨테이너의 `parentId`를 반드시 전달한다.

### `create_section`

사용할 때:

- Figma 캔버스에서 여러 프레임을 설명 가능한 영역으로 묶을 때
- 화면 그룹, 작업 단계, 비교안 영역을 만들 때

일반 UI 내부 컨테이너에는 `create_frame`을 사용한다.

### `clone_node`

사용할 때:

- 기존 스타일과 구조를 그대로 유지한 반복 요소
- 카드·행·아이템 복제 후 일부 내용만 변경

복제 후 새 node ID를 읽고 필요한 텍스트나 위치를 수정한다.

### `set_parent`

사용할 때:

- 잘못 생성된 형제 노드를 올바른 컨테이너 자식으로 이동
- 기존 노드의 계층 재구성

주의: 이동 전 부모와 자식의 페이지 및 구조를 읽고, 이동 후 `get_node_info`로 검증한다.

## 4. 위치·크기·색상·모양 수정

### `move_node`

사용할 때:

- 기존 노드의 x/y 위치 변경

부모 프레임을 움직이면 자식도 따라가므로, 그룹 전체 이동을 자식별 호출로 만들지 않는다.

### `resize_node`

사용할 때:

- 기존 노드 너비·높이 변경

리사이즈 후 텍스트 잘림 가능성을 구조와 export로 확인한다.

### `set_fill_color`

사용할 때:

- frame, rectangle, text 등 지원 노드의 채움색 변경

색상 값은 0~1 범위 RGBA인지 `describe`로 확인한다.

### `set_stroke_color`

사용할 때:

- 테두리 색상과 지원되는 경우 두께 변경

### `set_corner_radius`

사용할 때:

- 기존 frame/rectangle의 전체 또는 개별 모서리 반경 변경

새 `create_frame`/`create_rectangle`를 만들 때 live 스키마에 `cornerRadius`가 있으면 생성 요청에 함께 넣는다. `set_corner_radius`는 기존 노드 반경 변경, 개별 모서리 설정, 또는 create 스키마가 필요한 옵션을 지원하지 않을 때 사용한다.

### `set_image_fill`

사용할 때:

- 지원 이미지 URL·base64·로컬 파일 소스로 노드 채움 설정

주의: 서버 보안 정책이 로컬/private URL, 형식, 크기를 제한한다. 민감한 로컬 파일을 임의로 읽지 않는다.

### `rename_node`

사용할 때:

- 레이어 이름을 의미 있는 이름으로 정리
- 생성된 노드의 유지보수성을 높일 때

## 5. 텍스트 수정과 검색

### `set_text_content`

사용할 때:

- 한 기존 텍스트 노드의 문자열 변경

### `set_multiple_text_contents`

사용할 때:

- 여러 텍스트를 한 논리 작업에서 변경
- 복제한 카드나 목록의 텍스트 치환

호출 전 배열 스키마를 `describe`하고 대상 node ID를 재확인한다.

### `scan_text_nodes`

사용할 때:

- 특정 frame 또는 페이지의 텍스트 노드 찾기
- 번역·카피 교체 범위 파악
- 큰 문서에서 chunk 기반 텍스트 목록 조회

### `scan_nodes_by_types`

사용할 때:

- 특정 node type들을 페이지나 subtree에서 찾기
- 프레임, 텍스트, 컴포넌트 등 구조 조사

## 6. 삭제

### `delete_node`

사용할 때:

- 단일 노드를 확인 후 삭제

컨테이너 삭제는 자식까지 제거할 수 있으므로 먼저 구조를 읽는다.

### `delete_multiple_nodes`

사용할 때:

- 중복 노드나 확정된 여러 대상 일괄 삭제

같은 ID 중복, 부모와 자식 동시 지정, 범위 밖 노드를 피한다.

## 7. Auto Layout

### `set_layout_mode`

사용할 때:

- frame을 HORIZONTAL 또는 VERTICAL Auto Layout으로 설정
- 기존 layout mode 변경

### `set_padding`

사용할 때:

- Auto Layout 컨테이너의 top/right/bottom/left padding 설정

### `set_axis_align`

사용할 때:

- 주축·교차축 정렬 설정
- 시작, 중앙, 끝, space-between 등 live enum에 맞춘 정렬

### `set_layout_sizing`

사용할 때:

- fixed, hug, fill 등 가로·세로 sizing 동작 설정

지원 enum은 반드시 `describe`로 확인한다.

### `set_item_spacing`

사용할 때:

- Auto Layout 자식 사이 간격 변경

Auto Layout을 쓰는 경우 좌표를 수동으로 겹쳐 맞추기보다 layout 속성을 우선한다.

## 8. 스타일과 컴포넌트

### `get_styles`

사용할 때:

- 현재 파일의 로컬 스타일 확인
- 기존 색상·텍스트·효과 스타일 재사용 판단

### `get_local_components`

사용할 때:

- 로컬 컴포넌트 목록 조회
- 특정 `pageId` 또는 여러 `pageIds` 범위 검색

### `create_component_instance`

사용할 때:

- 기존 로컬 컴포넌트의 instance 생성
- 이미 정의된 디자인 시스템 요소 재사용

임의로 유사 요소를 다시 그리기 전에 컴포넌트 존재를 확인한다.

### `get_instance_overrides`

사용할 때:

- instance에 적용된 override 확인
- 수정 전 원본과 변경 상태 비교

### `set_instance_overrides`

사용할 때:

- instance의 텍스트·속성 override 적용

스키마와 대상 property ID를 반드시 실제 조회 결과에서 가져온다.

## 9. 어노테이션

### `get_annotations`

사용할 때:

- 노드 또는 문서의 기존 annotation과 category 확인

### `set_annotation`

사용할 때:

- 한 노드에 개발·설계 설명 추가 또는 기존 annotation 수정

### `set_multiple_annotations`

사용할 때:

- 여러 노드에 관련 annotation 일괄 적용

내용에 비밀값이나 relay 식별자를 넣지 않는다.

## 10. 프로토타입 연결

### `get_reactions`

사용할 때:

- 노드의 prototype reactions와 navigation 관계 조회

### `set_default_connector`

사용할 때:

- 연결선 기본 스타일 설정이 필요한 다이어그램·프로토타입 작업

### `create_connections`

사용할 때:

- 노드 사이 prototype 또는 connector 연결 생성

대상 node ID와 연결 방식 enum을 `describe`로 확인한다.

## 11. 화면 표시와 선택

### `set_focus`

사용할 때:

- 한 결과 노드로 Figma viewport 이동
- 큰 캔버스에서 생성 결과를 사용자에게 보여주기

다른 페이지 노드면 현재 보이는 페이지가 전환될 수 있다.

### `set_selections`

사용할 때:

- 하나 이상의 결과 노드를 선택하고 사용자에게 표시
- 최종 결과 프레임 선택

서로 다른 페이지의 노드를 한 번에 선택하지 않는다.

## 12. 이미지 export

### `export_node_as_image`

기능: Figma node를 PNG/JPG/SVG/PDF로 export.

Remote 작업 규칙: 일반 `call`에서는 사용하지 않는다. 전용 클라이언트의 `export` 액션을 사용하면 이미지 base64를 stdout에 노출하지 않고 `.remote-temp/figma/` 파일로 저장한다.

```json
{"id":"export-1","action":"export","nodeId":"NODE_ID","format":"PNG","scale":0.5,"outputPath":".remote-temp/figma/result.png"}
```

export 성공은 렌더 파일 생성 증거다. 로컬 파일 내용을 이미지 capable 도구로 실제로 열지 않았다면 시각 검토 증거는 아니다.

## 자연어 요청별 빠른 선택표

“현재 파일 구조를 보여줘”
: `get_document_info` → 필요 페이지 `get_page_info`

“선택한 디자인을 수정해줘”
: `get_selection` 또는 `read_my_design` → `get_node_info` → 수정 도구 → 재조회

“새 화면을 만들어줘”
: `get_document_info` → `get_styles`/`get_local_components` → `create_frame` 루트 → 의미 단위 `sequence`로 부모별 자식 생성 → 필요 layout 도구 → `get_nodes_info` batch verification → 전용 `export` → `set_selections`

“카드를 추가해줘”
: 기존 카드 또는 컨테이너 조회 → `clone_node` 또는 `create_frame` → 반환 ID를 `parentId`로 `create_text` → 재조회

“버튼 문구를 바꿔줘”
: 대상 조회 → `set_text_content` → 재조회

“여러 문구를 번역해줘”
: `scan_text_nodes` → 대상 확인 → `set_multiple_text_contents` → `get_nodes_info`

“레이아웃을 자동 정렬해줘”
: 대상 frame 조회 → `set_layout_mode` → `set_padding` → `set_axis_align` → `set_layout_sizing` → `set_item_spacing` → 재조회

“컴포넌트를 사용해줘”
: `get_local_components` → `create_component_instance` → 필요 시 override 조회·설정 → 재조회

“결과 화면으로 이동해줘”
: `set_focus` 또는 `set_selections`

“중복 요소를 삭제해줘”
: `get_nodes_info`로 중복 확정 → `delete_node` 또는 `delete_multiple_nodes` → 부모 재조회

## 사용 금지 또는 제한

- `join_channel`: 일반 작업에서는 사용하지 않는다.
- `shutdown_relay`: 일반 세션 종료에서는 사용하지 않는다.
- `switch_page`: 배경 페이지 작업에는 사용하지 않는다.
- `export_node_as_image`: Remote에서는 일반 `call`로 사용하지 않는다.
- 이름이 비슷한 도구를 추측 호출하지 않는다.
- 문서에 없는 도구가 필요해 보여도 소스 검색으로 찾지 않는다. 먼저 `tools`, 그다음 `describe`를 사용한다.
