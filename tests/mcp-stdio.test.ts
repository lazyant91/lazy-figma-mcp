import { describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");

async function reservePort(): Promise<number> {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response("reserved"),
  });
  const port = server.port;
  server.stop(true);
  return port;
}

async function waitForPortRelease(port: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    try {
      await fetch(`http://127.0.0.1:${port}/healthz`, {
        signal: AbortSignal.timeout(200),
      });
      await Bun.sleep(50);
    } catch {
      return;
    }
  }
  throw new Error("Isolated relay port was not released.");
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

      const prepared = toolJson(
        await client.callTool({ name: "prepare_figma", arguments: {} })
      );
      expect(prepared).toMatchObject({ status: "plugin_not_connected" });
    } finally {
      if (connected) {
        await client
          .callTool({ name: "shutdown_relay", arguments: { force: true } })
          .catch(() => undefined);
      }
      await client.close().catch(() => undefined);
      await waitForPortRelease(port).catch(() => undefined);
      await rm(runtimeDir, { recursive: true, force: true });
    }
  }, 20_000);
});
