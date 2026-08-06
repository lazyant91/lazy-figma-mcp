---
name: remote-figma
description: Remote에서 전용 클라이언트를 통해 Lazy Figma MCP 세션을 시작·유지·종료하고, 현재 열린 Figma 문서를 안전하게 조회·수정·검증한다.
---

# Remote Figma 작업 Skill

## 목적

이 Skill은 Figma MCP 구조를 모르는 에이전트도 사용자가 자연어로 요청한 디자인 작업을 수행할 수 있게 하는 완전한 실행 절차다.

에이전트는 다음 통신 구조를 직접 구현하거나 추측하지 않는다.

```text
웹 GPT 세션
  → Remote가 소유한 dist\remote-figma-client.js
  → 전용 클라이언트가 소유한 MCP 서버
  → managed relay
  → Figma Desktop 개발 플러그인
  → 현재 열린 Figma 문서
```

전용 클라이언트가 MCP 초기화, `tools/list`, 요청 ID, 응답 파싱, 쓰기 직렬화, 이미지 base64 제거, 서버 종료를 담당한다. 에이전트는 이 문서에 정의된 `start`, `tools`, `describe`, `call`, `export`, `end` 액션만 사용한다.

## 발동 조건

### 명시적 강제 트리거

사용자가 메시지에 `figma-skill`을 명시하고 현재 Figma 문서의 조회·생성·수정·삭제·검증을 요청하면 반드시 이 Skill을 적용한다. `figma-skill을 사용하여 로그인 화면을 만들어줘`처럼 작업과 함께 호출한 경우, 그 요청 자체를 세션 시작 의사로 간주한다.

별도의 `Figma 작업 시작`, `@Remote`, 저장소 경로 또는 MCP 사용법 설명을 요구하지 않는다. 먼저 이 문서와 `TOOL_GUIDE.md`를 읽고, 현재 대화에 활성 Figma session PID가 있으면 재사용한다. 활성 PID가 없으면 전용 클라이언트를 시작하고 준비를 완료한 뒤 요청된 Figma 작업까지 이어서 수행한다. Skill 사용법만 설명하고 실제 작업을 생략하지 않는다.

다음 상황에서도 이 Skill을 적용한다.

- 사용자가 `Figma 작업 시작`이라고 말한다.
- 활성 Figma 세션에서 디자인 조회·생성·수정·삭제·검증을 요청한다.
- 사용자가 `Figma 작업 종료`라고 말한다.
- 사용자가 `lazy-figma-mcp를 사용해` 또는 같은 의미로 현재 Figma 문서 작업을 요청한다.

사용자가 조사나 설명만 요청하고 실제 Figma 문서 작업을 요구하지 않았다면 세션을 시작하지 않는다. 단, `figma-skill`과 실제 Figma 작업이 같은 요청에 있으면 명시적 강제 트리거가 우선한다.

## 절대 규칙

1. `dist\remote-figma-client.js`만 Remote로 실행한다. MCP 서버를 직접 실행하거나 raw MCP JSON-RPC를 작성하지 않는다.
2. 도구 이름을 추측하지 않는다. 세션 시작 때 확보된 live catalog를 `tools`와 `describe`로 조회한다.
3. 소스 코드 검색으로 도구를 찾지 않는다. `server.ts`, 빌드 파일, `node_modules` 검색은 도구 발견 절차가 아니다.
4. 모든 쓰기 호출은 한 번에 하나씩 보내고 응답을 받은 뒤 다음 호출을 보낸다. 전용 클라이언트도 내부적으로 직렬화하지만 에이전트 역시 의존 순서를 지킨다.
5. 시각적으로 포함된 노드는 실제 Figma 트리에서도 포함되도록 부모를 먼저 생성하고 반환된 ID를 자식의 `parentId`로 사용한다.
6. 기존 노드를 바꾸기 전에 읽는다. 변경한 노드는 다시 읽는다.
7. 화면 단위 생성이나 큰 시각 변경은 구조 검증과 이미지 export를 모두 수행한다.
8. 사용자가 `Figma 작업 종료`라고 하기 전까지 같은 Remote PID를 유지한다. 작업 요청 하나가 끝났다는 이유로 `end`를 보내지 않는다.
9. 실행하지 않은 검증을 실행했다고 말하지 않는다. export 파일을 만들었지만 이미지를 볼 수 없었다면 시각 검토를 수행했다고 말하지 않는다.
10. relay channel, lease ID, control token을 조회·출력·요청하지 않는다.

## 관련 문서

