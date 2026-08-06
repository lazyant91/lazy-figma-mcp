import { afterEach, describe, expect, test } from "bun:test";
import { once } from "node:events";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startRelayDaemon } from "../src/relay-daemon";
import { createRelayRuntimeStore } from "../src/relay-runtime";

const root = resolve(import.meta.dir, "..");
const tempDirectories: string[] = [];
const children: ChildProcessWithoutNullStreams[] = [];

async function makeTempDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "lazy-figma-daemon-"));
  tempDirectories.push(directory);
  return directory;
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
  throw new Error("Timed out waiting for daemon state");
}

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

afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode === null) child.kill();
  }
  for (const directory of tempDirectories.splice(0)) {
    await rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

describe("managed relay daemon", () => {
  test("publishes matching runtime identity and removes state on shutdown", async () => {
    const runtimeDir = await makeTempDirectory();
    const daemon = await startRelayDaemon({ runtimeDir, port: 0 });
    const store = createRelayRuntimeStore({ runtimeDir });
    const state = await store.readState();

    expect(state).not.toBeNull();
    expect(state).toMatchObject({
      protocolVersion: 2,
      pid: process.pid,
      port: daemon.port,
      instanceNonce: daemon.instanceNonce,
    });
    const health = await fetch(`http://127.0.0.1:${daemon.port}/healthz`).then(
      (response) => response.json()
    );
    expect(health).toMatchObject({
      service: "lazy-figma-mcp-relay",
      protocolVersion: 2,
      instanceNonce: daemon.instanceNonce,
      ready: true,
    });

    await daemon.shutdown("test");
    expect(await store.readState()).toBeNull();
    await expect(
      fetch(`http://127.0.0.1:${daemon.port}/healthz`)
    ).rejects.toThrow();

    const log = await readFile(store.paths.logFile, "utf8");
    expect(log).toContain("Relay daemon started");
    expect(log).toContain("Relay daemon stopped");
    expect(log).not.toContain(state!.controlToken);
  });

  test("runs as a separate process and exits through authenticated control shutdown", async () => {
    const runtimeDir = await makeTempDirectory();
    const port = await reservePort();
    const child = spawn("bun", ["run", "src/relay-daemon.ts"], {
      cwd: root,
      env: {
        ...process.env,
        LAZY_FIGMA_RUNTIME_DIR: runtimeDir,
        LAZY_FIGMA_RELAY_PORT: String(port),
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    children.push(child);
    const store = createRelayRuntimeStore({ runtimeDir });
    await waitUntil(async () => (await store.readState().catch(() => null)) !== null);
    const state = (await store.readState())!;
    expect(state.pid).toBe(child.pid);

    const headers = {
      authorization: `Bearer ${state.controlToken}`,
      "content-type": "application/json",
    };
    await fetch(`http://127.0.0.1:${port}/control/presence`, {
      method: "POST",
      headers,
      body: JSON.stringify({ clientId: "daemon-test-client" }),
    });
    const shutdown = await fetch(`http://127.0.0.1:${port}/control/shutdown`, {
      method: "POST",
      headers,
      body: JSON.stringify({ clientId: "daemon-test-client", force: true }),
    });
    expect(shutdown.status).toBe(200);
    expect(await shutdown.json()).toEqual({ status: "shutting_down" });

    await once(child, "exit");
    await waitUntil(async () => (await store.readState()) === null);
    await expect(fetch(`http://127.0.0.1:${port}/healthz`)).rejects.toThrow();
  }, 20_000);

  test("honors startup idle shutdown while state publication is pending", async () => {
    const runtimeDir = await makeTempDirectory();
    let markPublicationPending!: () => void;
    let releasePublication!: () => void;
    let markShutdownDeferred!: () => void;
    const publicationPending = new Promise<void>((resolve) => {
      markPublicationPending = resolve;
    });
    const publicationGate = new Promise<void>((resolve) => {
      releasePublication = resolve;
    });
    const shutdownDeferred = new Promise<void>((resolve) => {
      markShutdownDeferred = resolve;
    });
    const startPromise = startRelayDaemon({
      runtimeDir,
      port: 0,
      startupShutdownGraceMs: 100,
      beforeStatePublication: async () => {
        markPublicationPending();
        await publicationGate;
      },
      onDeferredShutdownRequest: () => markShutdownDeferred(),
    });
    let daemon: Awaited<ReturnType<typeof startRelayDaemon>> | null = null;

    try {
      expect(
        await Promise.race([
          publicationPending.then(() => "pending"),
          Bun.sleep(2_000).then(() => "not_gated"),
        ])
      ).toBe("pending");
      expect(
        await Promise.race([
          shutdownDeferred.then(() => "deferred"),
          Bun.sleep(5_000).then(() => "not_deferred"),
        ])
      ).toBe("deferred");
      releasePublication();
      daemon = await startPromise;
      const store = createRelayRuntimeStore({ runtimeDir });

      await daemon.finished;
      expect(await store.readState()).toBeNull();
      await expect(
        fetch(`http://127.0.0.1:${daemon.port}/healthz`)
      ).rejects.toThrow();
    } finally {
      releasePublication();
      daemon ??= await startPromise;
      await daemon.shutdown("test");
    }
  }, 15_000);
});
