import { afterEach, describe, expect, test } from "bun:test";
import WebSocket from "ws";
import { RELAY_SERVICE_ID } from "../src/relay-contract";
import { startRelayServer } from "../src/socket";

const controlToken =
  "token_0123456789abcdef0123456789abcdef0123456789abcdef";
const instanceNonce = "nonce_0123456789abcdef0123456789abcdef";
const channel = "channel_12345678";
const pluginInstanceId = "plugin-550e8400-e29b-41d4-a716-446655440000";
const clientA = "mcp-client-a";
const clientB = "mcp-client-b";
const silentLogger = { log() {}, warn() {}, error() {} };

const sockets: WebSocket[] = [];
const cleanups: Array<() => void | Promise<void>> = [];

type ManagedRelay = ReturnType<typeof startRelayServer>;

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 10_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await Bun.sleep(50);
  }
  throw new Error("Timed out waiting for relay lifecycle transition.");
}

function startManagedRelay(
  managedOverrides: Partial<NonNullable<Parameters<typeof startRelayServer>[0]["managed"]>> = {}
) {
  const idleShutdowns: string[] = [];
  const controlShutdowns: string[] = [];
  const relay = startRelayServer({
    hostname: "127.0.0.1",
    port: 0,
    logger: silentLogger,
    managed: {
      instanceNonce,
      controlToken,
      presenceTtlMs: 10_000,
      reservationTtlMs: 10_000,
      shutdownGraceMs: 1_000,
      startupShutdownGraceMs: 10_000,
      onIdleShutdown: () => idleShutdowns.push("idle"),
      onControlShutdown: (reason) => controlShutdowns.push(reason),
      ...managedOverrides,
    },
  });
  cleanups.push(() => relay.close(true));
  return { relay, idleShutdowns, controlShutdowns };
}

function relayUrl(relay: ManagedRelay, path: string): string {
  return `http://127.0.0.1:${relay.server.port}${path}`;
}

async function requestJson(
  relay: ManagedRelay,
  path: string,
  init: RequestInit = {},
  authenticated = true
): Promise<{ response: Response; body: any }> {
  const headers = new Headers(init.headers);
  if (authenticated) headers.set("authorization", `Bearer ${controlToken}`);
  if (init.body) headers.set("content-type", "application/json");
  const response = await fetch(relayUrl(relay, path), { ...init, headers });
  const text = await response.text();
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { response, body };
}

async function registerPresence(relay: ManagedRelay, clientId: string) {
  return await requestJson(relay, "/control/presence", {
    method: "POST",
    body: JSON.stringify({ clientId }),
  });
}

async function acquire(relay: ManagedRelay, clientId: string) {
  return await requestJson(relay, "/control/acquire", {
    method: "POST",
    body: JSON.stringify({ clientId }),
  });
}

