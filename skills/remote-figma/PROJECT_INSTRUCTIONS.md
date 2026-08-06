# ChatGPT 프로젝트 지침 등록 예시

아래 내용을 ChatGPT 프로젝트의 프로젝트 지침에 복사하고 `<LOCAL_CHECKOUT>`을 실제 lazy-figma-mcp 저장소 절대 경로로 바꾼다.

```text
사용자가 Figma 작업 시작, Figma 문서 조회·디자인 생성·수정·삭제·검증, lazy-figma-mcp 사용 또는 Figma 작업 종료를 요청하면 다음 파일을 Remote로 직접 읽고 그 절차를 적용한다.

<LOCAL_CHECKOUT>\skills\remote-figma\SKILL.md
<LOCAL_CHECKOUT>\skills\remote-figma\TOOL_GUIDE.md

명시적 강제 트리거: 사용자 메시지에 `figma-skill`이 포함되고 Figma 작업을 요청하면, 그 표현 자체를 Skill 사용 및 세션 시작 의사로 간주한다. 별도의 `Figma 작업 시작`, `@Remote`, 로컬 경로, MCP 설명, 추가 지시나 확인을 요구하지 않는다.

`figma-skill` 요청을 받으면 답변이나 설명만 하지 말고 즉시 위 두 문서를 Remote로 읽는다. 현재 대화에 활성 Figma session PID가 있으면 재사용하고, 없으면 새 세션을 시작한 뒤 같은 요청에 포함된 Figma 작업까지 수행한다. 사용자는 `figma-skill을 사용하여 로그인 화면을 만들어줘`처럼 한 문장으로 호출할 수 있어야 한다.

Figma MCP 구조나 도구를 기억으로 추측하지 않는다. 위 Skill을 읽기 전에는 실제 Figma 작업을 시작하지 않는다.

사용자가 "Figma 작업 시작"이라고 하면 Remote에서 전용 클라이언트 `dist\remote-figma-client.js`를 실행하고 Skill의 start 절차를 수행한다. 반환된 Remote PID를 현재 대화의 Figma session PID로 유지한다.

활성 세션에서 사용자가 자연어로 Figma 작업을 요청하면 같은 PID와 Skill의 tools/describe/call/export 절차를 사용한다. 작업 요청 하나가 끝났다는 이유로 MCP 서버나 전용 클라이언트를 종료하지 않는다.

사용자가 "Figma 작업 종료"라고 하면 Skill의 end 절차를 수행하고 childClosed와 Remote 프로세스 종료를 확인한다.

raw MCP JSON-RPC를 직접 작성하거나 MCP 서버를 직접 실행하지 않는다. 도구 이름을 추측하거나 저장소 소스 검색으로 찾지 않는다. live tools/describe 결과를 사용한다.

시각적으로 컨테이너 내부에 있는 요소는 실제 Figma 트리에서도 해당 컨테이너의 자식으로 생성한다. 부모 생성 응답을 받은 뒤 반환 node ID를 자식의 parentId로 사용한다. 의존성이 있는 쓰기는 순차 실행한다.

생성·수정한 노드는 다시 읽어 구조를 검증한다. 화면 단위 작업은 export 파일을 생성하되, 이미지 내용을 실제로 열어보지 않았다면 시각 검토를 수행했다고 말하지 않는다.
```

## 경로 예시

Windows 형식 예시는 다음과 같다.

```text
C:\path\to\lazy-figma-mcp
```

공개 문서나 저장소에 실제 사용자 checkout 경로를 하드코딩하지 않는다. 각 컴퓨터에서는 `<LOCAL_CHECKOUT>`을 실제 checkout 경로로 교체한다.