작업에 맞는 도구를 고를 때 반드시 이 Skill과 같은 디렉터리의 `TOOL_GUIDE.md`를 읽는다. 입력 필드는 그 문서의 예시보다 live `inputSchema`가 우선한다.

## Remote 클라이언트 프로토콜

전용 클라이언트는 한 줄에 JSON 객체 하나를 받는다. 모든 명령에는 서로 다른 `id`와 `action`이 필요하다. `Remote.interact_with_process`의 `input` 끝에는 반드시 줄바꿈 `\n`을 붙인다.

지원 액션:

- `help`: 프로토콜과 예시 확인
- `start`: MCP 서버 시작, 초기화, 도구 목록 캐시, `prepare_figma` 실행
- `prepare`: 같은 세션에서 Figma 준비만 다시 시도
- `status`: 세션과 relay 상태 조회
- `tools`: 도구 이름·설명·필수 필드 목록 조회
- `describe`: 지정한 도구의 정확한 `inputSchema` 조회
- `call`: 일반 MCP 도구 호출
- `export`: `export_node_as_image` 결과를 작업공간 파일로 저장
- `end`: MCP transport와 서버를 정상 종료하고 클라이언트도 종료

클라이언트 응답 형식:

```json
{"id":"요청 ID","ok":true,"action":"액션","result":{}}
```

실패 응답 형식:

```json
{"id":"요청 ID","ok":false,"action":"액션","error":{"code":"오류 코드","message":"설명","details":{}}}
```

## 1. Figma 작업 시작

### 1.1 전제 확인

사용자가 Figma Desktop에서 목표 파일을 열고 Lazy Figma MCP 개발 플러그인을 실행하는 것은 사용자 책임이다. 플러그인은 relay가 아직 없어도 자동 재연결한다. 따라서 처음부터 Connect 버튼을 누르라고 요청하지 않는다.

현재 대화에서 저장소 경로가 명시됐다면 그 경로를 `<REPOSITORY_ROOT>`로 사용한다. 그렇지 않으면 이 Skill 파일이 속한 저장소 루트를 사용한다.

### 1.2 전용 클라이언트 실행

`Remote.start_process`를 사용해 다음 대화형 프로세스를 실행한다.

```text
Remote.start_process
command: Set-Location '<REPOSITORY_ROOT>'; bun run dist\remote-figma-client.js
shell: powershell
timeout_ms: 1000
```

반환된 프로세스 PID를 현재 대화의 **Figma session PID**로 기록한다. 이후 모든 Figma 요청은 같은 PID에 보낸다.

초기 출력에서 다음 ready 응답을 확인한다.

```json
{"id":null,"ok":true,"action":"ready","result":{"protocolVersion":1,"state":"idle"}}
```

초기 출력에 ready가 아직 없다면 `Remote.read_process_output`으로 같은 PID의 출력을 읽는다. 새 프로세스를 중복 실행하지 않는다.

### 1.3 세션 시작 명령

`Remote.interact_with_process`로 다음 한 줄을 보낸다.

```json
{"id":"session-start-1","action":"start"}
```

도구 호출 인수 예시:

```text
Remote.interact_with_process
pid: <Figma session PID>
input: {"id":"session-start-1","action":"start"}\n
timeout_ms: 30000
wait_for_prompt: false
```

`start`가 성공하면 다음을 확인한다.

- `state`가 `active`
- `serverPid`가 숫자
- `toolCount`가 1 이상
- `prepare.data.status` 또는 prepare 결과 상태

### 1.4 prepare 상태 처리

`ready`
: 현재 문서를 실제로 읽고 쓸 수 있다. 바로 문서 조회 단계로 간다.

`plugin_not_connected`
: 플러그인이 열려 있다면 자동 재연결 중일 수 있다. 같은 PID에 `prepare`를 다시 보낸다. Connect 버튼을 누르라고 먼저 요청하지 않는다. 반복 준비 후에도 동일하면 사용자가 목표 파일에서 개발 플러그인을 실행했는지만 확인한다.

```json
{"id":"prepare-2","action":"prepare"}
```

`plugin_busy`
: 다른 MCP 세션이 현재 플러그인 lease를 소유한다. 기존 세션을 강제 종료하지 않는다. 사용자가 다른 대화의 Figma 작업을 종료하도록 안내한다.

`plugin_conflict`
: Figma 플러그인이 둘 이상 열려 있다. 사용자가 목표 파일의 플러그인 하나만 남기도록 안내한다. 정리 후 같은 PID에 `prepare`를 보낸다.

`relay_port_conflict`
: relay 포트에 알 수 없는 서비스가 있다. 해당 프로세스를 임의 종료하지 않는다. 충돌 사실을 보고하고 사용자가 확인하도록 한다.

