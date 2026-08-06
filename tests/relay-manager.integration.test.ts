import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RelayManager } from "../src/mcp_server/relay-manager";
import { createRelayRuntimeStore } from "../src/relay-runtime";
import { ensureManagedRelayStopped } from "./managed-relay-cleanup";

const tempDirectories: string[] = [];
const managers: RelayManager[] = [];
const isolatedRelays: Array<{ runtimeDir: string; port: number }> = [];
const silentLogger = { info() {}, warn() {}, error() {} };

async function makeTempDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "lazy-figma-manager-live-"));
  tempDirectories.push(directory);
  return directory;
}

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

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 3_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await Bun.sleep(20);
  }
  throw new Error("Timed out waiting for relay lifecycle transition");
}

afterEach(async () => {
  for (const manager of managers.splice(0)) await manager.dispose();
  for (const relay of isolatedRelays.splice(0)) {
    await ensureManagedRelayStopped(relay.runtimeDir, relay.port);
  }
  for (const directory of tempDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

describe("relay manager live singleton", () => {
  test("two MCP managers spawn one daemon and last disposal releases the port", async () => {
    const runtimeDir = await makeTempDirectory();
    const port = await reservePort();
    isolatedRelays.push({ runtimeDir, port });
    const options = {
      runtimeDir,
      port,
      heartbeatMs: 100,
      startupTimeoutMs: 10_000,
      healthTimeoutMs: 1_000,
      daemonEnvironment: {
        LAZY_FIGMA_PRESENCE_TTL_MS: "5000",
        LAZY_FIGMA_SHUTDOWN_GRACE_MS: "100",
      },
      logger: silentLogger,
    };
    const managerA = new RelayManager(options);
    const managerB = new RelayManager(options);
    managers.push(managerA, managerB);

    const [resultA, resultB] = await Promise.all([
      managerA.ensureReady(),
      managerB.ensureReady(),
    ]);
    expect(resultA.code).toBe("ready");
    expect(resultB.code).toBe("ready");

    const store = createRelayRuntimeStore({ runtimeDir });
    const state = await store.readState();
    expect(state).not.toBeNull();
    const status = await managerA.inspect();
    expect(status).toMatchObject({
      code: "ready",
      status: { presenceCount: 2 },
    });

    await managerA.dispose();
    expect(await managerB.inspect()).toMatchObject({
      code: "ready",
      status: { presenceCount: 1 },
    });
    await managerB.dispose();

    await waitUntil(async () => (await store.readState()) === null);
    await expect(fetch(`http://127.0.0.1:${port}/healthz`)).rejects.toThrow();
  }, 20_000);
});
