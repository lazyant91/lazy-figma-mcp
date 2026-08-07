import { describe, expect, test } from "bun:test";
import { toolFailureText, toolSuccessText } from "../src/mcp_server/tool-result";

describe("MCP tool result helpers", () => {
  test("marks failures with MCP isError while preserving text", () => {
    expect(toolFailureText("Error getting node info: missing")).toEqual({
      isError: true,
      content: [{ type: "text", text: "Error getting node info: missing" }],
    });
  });

  test("keeps successful text as a normal tool result", () => {
    expect(toolSuccessText("ok")).toEqual({
      content: [{ type: "text", text: "ok" }],
    });
  });
});
