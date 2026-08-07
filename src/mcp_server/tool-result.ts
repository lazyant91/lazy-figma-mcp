import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export function toolSuccessText(text: string): CallToolResult {
  return {
    content: [{ type: "text", text }],
  };
}

export function toolFailureText(text: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text }],
  };
}
