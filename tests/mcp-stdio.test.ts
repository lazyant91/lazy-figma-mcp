import { afterEach, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resolve } from "node:path";

const clients: Client[] = [];
const root = resolve(import.meta.dir, "..");

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
});

describe("MCP stdio surface", () => {
  test("exposes managed preparation tools without removing existing tools", async () => {
    const transport = new StdioClientTransport({
      command: "bun",
      args: ["run", "src/mcp_server/server.ts"],
      cwd: root,
      stderr: "pipe",
    });
    const client = new Client({ name: "stdio-contract-test", version: "1.0.0" });
    clients.push(client);
    await client.connect(transport);

    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "prepare_figma",
        "get_relay_status",
        "shutdown_relay",
        "join_channel",
        "get_document_info",
        "get_selection",
        "create_frame",
      ])
    );
  });
});
