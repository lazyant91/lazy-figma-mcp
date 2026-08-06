import { describe, expect, test } from "bun:test";
import { ManagedFigmaWorkflow } from "../src/mcp_server/managed-figma-workflow";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function createReadyManager(overrides: Record<string, unknown> = {}) {
  return {
    ensureReady: async () => ({
      code: "ready" as const,
      running: true as const,
      protocolVersion: 2 as const,
      port: 3055,
    }),
    acquire: async () => ({
      status: "acquired" as const,
      channel: "channel_12345678",
      leaseId: "lease_0123456789abcdef0123456789abcdef",
      expiresAt: Date.now() + 15_000,
    }),
    release: async () => {},
    inspect: async () => ({
      code: "ready" as const,
      running: true as const,
      protocolVersion: 2 as const,
      status: {
        running: true,
        protocolVersion: 2,
        presenceCount: 1,
        pluginConnected: true,
        pluginConflict: false,
        leaseActive: false,
      },
    }),
    shutdown: async () => ({ status: "shutting_down" }),
    ...overrides,
  };
}

function createConnection(overrides: Record<string, unknown> = {}) {
  return {
    connectManaged: async () => {},
    sendCommand: async () => ({
      name: "Cover",
      id: "1:1",
      type: "PAGE",
      currentPage: { id: "1:1", name: "Cover", index: 0, childCount: 0 },
      pages: [{ id: "1:1", name: "Cover", index: 0, isCurrent: true }],
    }),
    disconnect: async () => {},
    ...overrides,
  };
}

describe("managed Figma preparation workflow", () => {
  test("returns ready only after the document roundtrip resolves", async () => {
    const document = deferred<any>();
    const connection = createConnection({
      sendCommand: () => document.promise,
    });
    const workflow = new ManagedFigmaWorkflow(
      createReadyManager() as any,
      connection as any
    );
    let settled = false;
    const preparing = workflow.prepareFigma().then((result) => {
      settled = true;
      return result;
    });

    await Bun.sleep(10);
    expect(settled).toBe(false);
    document.resolve({
      name: "Cover",
      id: "1:1",
      type: "PAGE",
      currentPage: { id: "1:1", name: "Cover", index: 0, childCount: 0 },
      pages: [{ id: "1:1", name: "Cover", index: 0, isCurrent: true }],
    });

    const result = await preparing;
    expect(result).toEqual({
      status: "ready",
      document: {
        name: "Cover",
        id: "1:1",
        type: "PAGE",
        currentPage: { id: "1:1", name: "Cover", index: 0, childCount: 0 },
        pages: [{ id: "1:1", name: "Cover", index: 0, isCurrent: true }],
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/channel_|lease_|token_/);
  });

  test("waits briefly for the plugin and explains automatic reconnection", async () => {
    let now = 0;
    const manager = createReadyManager({
      acquire: async () => ({ status: "plugin_not_connected" as const }),
    });
    const workflow = new ManagedFigmaWorkflow(
      manager as any,
      createConnection() as any,
      {
        pluginWaitMs: 100,
        pluginPollMs: 25,
        now: () => now,
        sleep: async (durationMs) => {
          now += durationMs;
        },
      }
    );

    const result = await workflow.prepareFigma();
    expect(result).toMatchObject({ status: "plugin_not_connected" });
    expect(result.message).toContain("Figma Desktop");
    expect(result.message).toContain("플러그인");
    expect(result.message).toContain("자동 재연결");
    expect(result.message).toContain("prepare_figma");
    expect(result.message).not.toContain("Connect");
    expect(result.message).not.toContain("채널");
  });

  test("maps relay preparation failures without attempting a Figma connection", async () => {
    let connected = false;
    const workflow = new ManagedFigmaWorkflow(
      createReadyManager({
        ensureReady: async () => ({
          code: "legacy_relay_detected" as const,
          running: true,
          message: "legacy",
        }),
      }) as any,
      createConnection({
        connectManaged: async () => {
          connected = true;
        },
      }) as any
    );

    expect(await workflow.prepareFigma()).toMatchObject({
      status: "legacy_relay_detected",
    });
    expect(connected).toBe(false);
  });

  test("releases the lease and reports roundtrip failure", async () => {
    const releases: string[] = [];
    let disconnects = 0;
    const manager = createReadyManager({
      release: async (leaseId: string) => {
        releases.push(leaseId);
      },
    });
    const connection = createConnection({
      sendCommand: async () => {
        throw new Error("Figma command failed");
      },
      disconnect: async () => {
        disconnects += 1;
      },
    });
    const workflow = new ManagedFigmaWorkflow(
      manager as any,
      connection as any
    );

    expect(await workflow.prepareFigma()).toMatchObject({
      status: "roundtrip_failed",
    });
    expect(disconnects).toBe(1);
    expect(releases).toEqual([
      "lease_0123456789abcdef0123456789abcdef",
    ]);
  });

  test("preserves requested-channel compatibility only in the manual result", async () => {
    const manager = createReadyManager();
    const workflow = new ManagedFigmaWorkflow(
      manager as any,
      createConnection() as any
    );

    expect(await workflow.joinRequestedChannel("manual_channel_1")).toEqual({
      status: "joined",
      channel: "manual_channel_1",
    });
  });
});
