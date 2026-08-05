import { afterEach, describe, expect, test } from "bun:test";
import WebSocket from "ws";
import { startRelayServer } from "../src/socket";

const sockets: WebSocket[] = [];
const servers: Array<{ stop(closeActiveConnections?: boolean): void }> = [];
const silentLogger = { log() {}, warn() {}, error() {} };

function connect(port: number): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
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
    }, 2000);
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

async function join(socket: WebSocket, channel: string, id: string) {
  const response = waitForJson(
    socket,
    (value) => value.message?.id === id && value.message?.result
  );
  socket.send(JSON.stringify({ type: "join", channel, id }));
  return await response;
}

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.terminate();
  for (const server of servers.splice(0)) server.stop(true);
});

describe("secured WebSocket relay", () => {
  test("limits a channel to the MCP server and one Figma plugin", async () => {
    const relay = startRelayServer({
      hostname: "127.0.0.1",
      port: 0,
      logger: silentLogger,
    });
    servers.push(relay.server);
    const first = await connect(relay.server.port);
    const second = await connect(relay.server.port);
    const third = await connect(relay.server.port);

    await join(first, "channel01", "join-1");
    await join(second, "channel01", "join-2");

    const rejection = waitForJson(third, (value) => value.type === "error");
    third.send(
      JSON.stringify({ type: "join", channel: "channel01", id: "join-3" })
    );

    expect((await rejection).message).toContain("maximum number");
    expect(relay.getChannelClientCount("channel01")).toBe(2);
  });

  test("forwards commands between the two joined peers", async () => {
    const relay = startRelayServer({
      hostname: "127.0.0.1",
      port: 0,
      logger: silentLogger,
    });
    servers.push(relay.server);
    const sender = await connect(relay.server.port);
    const receiver = await connect(relay.server.port);
    await join(sender, "channel02", "join-a");
    await join(receiver, "channel02", "join-b");

    const forwarded = waitForJson(
      receiver,
      (value) => value.type === "broadcast" && value.message?.id === "req-1"
    );
    sender.send(
      JSON.stringify({
        type: "message",
        channel: "channel02",
        message: {
          id: "req-1",
          command: "get_document_info",
          params: {},
        },
      })
    );

    expect((await forwarded).message.command).toBe("get_document_info");
  });

  test("forwards progress updates without wrapping them as commands", async () => {
    const relay = startRelayServer({
      hostname: "127.0.0.1",
      port: 0,
      logger: silentLogger,
    });
    servers.push(relay.server);
    const sender = await connect(relay.server.port);
    const receiver = await connect(relay.server.port);
    await join(sender, "channel08", "join-a");
    await join(receiver, "channel08", "join-b");

    const forwarded = waitForJson(
      receiver,
      (value) =>
        value.type === "progress_update" && value.id === "req-progress"
    );
    sender.send(
      JSON.stringify({
        id: "req-progress",
        type: "progress_update",
        channel: "channel08",
        message: {
          id: "req-progress",
          type: "progress_update",
          data: {
            commandType: "scan_text_nodes",
            progress: 50,
          },
        },
      })
    );

    expect((await forwarded).message.data.progress).toBe(50);
  });

  test("prevents one connection from joining a second channel", async () => {
    const relay = startRelayServer({
      hostname: "127.0.0.1",
      port: 0,
      logger: silentLogger,
    });
    servers.push(relay.server);
    const socket = await connect(relay.server.port);
    await join(socket, "channel03", "join-a");

    const rejection = waitForJson(socket, (value) => value.type === "error");
    socket.send(
      JSON.stringify({ type: "join", channel: "channel04", id: "join-b" })
    );

    expect((await rejection).message).toContain("only join one channel");
    expect(relay.getChannelClientCount("channel03")).toBe(1);
    expect(relay.getChannelClientCount("channel04")).toBe(0);
  });

  test("limits the number of active channels", async () => {
    const relay = startRelayServer({
      hostname: "127.0.0.1",
      port: 0,
      logger: silentLogger,
      maxChannels: 1,
    });
    servers.push(relay.server);
    const first = await connect(relay.server.port);
    const second = await connect(relay.server.port);
    await join(first, "channel05", "join-a");

    const rejection = waitForJson(second, (value) => value.type === "error");
    second.send(
      JSON.stringify({ type: "join", channel: "channel06", id: "join-b" })
    );

    expect((await rejection).message).toContain("channel limit");
  });

  test("rate limits abusive clients", async () => {
    const relay = startRelayServer({
      hostname: "127.0.0.1",
      port: 0,
      logger: silentLogger,
      maxMessagesPerWindow: 2,
      messageWindowMs: 10000,
    });
    servers.push(relay.server);
    const socket = await connect(relay.server.port);
    await join(socket, "channel07", "join-a");

    const rejection = waitForJson(socket, (value) => value.type === "error");
    for (let index = 0; index < 3; index += 1) {
      socket.send(
        JSON.stringify({
          type: "message",
          channel: "channel07",
          message: {
            id: `req-${index}`,
            command: "get_document_info",
            params: {},
          },
        })
      );
    }

    expect((await rejection).message).toContain("rate limit");
  });
});
