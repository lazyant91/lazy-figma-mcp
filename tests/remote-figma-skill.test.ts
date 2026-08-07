import { describe, expect, test } from "bun:test";

const root = new URL("../", import.meta.url);

async function read(path: string): Promise<string> {
  return await Bun.file(new URL(path, root)).text();
}

describe("Remote Figma agent Skill", () => {
  test("is a complete runbook for an agent with no MCP background", async () => {
    const skill = await read("skills/remote-figma/SKILL.md");

    expect(skill).toContain("dist\\remote-figma-client.js");
    expect(skill).toContain("Remote.start_process");
    expect(skill).toContain("Remote.interact_with_process");
    expect(skill).toContain('"action":"start"');
    expect(skill).toContain('"action":"tools"');
    expect(skill).toContain('"action":"describe"');
    expect(skill).toContain('"action":"call"');
    expect(skill).toContain('"action":"export"');
    expect(skill).toContain('"action":"end"');
    expect(skill).toContain("PID");
    expect(skill).toContain("childClosed");
    expect(skill).toContain("TOOL_GUIDE.md");
  });

  test("uses the real promptless Remote process model and safe retry semantics", async () => {
    const skill = await read("skills/remote-figma/SKILL.md");
    const guide = await read("skills/remote-figma/TOOL_GUIDE.md");

    expect(skill).toContain("wait_for_prompt: true");
    expect(skill).toContain("`wait_for_prompt: false` 후속 호출은 응답 관측이 일관되지 않았다");
    expect(skill).toContain("timeout_ms: 200");
    expect(skill).toContain("stdin 전달");
    expect(skill).toContain("Remote timeout");
    expect(skill).toContain("completion_unknown");
    expect(skill).toContain('"action":"sequence"');
    expect(skill).toContain('"action":"request_status"');
    expect(skill).toContain("동일 쓰기를 다시 보내지 않는다");
    expect(skill).toContain("정확히 같은 request ID");
    expect(skill).toContain("batch verification");
    expect(skill).toContain("mcpElapsedMs");
    expect(skill).toContain("Remote 관측 시간");
    expect(skill).not.toMatch(/timeout_ms[^\n]*30000/);

    expect(guide).toContain("sequence");
    expect(guide).toContain("get_nodes_info");
    expect(guide).toContain("cornerRadius");
  });

  test("uses live tool discovery and forbids guessing or source search", async () => {
    const skill = await read("skills/remote-figma/SKILL.md");

    expect(skill).toContain("도구 이름을 추측하지 않는다");
    expect(skill).toContain("inputSchema");
    expect(skill).toContain("unknown_tool");
    expect(skill).toContain("invalid_arguments");
    expect(skill).toContain("소스 코드 검색으로 도구를 찾지 않는다");
    expect(skill).not.toContain('"method":"tools/call"');
    expect(skill).not.toContain("bun run dist/server.js");
  });

  test("keeps one explicit user-owned session instead of ending each task", async () => {
    const skill = await read("skills/remote-figma/SKILL.md");

    expect(skill).toContain("Figma 작업 시작");
    expect(skill).toContain("Figma 작업 종료");
    expect(skill).toContain("같은 PID");
    expect(skill).toContain("작업 요청 하나가 끝났다는 이유로 `end`를 보내지 않는다");
    expect(skill).toContain("plugin_busy");
    expect(skill).toContain("prepare");
  });

  test("enforces parent-first hierarchy and sequential writes", async () => {
    const skill = await read("skills/remote-figma/SKILL.md");

    expect(skill).toContain("부모를 먼저 생성");
    expect(skill).toContain("parentId");
    expect(skill).toContain("쓰기 호출은 한 번에 하나씩");
    expect(skill).toContain("children");
    expect(skill).toContain("좌표만 겹쳐");
    expect(skill).toContain("버튼 라벨");
    expect(skill).toContain("카드 내용");
  });

  test("requires structural and export verification without overstating visual review", async () => {
    const skill = await read("skills/remote-figma/SKILL.md");

    expect(skill).toContain("get_node_info");
    expect(skill).toContain("get_nodes_info");
    expect(skill).toContain("export");
    expect(skill).toContain("visualInspectionPerformed");
    expect(skill).toContain("시각 검토를 수행했다고 말하지 않는다");
    expect(skill).toContain("set_selections");
  });

  test("maps preparation states to concrete recovery actions", async () => {
    const skill = await read("skills/remote-figma/SKILL.md");

    for (const status of [
      "ready",
      "plugin_not_connected",
      "plugin_busy",
      "plugin_conflict",
      "relay_port_conflict",
      "legacy_relay_detected",
      "relay_unhealthy",
      "protocol_mismatch",
      "roundtrip_failed",
    ]) {
      expect(skill).toContain(status);
    }
    expect(skill).toContain("자동 재연결");
    expect(skill).toContain("Connect 버튼을 누르라고 먼저 요청하지 않는다");
  });

  test("provides a complete task-to-tool decision guide", async () => {
    const guide = await read("skills/remote-figma/TOOL_GUIDE.md");

    for (const tool of [
      "prepare_figma",
      "get_document_info",
      "get_page_info",
      "get_selection",
      "read_my_design",
      "get_node_info",
      "get_nodes_info",
      "create_rectangle",
      "create_frame",
      "create_text",
      "set_fill_color",
      "set_stroke_color",
      "move_node",
      "resize_node",
      "delete_node",
      "delete_multiple_nodes",
      "export_node_as_image",
      "set_text_content",
      "get_styles",
      "get_local_components",
      "create_component_instance",
      "set_corner_radius",
      "scan_text_nodes",
      "scan_nodes_by_types",
      "set_multiple_text_contents",
      "set_layout_mode",
      "set_padding",
      "set_axis_align",
      "set_layout_sizing",
      "set_item_spacing",
      "set_focus",
      "set_selections",
      "set_image_fill",
      "rename_node",
      "create_section",
      "set_parent",
    ]) {
      expect(guide).toContain(`\`${tool}\``);
    }
    expect(guide).toContain("항상 `describe`로 확인");
    expect(guide).toContain("일반 작업에서는 사용하지 않는다");
  });

  test("provides copyable project instructions that register the Skill", async () => {
    const instructions = await read(
      "skills/remote-figma/PROJECT_INSTRUCTIONS.md"
    );

    expect(instructions).toContain("<LOCAL_CHECKOUT>");
    expect(instructions).toContain("skills\\remote-figma\\SKILL.md");
    expect(instructions).toContain("Remote로 직접 읽고");
    expect(instructions).toContain("Figma 작업 시작");
    expect(instructions).toContain("Figma 작업 종료");
  });

  test("keeps project instructions constitutional and delegates execution details to the Skill", async () => {
    const instructions = await read(
      "skills/remote-figma/PROJECT_INSTRUCTIONS.md"
    );

    expect(instructions).toContain("<LOCAL_CHECKOUT>\\AGENTS.md");
    expect(instructions).toContain("skills\\remote-figma\\SKILL.md");
    expect(instructions).toContain("skills\\remote-figma\\TOOL_GUIDE.md");
    expect(instructions).toContain("상세 절차를 중복 정의하지 않는다");

    for (const implementationDetail of [
      "raw MCP JSON-RPC",
      "parentId",
      "childClosed",
      "live tools/describe",
      "export 파일",
    ]) {
      expect(instructions).not.toContain(implementationDetail);
    }
  });

  test("treats an explicit figma-skill request as a mandatory zero-preamble trigger", async () => {
    const instructions = await read(
      "skills/remote-figma/PROJECT_INSTRUCTIONS.md"
    );
    const skill = await read("skills/remote-figma/SKILL.md");
    const agents = await read("AGENTS.md");

    for (const content of [instructions, skill, agents]) {
      expect(content).toContain("figma-skill");
      expect(content).toContain("명시적 강제 트리거");
    }

    expect(instructions).toContain("별도의 `Figma 작업 시작`");
    expect(instructions).toContain("`@Remote`");
    expect(instructions).toContain("추가 지시나 확인");
    expect(instructions).toContain("활성 Figma session PID가 있으면 재사용");
    expect(instructions).toContain("없으면 새 세션을 시작");
    expect(skill).toContain("요청 자체를 세션 시작 의사로 간주");
    expect(skill).toContain("요청된 Figma 작업까지 이어서 수행");
  });

  test("repository agent rules point Remote work to the dedicated client", async () => {
    const agents = await read("AGENTS.md");

    expect(agents).toContain("Remote Figma Session");
    expect(agents).toContain("dist/remote-figma-client.js");
    expect(agents).toContain("skills/remote-figma/SKILL.md");
    expect(agents).toContain("Do not send raw MCP JSON-RPC");
  });
});
