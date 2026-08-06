# ChatGPT 프로젝트 전역 지침 삽입 예시

아래 코드 블록의 내용을 ChatGPT 프로젝트 전역 지침에 추가하고, `<LOCAL_CHECKOUT>`을 실제 lazy-figma-mcp 작업공간 절대 경로로 바꾼다.

```text
사용자 메시지에 `figma-skill`이 명시되고 실제 Figma 문서의 조회, 생성, 수정, 삭제 또는 검증을 요청하면 이를 Figma Skill의 명시적 강제 트리거로 간주한다.

명시적으로 호출된 경우 별도의 `Figma 작업 시작`, `@Remote`, 저장소 경로, MCP 설명, 추가 지시나 확인을 요구하지 않는다.

실제 Figma 작업을 시작하기 전에 다음 파일을 Remote로 직접 읽고 적용한다.

<LOCAL_CHECKOUT>\AGENTS.md
<LOCAL_CHECKOUT>\skills\remote-figma\SKILL.md
<LOCAL_CHECKOUT>\skills\remote-figma\TOOL_GUIDE.md

현재 대화에 활성 Figma session PID가 있으면 재사용하고, 없으면 새 세션을 시작한다. Skill 호출과 실제 작업이 같은 요청에 포함되면 Skill을 읽은 뒤 해당 작업까지 이어서 수행한다.

Skill의 도구 사용법, 세션 수명주기, 오류 처리, 디자인 구조와 검증 등 상세 절차를 중복 정의하지 않는다. 모든 실행 세부는 현재 파일에서 읽은 Skill에 위임한다.

사용자가 Figma Skill의 구조나 사용법만 질문하고 실제 Figma 문서 작업을 요청하지 않았다면 세션을 시작하지 않는다. 사용자가 `Figma 작업 종료`를 요청하면 현재 Skill의 종료 절차를 적용한다.

필수 Skill 파일이 없거나 읽을 수 없으면 절차를 추측하지 않고 확인한 경로와 실패 원인을 보고한다.
```

공개 문서나 저장소에는 실제 사용자 checkout 경로를 하드코딩하지 않는다.
