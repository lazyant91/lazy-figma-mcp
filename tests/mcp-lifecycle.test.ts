import { describe, expect, test } from "bun:test";
import { startMcpTransport } from "../src/mcp_server/mcp-lifecycle";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe("MCP startup lifecycle", () => {
  test("connects STDIO without awaiting relay bootstrap", async () => {
    const bootstrap = deferred<any>();
    const events: string[] = [];
    const reports: any[] = [];

    const started = await startMcpTransport({
      bootstrap: () => {
        events.push("bootstrap-started");
        return bootstrap.promise;
      },
      connectTransport: async () => {
        events.push("stdio-connected");
      },
      reportBootstrap: (result) => {
        reports.push(result);
      },
    });

    expect(events).toEqual(["bootstrap-started", "stdio-connected"]);
    expect(reports).toEqual([]);
    bootstrap.resolve({ code: "ready" });
    await started.bootstrap;
    await Bun.sleep(0);
    expect(reports).toEqual([{ code: "ready" }]);
  });

  test("runs graceful cleanup only once", async () => {
    let calls = 0;
    const cleanup = (await import("../src/mcp_server/mcp-lifecycle"))
      .createIdempotentCleanup(async () => {
        calls += 1;
        await Bun.sleep(5);
      });

    await Promise.all([cleanup(), cleanup(), cleanup()]);
    expect(calls).toBe(1);
  });
});
