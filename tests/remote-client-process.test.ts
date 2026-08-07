import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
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

function createResponseReader(stream: NodeJS.ReadableStream) {
  const lines: string[] = [];
  const waiters: Array<(value: any) => void> = [];
  const rl = createInterface({ input: stream });
  rl.on("line", (line) => {
    const value = JSON.parse(line);
    const waiter = waiters.shift();
    if (waiter) waiter(value);
    else lines.push(value);
  });

  return async function nextResponse(timeoutMs = 15_000): Promise<any> {
    if (lines.length > 0) return lines.shift();
    return await Promise.race([
      new Promise((resolve) => waiters.push(resolve)),
      Bun.sleep(timeoutMs).then(() => {
        throw new Error("Timed out waiting for Remote Figma client response.");
      }),
    ]);
  };
}

function send(child: ReturnType<typeof spawn>, command: unknown): void {
  child.stdin.write(`${JSON.stringify(command)}\n`);
}

describe("Remote Figma client process", () => {
  test("owns one MCP server from start through explicit end", async () => {
    const port = await reservePort();
    const runtimeDir = await mkdtemp(join(tmpdir(), "remote-figma-client-"));
    const child = spawn("bun", ["run", "dist/remote-figma-client.js"], {
      cwd: root,
      env: {
        ...process.env,
        LAZY_FIGMA_RELAY_PORT: String(port),
        LAZY_FIGMA_RUNTIME_DIR: runtimeDir,
      },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const nextResponse = createResponseReader(child.stdout);
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });

    try {
      expect(await nextResponse()).toMatchObject({
        id: null,
        ok: true,
        action: "ready",
      });

      send(child, { id: "help", action: "help" });
      expect(await nextResponse()).toMatchObject({
        id: "help",
        ok: true,
        action: "help",
        result: { actions: expect.arrayContaining(["start", "describe", "call", "end"]) },
      });

      send(child, { id: "start", action: "start", responseMode: "events" });
      expect(await nextResponse()).toMatchObject({
        id: "start",
        ok: true,
        action: "start",
        event: "accepted",
        state: "queued",
      });
      send(child, { id: "start-check", action: "request_status", requestId: "start" });

      let startStatus: any;
      let started: any;
      for (let index = 0; index < 4 && (!startStatus || !started); index += 1) {
        const response = await nextResponse(30_000);
        if (response.id === "start-check") startStatus = response;
        if (response.id === "start" && response.event === "completed") started = response;
      }
      expect(startStatus).toMatchObject({
        id: "start-check",
        ok: true,
        event: "status",
        result: { requestId: "start", state: "running" },
      });
      expect(started).toMatchObject({
        id: "start",
        ok: true,
        action: "start",
        event: "completed",
        state: "succeeded",
        result: {
          state: "active",
          toolCount: expect.any(Number),
          prepare: { data: { status: "plugin_not_connected" } },
        },
      });
      expect(started.result.serverPid).toBeNumber();

      send(child, { id: "tools", action: "tools" });
      const tools = await nextResponse();
      expect(tools.result).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: "prepare_figma" }),
          expect.objectContaining({ name: "create_frame" }),
        ])
      );

      send(child, { id: "status", action: "status" });
      expect(await nextResponse()).toMatchObject({
        id: "status",
        ok: true,
        result: { state: "active" },
      });

      send(child, { id: "end", action: "end" });
      expect(await nextResponse()).toMatchObject({
        id: "end",
        ok: true,
        action: "end",
        result: { state: "ended", childClosed: true },
      });

      const exitCode = await new Promise<number | null>((resolveExit) =>
        child.once("exit", resolveExit)
      );
      expect(exitCode).toBe(0);
      expect(stderr).not.toContain("Unhandled");

      await ensureManagedRelayStopped(runtimeDir, port);
      await waitForPortRelease(port);
    } finally {
      if (child.exitCode === null) child.kill();
      await ensureManagedRelayStopped(runtimeDir, port).catch(() => undefined);
      await rm(runtimeDir, { recursive: true, force: true });
    }
  }, 60_000);
});