`legacy_relay_detected`
: 수동 또는 구형 relay가 실행 중이다. `bun socket`을 새로 실행하지 않는다. 사용자가 기존 구형 relay를 종료한 뒤 `prepare`를 재시도하게 한다.

`relay_unhealthy`
: managed relay 상태가 불완전하다. `status`로 상태를 조회하고 오류를 보고한다. 알 수 없는 프로세스를 강제로 종료하지 않는다.

`protocol_mismatch`
: 빌드된 서버와 플러그인 프로토콜이 맞지 않는다. 현재 저장소를 빌드하고 Figma 개발 플러그인을 다시 로드해야 한다고 보고한다.

`roundtrip_failed`
: relay와 플러그인은 보였지만 실제 문서 명령 응답이 실패했다. `status`를 조회하고 `prepare`를 한 번 다시 시도한다. 계속 실패하면 문서 접근 실패로 보고한다.

준비 오류가 발생해도 같은 클라이언트 프로세스는 유지한다. 해결 후 `prepare`를 재호출한다.

## 2. 도구 발견

### 2.1 전체 목록 확인

세션 시작 후 또는 필요한 기능이 불명확하면 다음을 보낸다.

```json
{"id":"tools-1","action":"tools"}
```

응답에는 도구 이름, 설명, 필수 필드가 있다. 이름이 비슷해 보여도 추측으로 호출하지 않는다.

### 2.2 정확한 스키마 확인

사용할 도구를 정했으면 호출 전에 `describe`로 정확한 `inputSchema`를 확인한다. 한 번에 관련 도구 여러 개를 요청할 수 있다.

```json
{"id":"describe-1","action":"describe","tools":["get_document_info","create_frame","create_text","get_node_info"]}
```

다음 경우에는 반드시 다시 `describe`한다.

- 처음 사용하는 도구
- 선택 필드나 enum 값이 기억나지 않는 경우
- `unknown_tool` 오류가 난 경우
- `invalid_arguments` 오류가 난 경우
- 빌드가 바뀐 뒤 새 세션을 시작한 경우

`inputSchema.required`에 있는 필드를 모두 제공한다. 색상은 도구 스키마가 요구하는 0~1 RGBA 객체를 사용하고, 문자열 hex를 임의로 보내지 않는다.

## 3. 현재 문서 이해

새 세션의 첫 디자인 작업은 다음 순서로 시작한다.

1. `get_document_info`로 현재 파일의 페이지와 현재 페이지를 확인한다.
2. 사용자가 선택한 요소를 대상으로 한다면 `get_selection` 또는 `read_my_design`을 호출한다.
3. 특정 기존 노드를 수정한다면 `get_node_info` 또는 `get_nodes_info`로 현재 속성과 계층을 읽는다.
4. 기존 스타일이나 컴포넌트를 재사용해야 한다면 `get_styles`, `get_local_components`를 확인한다.
5. 다른 페이지를 배경에서 읽거나 생성할 때는 `pageId`를 사용하고, 화면 전환이 의도된 경우에만 `switch_page`를 사용한다.

일반 호출 형식:

```json
{"id":"call-doc-1","action":"call","tool":"get_document_info","arguments":{}}
```

`call` 결과에서:

- `isError`가 `true`면 성공으로 간주하지 않는다.
- `data`가 있으면 구조화된 결과로 사용한다.
- `text`는 서버 설명과 생성 결과를 확인한다.
- 생성 결과의 `nodeIds`를 다음 부모·검증 호출에 재사용한다.

## 4. 디자인 계획과 도구 선택

자연어 요청을 바로 수십 개 호출로 바꾸지 않는다.

1. 화면의 의미 구조를 작은 트리로 계획한다.
2. 각 컨테이너와 자식 관계를 정한다.
3. `TOOL_GUIDE.md`에서 작업 목적에 맞는 도구 후보를 고른다.
4. `describe`로 실제 스키마를 확인한다.
5. 부모부터 자식 순으로 호출한다.

예시 계획:

```text
Dashboard
├─ Sidebar
│  ├─ Brand
│  └─ Navigation
├─ Summary Cards
│  ├─ Tasks Card
│  │  ├─ Label
│  │  ├─ Value
│  │  └─ Note
│  └─ Focus Card
└─ Focus Banner
   ├─ Title
   └─ Start Button
      └─ Button Label
```

## 5. 쓰기 호출 규칙

### 5.1 순차 실행

