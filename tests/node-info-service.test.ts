import { describe, expect, test } from "bun:test";
import { readNodesInfo } from "../src/mcp_server/node-info-service";

describe("batch node info service", () => {
  test("uses one plugin get_nodes_info command for all requested ids", async () => {
    const calls: Array<{ command: string; params: unknown }> = [];
    const expected = [
      { nodeId: "1:2", document: { id: "1:2", name: "A", type: "FRAME" } },
      { nodeId: "1:3", document: { id: "1:3", name: "B", type: "TEXT" } },
    ];
    const connection = {
      async sendCommand(command: string, params: unknown) {
        calls.push({ command, params });
        return expected;
      },
    };

    expect(await readNodesInfo(connection, ["1:2", "1:3"])).toEqual(expected);
    expect(calls).toEqual([
      { command: "get_nodes_info", params: { nodeIds: ["1:2", "1:3"] } },
    ]);
  });
});