function connect(relay: ManagedRelay): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${relay.server.port}`);
    sockets.push(socket);
    socket.once("open", () => resolve(socket));
    socket.once("error", reject);
  });
}

function waitForJson(
  socket: WebSocket,
  predicate: (value: any) => boolean
): Promise<any> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("message", onMessage);
      reject(new Error("Timed out waiting for relay message"));
    }, 500);
    function onMessage(raw: WebSocket.RawData) {
      const value = JSON.parse(raw.toString());
      if (!predicate(value)) return;
      clearTimeout(timeout);
      socket.off("message", onMessage);
      resolve(value);
    }
    socket.on("message", onMessage);
  });
}

async function registerPlugin(relay: ManagedRelay) {
  const plugin = await connect(relay);
  const registered = waitForJson(
    plugin,
    (value) => value.code === "plugin_registered"
  );
  plugin.send(
    JSON.stringify({
      type: "register",
      role: "figma-plugin",
      protocolVersion: 2,
      instanceId: pluginInstanceId,
      channel,
    })
  );
  await registered;
  return plugin;
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  for (const socket of sockets.splice(0)) socket.terminate();
});

describe("managed relay control API", () => {
  test("publishes v2 health while protecting secret-free status with bearer auth", async () => {
    const { relay } = startManagedRelay();

    const health = await requestJson(relay, "/healthz", {}, false);
    expect(health.response.status).toBe(200);
    expect(health.body).toEqual({
      service: RELAY_SERVICE_ID,
      protocolVersion: 2,
      instanceNonce,
      ready: true,
    });

    const unauthorized = await requestJson(
      relay,
      "/control/status",
      {},
      false
    );
    expect(unauthorized.response.status).toBe(401);

    const status = await requestJson(relay, "/control/status");
    expect(status.body).toEqual({
      running: true,
      protocolVersion: 2,
      presenceCount: 0,
      pluginConnected: false,
      pluginConflict: false,
      leaseActive: false,
    });
    expect(JSON.stringify(status.body)).not.toMatch(
      /token_|nonce_|channel|leaseId|instanceId/
    );
  });

  test("registers one plugin and rejects a second without replacing it", async () => {
    const { relay } = startManagedRelay();
    await registerPlugin(relay);
    const second = await connect(relay);
    const conflict = waitForJson(
      second,
      (value) => value.code === "plugin_conflict"
    );
    second.send(
      JSON.stringify({
        type: "register",
        role: "figma-plugin",
        protocolVersion: 2,
        instanceId: "plugin-650e8400-e29b-41d4-a716-446655440000",
        channel: "channel_87654321",
      })
    );

    expect(await conflict).toMatchObject({
      type: "error",
      code: "plugin_conflict",
    });
    const status = await requestJson(relay, "/control/status");
    expect(status.body).toMatchObject({
      pluginConnected: true,
      pluginConflict: true,
    });
  });

  test("reports plugin protocol mismatch with a stable error code", async () => {
    const { relay } = startManagedRelay();
    const plugin = await connect(relay);
    const rejection = waitForJson(plugin, (value) => value.type === "error");
    plugin.send(
      JSON.stringify({
        type: "register",
        role: "figma-plugin",
        protocolVersion: 1,
        instanceId: pluginInstanceId,
        channel,
      })
    );

    expect(await rejection).toMatchObject({
      type: "error",
      code: "protocol_mismatch",
    });
  });

  test("atomically acquires and binds one plugin lease", async () => {
    const { relay } = startManagedRelay();
    await registerPlugin(relay);
    await registerPresence(relay, clientA);
    await registerPresence(relay, clientB);

    const first = await acquire(relay, clientA);
    expect(first.response.status).toBe(200);
    expect(first.body).toMatchObject({ status: "acquired", channel });
    expect(first.body.leaseId).toMatch(/^[A-Za-z0-9_-]{8,128}$/);

    const second = await acquire(relay, clientB);
    expect(second.response.status).toBe(409);
    expect(second.body).toEqual({ status: "plugin_busy" });

    const mcp = await connect(relay);
    const joined = waitForJson(mcp, (value) => value.code === "managed_joined");
    mcp.send(
      JSON.stringify({
        type: "join",
        role: "mcp",
        channel: first.body.channel,
        leaseId: first.body.leaseId,
      })
    );
    expect(await joined).toMatchObject({ code: "managed_joined" });

    mcp.close();
    await new Promise<void>((resolve) => mcp.once("close", () => resolve()));
    const reacquired = await acquire(relay, clientB);
    expect(reacquired.response.status).toBe(200);
    expect(reacquired.body.status).toBe("acquired");
  });

  test("expires unused reservations and rejects invalid managed joins", async () => {
    const { relay } = startManagedRelay({ reservationTtlMs: 500 });
    await registerPlugin(relay);
    await registerPresence(relay, clientA);
    await registerPresence(relay, clientB);
    const reserved = await acquire(relay, clientA);

    const wrong = await connect(relay);
    const rejection = waitForJson(wrong, (value) => value.type === "error");
    wrong.send(
      JSON.stringify({
        type: "join",
        role: "mcp",
        channel,
        leaseId: "lease_wrong_0123456789abcdef",
      })
    );
    expect((await rejection).code).toBe("invalid_lease");

    await Bun.sleep(750);
    const afterExpiry = await acquire(relay, clientB);
    expect(afterExpiry.response.status).toBe(200);
    expect(afterExpiry.body.leaseId).not.toBe(reserved.body.leaseId);
  }, 15_000);

  test("cancels idle shutdown when a new presence arrives during grace", async () => {
    const { relay, idleShutdowns } = startManagedRelay({
      presenceTtlMs: 10_000,
      shutdownGraceMs: 5_000,
    });
    await registerPresence(relay, clientA);
    await requestJson(relay, `/control/presence/${clientA}`, {
      method: "DELETE",
    });
    await registerPresence(relay, clientB);
    await Bun.sleep(200);
    expect(idleShutdowns).toEqual([]);

    await requestJson(relay, `/control/presence/${clientB}`, {
      method: "DELETE",
    });
    await waitUntil(() => idleShutdowns.length === 1);
    expect(idleShutdowns).toEqual(["idle"]);
  }, 15_000);

  test("shuts down a managed relay that never receives presence", async () => {
    const { idleShutdowns } = startManagedRelay({
      shutdownGraceMs: 500,
      startupShutdownGraceMs: 500,
    });

    await waitUntil(() => idleShutdowns.length === 1);

    expect(idleShutdowns).toEqual(["idle"]);
  }, 10_000);

  test("expires the last presence even while a plugin is connected", async () => {
    const { relay, idleShutdowns } = startManagedRelay({
      presenceTtlMs: 500,
      shutdownGraceMs: 500,
    });
    await registerPlugin(relay);
    await registerPresence(relay, clientA);

    await waitUntil(() => idleShutdowns.length === 1);
    expect(idleShutdowns).toEqual(["idle"]);
  }, 10_000);

  test("allows only the sole live MCP to request non-forced shutdown", async () => {
    const { relay, controlShutdowns } = startManagedRelay();
    await registerPresence(relay, clientA);
    await registerPresence(relay, clientB);

    const refused = await requestJson(relay, "/control/shutdown", {
      method: "POST",
      body: JSON.stringify({ clientId: clientA, force: false }),
    });
    expect(refused.response.status).toBe(409);

    await requestJson(relay, `/control/presence/${clientB}`, {
      method: "DELETE",
    });
    const accepted = await requestJson(relay, "/control/shutdown", {
      method: "POST",
      body: JSON.stringify({ clientId: clientA, force: false }),
    });
    expect(accepted.body).toEqual({ status: "shutting_down" });
    await Bun.sleep(10);
    expect(controlShutdowns).toEqual(["explicit"]);
  });

  test("resolves close only after the listener releases its port", async () => {
    const relay = startRelayServer({
      hostname: "127.0.0.1",
      port: 0,
      logger: silentLogger,
    });
    const port = relay.server.port;
    const client = await connect(relay);

    const closeResult = relay.close(true);
    expect(closeResult).toBeInstanceOf(Promise);
    await closeResult;

    const replacement = Bun.serve({
      hostname: "127.0.0.1",
      port,
      fetch: () => new Response("replacement"),
    });
    await replacement.stop(true);
    client.terminate();
  });
});