쓰기 호출은 한 번에 하나씩 보낸다. 각 `Remote.interact_with_process` 응답을 확인한 뒤 다음 호출을 보낸다. 여러 JSON 줄을 한 번에 보내거나 응답 전에 의존 호출을 보내지 않는다.

올바른 순서:

```text
create_frame(Card) 응답 → Card ID 확보
create_text(parentId=Card ID, Label) 응답
create_text(parentId=Card ID, Value) 응답
get_node_info(Card ID) 검증
```

잘못된 순서:

```text
create_text와 배경 frame을 동시에 전송
부모 ID를 받기 전에 자식 생성
레이어가 잘못됐다고 같은 텍스트를 다시 생성
```

### 5.2 실제 계층 생성

부모를 먼저 생성하고 응답의 `nodeIds`에서 ID를 확보한다. 시각적으로 컨테이너 안에 있는 모든 자식에 그 ID를 `parentId`로 전달한다.

```json
{"id":"create-card","action":"call","tool":"create_frame","arguments":{"x":0,"y":0,"width":280,"height":140,"name":"Tasks Card","parentId":"ROOT_FRAME_ID"}}
```

```json
{"id":"create-card-label","action":"call","tool":"create_text","arguments":{"x":20,"y":18,"text":"Tasks","name":"Tasks Label","parentId":"CARD_ID"}}
```

- 버튼 라벨은 버튼 frame의 자식이다.
- 카드 내용은 카드 frame의 자식이다.
- 검색 placeholder는 검색 field의 자식이다.
- 아바타 글자는 아바타 frame의 자식이다.
- 차트 막대와 라벨은 차트 컨테이너의 자식이다.
- 사이드바 항목은 사이드바 또는 navigation 컨테이너의 자식이다.

좌표만 겹쳐 놓아 내부 요소처럼 보이게 만들지 않는다. 같은 위치에 보정용 중복 노드를 만들지 않는다. 잘못된 노드는 수정하거나 삭제한다.

### 5.3 기존 디자인 수정

- 먼저 대상 노드를 읽는다.
- 사용자 요청 범위만 수정한다.
- 부모 이동으로 해결되는 경우 자식을 개별 이동하지 않는다.
- 여러 텍스트 변경은 스키마를 확인한 뒤 `set_multiple_text_contents`를 우선 검토한다.
- 삭제는 대상 ID를 재확인하고 필요한 최소 노드만 수행한다.

## 6. 구조 검증

생성 또는 수정 직후 주요 대상마다 `get_node_info` 또는 `get_nodes_info`를 호출한다.

```json
{"id":"verify-card","action":"call","tool":"get_node_info","arguments":{"nodeId":"CARD_ID"}}
```

확인 항목:

- 올바른 페이지에 있는가
- 이름과 타입이 의도와 맞는가
- 위치와 크기가 합리적인가
- 텍스트 내용과 스타일이 맞는가
- 부모·자식 관계가 계획과 맞는가
- 자식을 의도한 주요 컨테이너의 `children`이 비어 있지 않은가
- 같은 역할의 중복 노드가 없는가

구조가 잘못됐으면 완료 보고 전에 `set_parent`, 삭제, 재생성 등 적합한 도구로 고친 뒤 다시 읽는다.

## 7. 이미지 export 검증

화면 전체 생성, 복잡한 레이아웃 변경, 레이어 순서가 중요한 변경에는 클라이언트의 `export` 액션을 사용한다. 일반 `call`로 `export_node_as_image`를 호출하지 않는다. base64가 stdout에 출력되지 않도록 전용 액션이 파일로 저장한다.

```json
{"id":"export-screen","action":"export","nodeId":"ROOT_FRAME_ID","format":"PNG","scale":0.5,"outputPath":".remote-temp/figma/final-screen.png"}
```

응답에서 다음을 확인한다.

- `relativePath`
- `mimeType`
- `byteLength`가 0보다 큰지
- `visualInspectionPerformed`

현재 사용 가능한 Remote 도구가 로컬 이미지 내용을 직접 보여주지 못하고 `visualInspectionPerformed`가 `false`라면 다음만 주장한다.

- 이미지 export 파일 생성 성공
- 파일 경로와 바이트 크기 확인
- 구조 검증 성공 여부

이미지 내용을 실제로 열어보지 않았다면 시각 검토를 수행했다고 말하지 않는다. 겹침·잘림·색 대비를 직접 확인했다고 표현하지 않는다. 이미지 capable 도구로 실제 파일을 열어 확인한 경우에만 시각 검증을 수행했다고 보고한다.

작은 텍스트 한 건 수정처럼 화면 렌더링 영향이 제한적이면 구조 재조회만으로 충분할 수 있다. 이때 이미지 export를 생략했다고 명시한다.

