import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  RemoteFigmaSession,
  RemoteSessionError,
  type McpSessionAdapter,
} from "../src/remote-client/session";
import type { ToolDescriptor } from "../src/remote-client/protocol";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((path) => rm(path, { recursive: true, force: true }))
  );
});

function textResult(text: string, isError = false) {
  return { content: [{ type: "text" as const, text }], isError };
}

class FakeAdapter implements McpSessionAdapter {
  pid = 4321;
  connectCount = 0;
  closeCount = 0;
  closeResult = { childClosed: true, serverPid: 4321 };
  calls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
  events: string[] = [];

  readonly catalog: ToolDescriptor[] = [
    {
      name: "prepare_figma",
      description: "Prepare Figma",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "get_relay_status",
      description: "Relay status",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "get_document_info",
      description: "Read document",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "create_frame",
      description: "Create frame",
      inputSchema: {
        type: "object",
        properties: {
          x: { type: "number" },
          y: { type: "number" },
          width: { type: "number" },
          height: { type: "number" },
        },
        required: ["x", "y", "width", "height"],
      },
    },
    {
      name: "export_node_as_image",
      description: "Export node",
      inputSchema: {
        type: "object",
        properties: { nodeId: { type: "string" } },
        required: ["nodeId"],
      },
    },
  ];

  async connect(): Promise<void> {
    this.connectCount += 1;
  }

  async listTools(): Promise<ToolDescriptor[]> {
    return this.catalog;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<any> {
    this.calls.push({ name, arguments: args });
    if (name === "prepare_figma") {
      return textResult('{"status":"plugin_not_connected"}');
    }
    if (name === "get_relay_status") {
      return textResult('{"status":"ready","pluginConnected":true}');
    }
    if (name === "export_node_as_image") {
      return {
        content: [
          {
            type: "image" as const,
            data: Buffer.from("png-bytes").toString("base64"),
            mimeType: "image/png",
          },
        ],
      };
    }

    this.events.push(`start:${name}`);
    await Bun.sleep(name === "get_document_info" ? 20 : 1);
    this.events.push(`end:${name}`);
    return textResult(
      name === "create_frame"
        ? 'Created frame "Card" with ID: 1:2. Use the ID as the parentId.'
        : '{"name":"Document"}'
    );
  }

  async close(): Promise<{ childClosed: boolean; serverPid: number | null }> {
    this.closeCount += 1;
    this.pid = null;
    return this.closeResult;
  }
}

describe("Remote Figma MCP session", () => {
  test("starts once, caches tools, and preserves non-ready prepare status", async () => {
    const root = await mkdtemp(join(tmpdir(), "remote-figma-session-"));
    tempDirs.push(root);
    const adapter = new FakeAdapter();
    const session = new RemoteFigmaSession({ root, adapterFactory: () => adapter });

    const first = await session.start();
    const second = await session.start();

    expect(first).toMatchObject({
      state: "active",
      serverPid: 4321,
      toolCount: adapter.catalog.length,
      prepare: { data: { status: "plugin_not_connected" } },
    });
    expect(second).toMatchObject({ state: "active", alreadyStarted: true });
    expect(adapter.connectCount).toBe(1);
    expect((await session.tools()).map((tool) => tool.name)).toEqual(
      adapter.catalog.map((tool) => tool.name)
    );
  });

  test("describes exact schemas and rejects missing required arguments", async () => {
    const root = await mkdtemp(join(tmpdir(), "remote-figma-session-"));
    tempDirs.push(root);
    const adapter = new FakeAdapter();
    const session = new RemoteFigmaSession({ root, adapterFactory: () => adapter });
    await session.start();

    expect(await session.describe(["create_frame"])).toEqual([
      adapter.catalog.find((tool) => tool.name === "create_frame"),
    ]);

    await expect(session.call("create_frame", { x: 0, y: 0 })).rejects.toMatchObject({
      code: "invalid_arguments",
      details: { missing: ["width", "height"] },
    });
    expect(adapter.calls.filter((call) => call.name === "create_frame")).toHaveLength(0);
  });

  test("serializes calls even when commands arrive concurrently", async () => {
    const root = await mkdtemp(join(tmpdir(), "remote-figma-session-"));
    tempDirs.push(root);
    const adapter = new FakeAdapter();
    const session = new RemoteFigmaSession({ root, adapterFactory: () => adapter });
    await session.start();
    adapter.events.length = 0;

    await Promise.all([
      session.call("get_document_info", {}),
      session.call("create_frame", { x: 0, y: 0, width: 100, height: 50 }),
    ]);

    expect(adapter.events).toEqual([
      "start:get_document_info",
      "end:get_document_info",
      "start:create_frame",
      "end:create_frame",
    ]);
  });

  test("extracts returned node ids from tool text", async () => {
    const root = await mkdtemp(join(tmpdir(), "remote-figma-session-"));
    tempDirs.push(root);
    const adapter = new FakeAdapter();
    const session = new RemoteFigmaSession({ root, adapterFactory: () => adapter });
    await session.start();

    const result = await session.call("create_frame", {
      x: 0,
      y: 0,
      width: 100,
      height: 50,
    });

    expect(result).toMatchObject({ nodeIds: ["1:2"] });
  });

  test("writes exports inside the workspace without returning base64", async () => {
    const root = await mkdtemp(join(tmpdir(), "remote-figma-session-"));
    tempDirs.push(root);
    const adapter = new FakeAdapter();
    const session = new RemoteFigmaSession({ root, adapterFactory: () => adapter });
    await session.start();

    const exported = await session.exportNode({
      nodeId: "1:2",
      format: "PNG",
      scale: 0.5,
      outputPath: ".remote-temp/figma/card.png",
    });

    expect(exported).toMatchObject({
      mimeType: "image/png",
      byteLength: 9,
      relativePath: ".remote-temp/figma/card.png",
    });
    expect(JSON.stringify(exported)).not.toContain(
      Buffer.from("png-bytes").toString("base64")
    );
    expect(await readFile(join(root, ".remote-temp/figma/card.png"), "utf8")).toBe(
      "png-bytes"
    );

    await expect(
      session.exportNode({ nodeId: "1:2", outputPath: "../outside.png" })
    ).rejects.toMatchObject({ code: "path_outside_workspace" });
  });

  test("ends idempotently and rejects calls before start", async () => {
    const root = await mkdtemp(join(tmpdir(), "remote-figma-session-"));
    tempDirs.push(root);
    const adapter = new FakeAdapter();
    const session = new RemoteFigmaSession({ root, adapterFactory: () => adapter });

    await expect(session.call("get_document_info", {})).rejects.toBeInstanceOf(
      RemoteSessionError
    );
    await session.start();
    expect(await session.end()).toMatchObject({ state: "ended", childClosed: true });
    expect(await session.end()).toMatchObject({ state: "ended", alreadyEnded: true });
    expect(adapter.closeCount).toBe(1);
  });

  test("reports the adapter's verified child process state", async () => {
    const root = await mkdtemp(join(tmpdir(), "remote-figma-session-"));
    tempDirs.push(root);
    const adapter = new FakeAdapter();
    adapter.closeResult = { childClosed: false, serverPid: 4321 };
    const session = new RemoteFigmaSession({ root, adapterFactory: () => adapter });

    await session.start();
    expect(await session.end()).toMatchObject({
      state: "ended",
      childClosed: false,
      serverPid: 4321,
    });
  });
});
