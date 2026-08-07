export interface NodeInfoConnection {
  sendCommand(command: "get_nodes_info", params: { nodeIds: string[] }): Promise<unknown>;
}

export interface BatchNodeInfoEntry {
  nodeId: string;
  document: unknown;
}

export async function readNodesInfo(
  connection: NodeInfoConnection,
  nodeIds: string[]
): Promise<BatchNodeInfoEntry[]> {
  const result = await connection.sendCommand("get_nodes_info", { nodeIds });
  if (!Array.isArray(result)) {
    throw new Error("get_nodes_info returned an invalid batch result.");
  }
  return result as BatchNodeInfoEntry[];
}