## 8. 결과 표시

완료한 화면이나 주요 노드를 사용자가 바로 볼 수 있게 할 필요가 있으면 `set_selections` 또는 `set_focus`를 사용한다. 해당 도구의 스키마를 먼저 `describe`한다.

```json
{"id":"select-result","action":"call","tool":"set_selections","arguments":{"nodeIds":["ROOT_FRAME_ID"]}}
```

다른 페이지 노드를 선택하거나 focus하면 Figma의 현재 페이지가 바뀔 수 있음을 고려한다.

## 9. 사용자에게 작업 결과 보고

각 자연어 작업 요청이 끝나면 다음을 짧게 보고한다.

- 읽은 페이지 또는 대상
- 생성·수정·삭제한 주요 노드
- 주요 루트 node ID
- 구조 재조회 결과
- export 수행 여부와 파일 경로
- 실제 시각 검토 수행 여부
- 알려진 제한사항
- Figma session PID가 계속 활성 상태인지

사용자가 세션 종료를 요청하지 않았다면 `같은 PID로 Figma 세션을 유지 중`이라고 구분한다.

## 10. Figma 작업 종료

사용자가 `Figma 작업 종료`라고 명시하면 진행 중인 호출을 마친 후 같은 PID에 다음 명령을 보낸다.

```json
{"id":"session-end-1","action":"end"}
```

응답에서 다음을 확인한다.

```json
{"state":"ended","childClosed":true}
```

그 후 `Remote.read_process_output` 또는 Remote 프로세스 상태로 전용 클라이언트도 종료됐는지 확인한다.

정상 종료가 확인되지 않을 때만 다음 순서를 사용한다.

1. `Remote.interact_with_process`로 같은 PID에 Ctrl+C를 전송한다.
2. 프로세스 상태를 다시 확인한다.
3. 여전히 살아 있을 때만 `Remote.force_terminate`를 사용한다.

`shutdown_relay`는 일반 세션 종료에 사용하지 않는다. 전용 클라이언트 종료가 MCP stdio EOF를 만들고 서버가 lease와 presence를 정리한다.

작업 요청 하나가 끝났다는 이유로 `end`를 보내지 않는다. 사용자가 시작과 종료를 선언한 하나의 작업 구간 동안 같은 PID, 같은 MCP 세션, 같은 lease를 유지한다.

## 오류 처리 표

`session_not_started`
: 활성 PID가 없거나 `start`가 호출되지 않았다. 기존 Remote 세션을 먼저 확인하고, 없으면 사용자의 시작 의사에 따라 새 클라이언트를 실행한다.

`session_ended`
: 종료된 프로세스는 재사용할 수 없다. 새 `Figma 작업 시작`에서 새 프로세스를 실행한다.

`unknown_tool`
: 도구 이름을 추측했거나 catalog가 달라졌다. `tools`로 목록을 확인하고 `describe`로 정확한 이름과 스키마를 조회한다.

`invalid_arguments`
: `details.missing`과 `inputSchema.required`를 확인하고 인수를 고친다. 소스 검색으로 해결하지 않는다.

`use_export_action`
: 이미지 도구를 일반 `call`로 호출했다. `export` 액션으로 바꾼다.

`path_outside_workspace`
: export 경로가 저장소 밖이다. `.remote-temp/figma/` 아래 경로를 사용한다.

`export_failed`
: 이미지 데이터가 반환되지 않았다. 대상 node ID와 format을 다시 확인하고 구조 조회 결과와 함께 실패를 보고한다.

Remote 프로세스가 예기치 않게 사라짐
: 현재 Figma 세션이 종료된 것으로 간주한다. 사용자의 기존 작업을 덮어쓰지 말고 새 세션 시작 여부를 명확히 한다.

## 완료 기준

다음이 모두 충족되어야 디자인 작업을 완료로 보고한다.

- live catalog와 `inputSchema`에 맞는 도구를 사용했다.
- 기존 요소 수정 전 읽기를 수행했다.
- 의존 쓰기를 순차 실행했다.
- 시각적 컨테이너와 실제 `parentId` 계층이 일치한다.
- 생성·수정 노드를 다시 읽었다.
- 큰 시각 작업은 export 파일을 생성했거나 생략 이유를 밝혔다.
- 실제로 수행한 검증과 수행하지 못한 검증을 구분했다.
- 사용자가 종료를 요청하지 않았다면 같은 PID를 유지했다.
- 사용자가 종료를 요청했다면 `childClosed: true`와 프로세스 종료를 확인했다.
