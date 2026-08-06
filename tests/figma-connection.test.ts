import { afterEach, describe, expect, test } from "bun:test";
import WebSocket from "ws";
import { FigmaConnection } from "../src/mcp_server/figma-connection";
import { startRelayServer } from "../src/socket";

const controlToken =
  "token_0123456789abcdef0123456789abcdef0123456789abcdef";
const instanceNonce = "nonce_0123456789abcdef0123456789abcdef";
const channel = "channel_12345678";
const clientId = "mcp-client-a";
const sockets: WebSocket[] = [];
const cleanups: Array<() => void | Promise<void>> = [];
const silentRelayLogger = { log() {}, warn() {}, error() {} };

function waitForJson(
  socket: WebSocket,
  predicate: (value: any) => boolean
): Promise<any> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("message", onMessage);
      reject(new Error("Timed out waiting for relay message"));
    }, 1_000);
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

async function setupManagedRelay() {
  const relay = startRelayServer({
    hostname: "127.0.0.1",
    port: 0,
    logger: silentRelayLogger,
    managed: {
      controlToken,
      instanceNonce,
      shutdownGraceMs: 1_000,
      onIdleShutdown() {},
    },
  });
  cleanups.push(() => relay.close(true));
  const plugin = new WebSocket(`ws://127.0.0.1:${relay.server.port}`);
  sockets.push(plugin);
  await new Promise<void>((resolve, reject) => {
    plugin.once("open", () => resolve());
    plugin.once("error", reject);
  });
  const registered = waitForJson(
    plugin,
    (value) => value.code === "plugin_registered"
  );
  plugin.send(
    JSON.stringify({
      type: "register",
      role: "figma-plugin",
      protocolVersion: 2,
      instanceId: "plugin-550e8400-e29b-41d4-a716-446655440000",
      channel,
    })
  );
  await registered;

  const headers = {
    authorization: `Bearer ${controlToken}`,
    "content-type": "application/json",
  };
  await fetch(`http://127.0.0.1:${relay.server.port}/control/presence`, {
    method: "POST",
    headers,
    body: JSON.stringify({ clientId }),
  });
  const acquired = await fetch(
    `http://127.0.0.1:${relay.server.port}/control/acquire`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ clientId }),
    }
  ).then((response) => response.json());

  return { relay, plugin, acquired };
}

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("managed Figma data connection", () => {
  test("joins with an internal lease and resolves a real plugin command roundtrip", async () => {
    const { relay, plugin, acquired } = await setupManagedRelay();
    const releaseCalls: string[] = [];
    const logs: string[] = [];
    const connection = new FigmaConnection({
      logger: {
        info: (message) => logs.push(message),
        warn: (message) => logs.push(message),
        error: (message) => logs.push(message),
      },
    });
    cleanups.push(() => connection.disconnect());

    await connection.connectManaged(
      {
        port: relay.server.port,
        channel: acquired.channel,
        leaseId: acquired.leaseId,
      },
      async (leaseId) => {
        releaseCalls.push(leaseId);
      }
    );

    const command = waitForJson(
      plugin,
      (value) =>
        value.type === "broadcast" &&
        value.message?.command === "get_document_info"
    );
    const resultPromise = connection.sendCommand("get_document_info", {});
    const request = await command;
    expect(request.message.params.commandId).toBe(request.message.id);
    plugin.send(
      JSON.stringify({
        type: "message",
        channel,
        message: {
          id: request.message.id,
          result: {
            name: "Cover",
            currentPage: { id: "1:1", name: "Cover" },
            pages: [{ id: "1:1", name: "Cover", isCurrent: true }],
          },
        },
      })
    );

    await expect(resultPromise).resolves.toMatchObject({ name: "Cover" });
    expect(JSON.stringify(logs)).not.toContain(acquired.channel);
    expect(JSON.stringify(logs)).not.toContain(acquired.leaseId);

    await connection.disconnect();
    expect(releaseCalls).toEqual([acquired.leaseId]);
  });

  test("rejects pending commands immediately when the plugin disconnects", async () => {
    const { relay, plugin, acquired } = await setupManagedRelay();
    const releaseCalls: string[] = [];
    const connection = new FigmaConnection({
      logger: { info() {}, warn() {}, error() {} },
    });
    cleanups.push(() => connection.disconnect());
    await connection.connectManaged(
      {
        port: relay.server.port,
        channel: acquired.channel,
        leaseId: acquired.leaseId,
      },
      async (leaseId) => {
        releaseCalls.push(leaseId);
      }
    );

    const command = waitForJson(
      plugin,
      (value) => value.type === "broadcast" && value.message?.id
    );
    const pending = connection.sendCommand("get_selection", {});
    await command;
    plugin.close();

    await expect(
      Promise.race([
        pending,
        Bun.sleep(250).then(() => {
          throw new Error("pending command was not rejected promptly");
        }),
      ])
    ).rejects.toThrow(/plugin disconnected|connection closed/i);
    await Bun.sleep(20);
    expect(releaseCalls).toEqual([acquired.leaseId]);
    await expect(connection.sendCommand("get_selection", {})).rejects.toThrow(
      "not connected"
    );
  });

  test("ignores a delayed close from an obsolete socket generation", async () => {
    const released: string[] = [];
    const connection = new FigmaConnection({
      logger: { info() {}, warn() {}, error() {} },
    });
    const staleSocket = { readyState: WebSocket.CLOSED } as WebSocket;
    const currentSocket = {
      readyState: WebSocket.OPEN,
      close() {},
    } as unknown as WebSocket;
    const internal = connection as any;
    internal.socket = currentSocket;
    internal.channel = "current_channel_1234";
    internal.leaseId = "current_lease_123456";
    internal.releaseLease = async (leaseId: string) => {
      released.push(leaseId);
    };
    internal.ready = true;

    internal.handleClose(staleSocket);
    await Bun.sleep(0);

    expect(connection.isConnected()).toBe(true);
    expect(released).toEqual([]);
    await connection.disconnect();
    expect(released).toEqual(["current_lease_123456"]);
  });

  test("ignores a delayed message from an obsolete socket generation", () => {
    const connection = new FigmaConnection({
      logger: { info() {}, warn() {}, error() {} },
    });
    const staleSocket = { readyState: WebSocket.CLOSED } as WebSocket;
    const currentSocket = { readyState: WebSocket.OPEN } as WebSocket;
    const internal = connection as any;
    let rejected = false;
    const timeout = setTimeout(() => undefined, 10_000);
    timeout.unref?.();
    internal.socket = currentSocket;
    internal.pending.set("pending-request", {
      resolve() {},
      reject() {
        rejected = true;
      },
      timeout,
    });

    internal.handleMessage(
      Buffer.from(
        JSON.stringify({ type: "error", code: "plugin_disconnected" })
      ),
      staleSocket
    );

    expect(rejected).toBe(false);
    expect(internal.pending.has("pending-request")).toBe(true);
    clearTimeout(timeout);
    internal.pending.clear();
  });
});
