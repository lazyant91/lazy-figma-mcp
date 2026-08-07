import { describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  ensureManagedRelayStopped,
  waitForPortRelease,
} from "./managed-relay-cleanup";

const root = resolve(import.meta.dir, "..");

async function reservePort(): Promise<number> {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response("reserved"),
  });
  const port = server.port;
  await server.stop(true);
  return port;
}

function toolJson(result: Awaited<ReturnType<Client["callTool"]>>): any {
  const text = result.content.find((item) => item.type === "text")?.text;
  if (typeof text !== "string") throw new Error("Tool returned no JSON text.");
  return JSON.parse(text);
}

describe("MCP stdio surface", () => {
  test("runs the built bundle on an isolated relay and preserves tool contracts", async () => {
    const port = await reservePort();
    const runtimeDir = await mkdtemp(join(tmpdir(), "lazy-figma-stdio-"));
    const transport = new StdioClientTransport({
      command: "bun",
      args: ["run", "dist/server.js"],
      cwd: root,
      env: {
        ...process.env,
        LAZY_FIGMA_RELAY_PORT: String(port),
        LAZY_FIGMA_RUNTIME_DIR: runtimeDir,
      },
      stderr: "pipe",
    });
    const client = new Client({ name: "stdio-contract-test", version: "1.0.0" });
    let connected = false;
    try {
      await client.connect(transport);
      connected = true;

      const listed = await client.listTools();
      const names = listed.tools.map((tool) => tool.name);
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
      expect(
        listed.tools.find((tool) => tool.name === "join_channel")?.inputSchema
      ).toMatchObject({ required: ["channel"] });
      for (const toolName of ["create_frame", "create_rectangle"]) {
        expect(
          listed.tools.find((tool) => tool.name === toolName)?.inputSchema
        ).toMatchObject({
          properties: {
            cornerRadius: expect.objectContaining({ type: "number" }),
          },
        });
      }

      const prepared = toolJson(
        await client.callTool({ name: "prepare_figma", arguments: {} })
      );
      expect(prepared).toMatchObject({ status: "plugin_not_connected" });

      const missingNode = await client.callTool({
        name: "get_node_info",
        arguments: { nodeId: "1:2" },
      });
      expect(missingNode.isError).toBe(true);
      expect(
        missingNode.content.find((item) => item.type === "text")?.text
      ).toContain("Error getting node info");
    } finally {
      const cleanupErrors: unknown[] = [];
      if (connected) {
        try {
          expect(
            toolJson(
              await client.callTool({
                name: "shutdown_relay",
                arguments: { force: true },
              })
            )
          ).toEqual({ status: "shutting_down" });
        } catch (error) {
          cleanupErrors.push(error);
        }
      }
      try {
        await client.close();
      } catch (error) {
        cleanupErrors.push(error);
      }
      let relayStopped = false;
      try {
        await ensureManagedRelayStopped(runtimeDir, port);
        await waitForPortRelease(port);
        relayStopped = true;
      } catch (error) {
        cleanupErrors.push(error);
      }
      if (relayStopped) {
        await rm(runtimeDir, { recursive: true, force: true });
      }
      if (cleanupErrors.length > 0) {
        throw new AggregateError(cleanupErrors, "MCP stdio cleanup failed.");
      }
    }
  }, 60_000);
});
