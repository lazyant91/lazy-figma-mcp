import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RELAY_SERVICE_ID } from "../src/relay-contract";
import { createRelayRuntimeStore } from "../src/relay-runtime";
import { RelayManager } from "../src/mcp_server/relay-manager";
import { startRelayServer } from "../src/socket";

const tempDirectories: string[] = [];
const cleanups: Array<() => void | Promise<void>> = [];
const silentLogger = { info() {}, warn() {}, error() {} };
const controlToken =
  "token_0123456789abcdef0123456789abcdef0123456789abcdef";
const instanceNonce = "nonce_0123456789abcdef0123456789abcdef";
const replacementNonce = "nonce_fedcba9876543210fedcba9876543210";

async function makeTempDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "lazy-figma-manager-"));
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

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  for (const directory of tempDirectories.splice(0)) {
    await rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

describe("MCP relay manager", () => {
  test("reuses a healthy managed relay and maintains one presence", async () => {
    const runtimeDir = await makeTempDirectory();
    const relay = startRelayServer({
      hostname: "127.0.0.1",
      port: 0,
      logger: { log() {}, warn() {}, error() {} },
      managed: {
        controlToken,
        instanceNonce,
        presenceTtlMs: 1_000,
        shutdownGraceMs: 200,
        onIdleShutdown() {},
      },
    });
    cleanups.push(() => relay.close(true));
    const store = createRelayRuntimeStore({ runtimeDir });
    await store.writeState({
      protocolVersion: 2,
      pid: process.pid,
      port: relay.server.port,
      instanceNonce,
      controlToken,
      startedAt: "2026-08-06T00:00:00.000Z",
    });
    const manager = new RelayManager({
      runtimeDir,
      port: relay.server.port,
      heartbeatMs: 100,
      healthTimeoutMs: 1_000,
      logger: silentLogger,
    });
    cleanups.push(() => manager.dispose());

    expect(await manager.ensureReady()).toEqual({
      code: "ready",
      running: true,
      protocolVersion: 2,
      port: relay.server.port,
    });
    await Bun.sleep(250);
    const status = await manager.inspect();
    expect(status).toMatchObject({
      code: "ready",
      status: { presenceCount: 1 },
    });

    await manager.dispose();
    const afterDispose = await manager.inspect();
    expect(afterDispose).toMatchObject({
      code: "ready",
      status: { presenceCount: 0 },
    });
  });

  test("classifies a legacy relay without spawning or stopping it", async () => {
    const runtimeDir = await makeTempDirectory();
    const legacy = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        return new URL(request.url).pathname === "/"
          ? new Response("WebSocket relay running")
          : new Response("Not found", { status: 404 });
      },
    });
    cleanups.push(() => legacy.stop(true));
    let spawnCount = 0;
    const manager = new RelayManager({
      runtimeDir,
      port: legacy.port,
      spawnDaemon: () => {
        spawnCount += 1;
      },
      logger: silentLogger,
    });

    expect(await manager.ensureReady()).toMatchObject({
      code: "legacy_relay_detected",
      running: true,
    });
    expect(spawnCount).toBe(0);
  });

  test("classifies an unrelated service as a port conflict", async () => {
    const runtimeDir = await makeTempDirectory();
    const unrelated = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => Response.json({ service: "something-else" }),
    });
    cleanups.push(() => unrelated.stop(true));
    const manager = new RelayManager({
      runtimeDir,
      port: unrelated.port,
      logger: silentLogger,
    });

    expect(await manager.inspect()).toMatchObject({
      code: "relay_port_conflict",
      running: true,
    });
  });

  test("reports a managed protocol mismatch without using its token", async () => {
    const runtimeDir = await makeTempDirectory();
    const mismatch = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        Response.json({
          service: RELAY_SERVICE_ID,
          protocolVersion: 1,
          instanceNonce,
          ready: true,
        }),
    });
    cleanups.push(() => mismatch.stop(true));
    const manager = new RelayManager({
      runtimeDir,
      port: mismatch.port,
      logger: silentLogger,
    });

    expect(await manager.inspect()).toMatchObject({
      code: "protocol_mismatch",
      running: true,
      protocolVersion: 1,
    });
  });

  test("starts bootstrap once while it is in flight", async () => {
    const runtimeDir = await makeTempDirectory();
    const port = await reservePort();
    let spawnCount = 0;
    const manager = new RelayManager({
      runtimeDir,
      port,
      startupTimeoutMs: 3_000,
      healthTimeoutMs: 1_000,
      spawnDaemon: () => {
        spawnCount += 1;
      },
      logger: silentLogger,
    });

    const first = manager.bootstrap();
    const second = manager.bootstrap();
    expect(first).toBe(second);
    await first;
    expect(spawnCount).toBe(1);
  }, 10_000);

  test("reports daemon spawn failure without rejecting MCP bootstrap", async () => {
    const runtimeDir = await makeTempDirectory();
    const port = await reservePort();
    const manager = new RelayManager({
      runtimeDir,
      port,
      startupTimeoutMs: 2_000,
      healthTimeoutMs: 500,
      spawnDaemon: () => {
        throw new Error("spawn unavailable");
      },
      logger: silentLogger,
    });

    await expect(manager.bootstrap()).resolves.toMatchObject({
      code: "relay_unhealthy",
      running: false,
    });
  });

  test("bounds authenticated control response bodies by the health timeout", async () => {
    const runtimeDir = await makeTempDirectory();
    const port = await reservePort();
    await createRelayRuntimeStore({ runtimeDir }).writeState({
      protocolVersion: 2,
      pid: process.pid,
      port,
      instanceNonce,
      controlToken,
      startedAt: "2026-08-06T00:00:00.000Z",
    });
    const fetchImpl: typeof fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === "/healthz") {
        return Response.json({
          service: RELAY_SERVICE_ID,
          protocolVersion: 2,
          instanceNonce,
          ready: true,
        });
      }
      if (path === "/control/status") {
        return Response.json({
          running: true,
          protocolVersion: 2,
          presenceCount: 0,
          pluginConnected: true,
          pluginConflict: false,
          leaseActive: false,
        });
      }
      if (path === "/control/presence") {
        return Response.json({ status: "registered" });
      }
      if (path === "/control/acquire") {
        const response = new Response();
        response.text = async () =>
          await new Promise<string>((_resolve, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true }
            );
          });
        return response;
      }
      throw new Error(`Unexpected request: ${path}`);
    };
    const manager = new RelayManager({
      runtimeDir,
      port,
      healthTimeoutMs: 30,
      fetchImpl,
      logger: silentLogger,
    });
    cleanups.push(() => manager.dispose());

    await expect(manager.ensureReady()).resolves.toMatchObject({ code: "ready" });
    await expect(manager.acquire()).rejects.toThrow(/timed out/i);
  }, 10_000);

  test("does not reactivate presence when disposal wins an in-flight bootstrap", async () => {
    const runtimeDir = await makeTempDirectory();
    const port = await reservePort();
    await createRelayRuntimeStore({ runtimeDir }).writeState({
      protocolVersion: 2,
      pid: process.pid,
      port,
      instanceNonce,
      controlToken,
      startedAt: "2026-08-06T00:00:00.000Z",
    });
    let presence = false;
    let releasePresence!: () => void;
    let markPresenceStarted!: () => void;
    const presenceGate = new Promise<void>((resolve) => {
      releasePresence = resolve;
    });
    const presenceStarted = new Promise<void>((resolve) => {
      markPresenceStarted = resolve;
    });
    const fetchImpl: typeof fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === "/healthz") {
        return Response.json({
          service: RELAY_SERVICE_ID,
          protocolVersion: 2,
          instanceNonce,
          ready: true,
        });
      }
      if (path === "/control/status") {
        return Response.json({
          running: true,
          protocolVersion: 2,
          presenceCount: presence ? 1 : 0,
          pluginConnected: false,
          pluginConflict: false,
          leaseActive: false,
        });
      }
      if (path === "/control/presence" && init?.method === "POST") {
        markPresenceStarted();
        await presenceGate;
        presence = true;
        return Response.json({ status: "registered" });
      }
      if (
        path.startsWith("/control/presence/") &&
        init?.method === "DELETE"
      ) {
        presence = false;
        return Response.json({ status: "removed" });
      }
      throw new Error(`Unexpected request: ${path}`);
    };
    const manager = new RelayManager({
      runtimeDir,
      port,
      heartbeatMs: 10_000,
      healthTimeoutMs: 200,
      fetchImpl,
      logger: silentLogger,
    });

    const bootstrap = manager.ensureReady();
    await presenceStarted;
    const disposed = manager.dispose();
    const disposalState = await Promise.race([
      disposed.then(() => "disposed"),
      Bun.sleep(25).then(() => "waiting"),
    ]);
    releasePresence();

    await disposed;
    expect(await bootstrap).toMatchObject({ code: "relay_unhealthy" });
    expect(disposalState).toBe("waiting");
    expect(presence).toBe(false);
  });

  test("does not spawn a relay after disposal wins startup classification", async () => {
    const runtimeDir = await makeTempDirectory();
    const port = await reservePort();
    let healthCalls = 0;
    let spawnCount = 0;
    let markSecondHealthStarted!: () => void;
    let releaseSecondHealth!: () => void;
    const secondHealthStarted = new Promise<void>((resolve) => {
      markSecondHealthStarted = resolve;
    });
    const secondHealthGate = new Promise<void>((resolve) => {
      releaseSecondHealth = resolve;
    });
    const fetchImpl: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      if (path !== "/healthz") {
        throw new Error(`Unexpected request: ${path}`);
      }
      healthCalls += 1;
      if (healthCalls === 2) {
        markSecondHealthStarted();
        await secondHealthGate;
      }
      throw new Error("relay is not running");
    };
    const manager = new RelayManager({
      runtimeDir,
      port,
      healthTimeoutMs: 200,
      fetchImpl,
      spawnDaemon: () => {
        spawnCount += 1;
      },
      logger: silentLogger,
    });

    const bootstrap = manager.ensureReady();
    await secondHealthStarted;
    const disposal = manager.dispose();
    const disposalState = await Promise.race([
      disposal.then(() => "disposed"),
      Bun.sleep(25).then(() => "waiting"),
    ]);
    releaseSecondHealth();

    await disposal;
    expect(await bootstrap).toMatchObject({ code: "relay_unhealthy" });
    expect(disposalState).toBe("waiting");
    expect(spawnCount).toBe(0);
  });

  test("registers presence immediately when the relay instance changes", async () => {
    const runtimeDir = await makeTempDirectory();
    const port = await reservePort();
    const store = createRelayRuntimeStore({ runtimeDir });
    let liveNonce = instanceNonce;
    let presencePosts = 0;
    await store.writeState({
      protocolVersion: 2,
      pid: process.pid,
      port,
      instanceNonce,
      controlToken,
      startedAt: "2026-08-06T00:00:00.000Z",
    });
    const fetchImpl: typeof fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === "/healthz") {
        return Response.json({
          service: RELAY_SERVICE_ID,
          protocolVersion: 2,
          instanceNonce: liveNonce,
          ready: true,
        });
      }
      if (path === "/control/status") {
        return Response.json({
          running: true,
          protocolVersion: 2,
          presenceCount: 0,
          pluginConnected: false,
          pluginConflict: false,
          leaseActive: false,
        });
      }
      if (path === "/control/presence" && init?.method === "POST") {
        presencePosts += 1;
        return Response.json({ status: "registered" });
      }
      if (path.startsWith("/control/presence/") && init?.method === "DELETE") {
        return Response.json({ status: "removed" });
      }
      throw new Error(`Unexpected request: ${path}`);
    };
    const manager = new RelayManager({
      runtimeDir,
      port,
      heartbeatMs: 10_000,
      healthTimeoutMs: 200,
      fetchImpl,
      logger: silentLogger,
    });
    cleanups.push(() => manager.dispose());

    expect(await manager.ensureReady()).toMatchObject({ code: "ready" });
    expect(presencePosts).toBe(1);

    liveNonce = replacementNonce;
    await store.writeState({
      protocolVersion: 2,
      pid: process.pid,
      port,
      instanceNonce: replacementNonce,
      controlToken,
      startedAt: "2026-08-06T00:01:00.000Z",
    });

    expect(await manager.ensureReady()).toMatchObject({ code: "ready" });
    expect(presencePosts).toBe(2);
  });

  test("waits for an in-flight heartbeat before its final presence removal", async () => {
    const runtimeDir = await makeTempDirectory();
    const port = await reservePort();
    await createRelayRuntimeStore({ runtimeDir }).writeState({
      protocolVersion: 2,
      pid: process.pid,
      port,
      instanceNonce,
      controlToken,
      startedAt: "2026-08-06T00:00:00.000Z",
    });
    let presence = false;
    let presencePosts = 0;
    let deleteCount = 0;
    let markHeartbeatStarted!: () => void;
    let releaseHeartbeat!: () => void;
    const heartbeatStarted = new Promise<void>((resolve) => {
      markHeartbeatStarted = resolve;
    });
    const heartbeatGate = new Promise<void>((resolve) => {
      releaseHeartbeat = resolve;
    });
    const fetchImpl: typeof fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === "/healthz") {
        return Response.json({
          service: RELAY_SERVICE_ID,
          protocolVersion: 2,
          instanceNonce,
          ready: true,
        });
      }
      if (path === "/control/status") {
        return Response.json({
          running: true,
          protocolVersion: 2,
          presenceCount: presence ? 1 : 0,
          pluginConnected: false,
          pluginConflict: false,
          leaseActive: false,
        });
      }
      if (path === "/control/presence" && init?.method === "POST") {
        presencePosts += 1;
        if (presencePosts > 1) {
          markHeartbeatStarted();
          await heartbeatGate;
        }
        presence = true;
        return Response.json({ status: "registered" });
      }
      if (path.startsWith("/control/presence/") && init?.method === "DELETE") {
        deleteCount += 1;
        presence = false;
        return Response.json({ status: "removed" });
      }
      throw new Error(`Unexpected request: ${path}`);
    };
    const manager = new RelayManager({
      runtimeDir,
      port,
      heartbeatMs: 10,
      healthTimeoutMs: 200,
      fetchImpl,
      logger: silentLogger,
    });

    expect(await manager.ensureReady()).toMatchObject({ code: "ready" });
    await heartbeatStarted;
    const disposal = manager.dispose();
    const disposalState = await Promise.race([
      disposal.then(() => "disposed"),
      Bun.sleep(25).then(() => "waiting"),
    ]);

    releaseHeartbeat();
    await disposal;
    await Bun.sleep(0);
    expect(disposalState).toBe("waiting");
    expect(presence).toBe(false);
    expect(deleteCount).toBeGreaterThanOrEqual(1);
  });
});
