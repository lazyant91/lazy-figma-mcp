export interface McpCallPolicy {
  timeoutMs: number;
  resetTimeoutOnProgress: boolean;
  maxTotalTimeoutMs?: number;
}

export type McpCallMode = "tool" | "export";

const readOnlyTools = new Set([
  "get_document_info",
  "get_page_info",
  "get_selection",
  "read_my_design",
  "get_node_info",
  "get_nodes_info",
  "get_styles",
  "get_local_components",
  "get_annotations",
  "get_instance_overrides",
  "scan_text_nodes",
  "scan_nodes_by_types",
  "get_reactions",
  "get_relay_status",
  "export_node_as_image",
]);

const longRunningTools = new Set([
  "get_local_components",
  "scan_text_nodes",
  "scan_nodes_by_types",
  "get_reactions",
  "set_multiple_annotations",
  "set_multiple_text_contents",
]);

const STANDARD_POLICY: McpCallPolicy = {
  timeoutMs: 40_000,
  resetTimeoutOnProgress: false,
};

const LONG_RUNNING_POLICY: McpCallPolicy = {
  timeoutMs: 60_000,
  resetTimeoutOnProgress: true,
  maxTotalTimeoutMs: 180_000,
};

const EXPORT_POLICY: McpCallPolicy = {
  timeoutMs: 120_000,
  resetTimeoutOnProgress: false,
};

export function isReadOnlyTool(toolName: string): boolean {
  return readOnlyTools.has(toolName);
}

export function getMcpCallPolicy(
  toolName: string,
  mode: McpCallMode
): McpCallPolicy {
  if (mode === "export") return { ...EXPORT_POLICY };
  return longRunningTools.has(toolName)
    ? { ...LONG_RUNNING_POLICY }
    : { ...STANDARD_POLICY };
}
