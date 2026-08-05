#!/usr/bin/env bun

import type { Server, ServerWebSocket } from "bun";
import {
  getRelayConfig,
  MAX_CHANNEL_CLIENTS,
  parseRelayEnvelope,
  summarizeRelayEnvelope,
  type RelayConfig,
  type RelayEnvelope,
} from "./socket-security";

type RelaySocketData = {
  channel: string | null;
  messageWindowStartedAt: number;
  messageCount: number;
};

type RelayLogger = Pick<Console, "log" | "warn" | "error">;

const DEFAULT_MAX_CONNECTIONS = 8;
const DEFAULT_MAX_CHANNELS = 4;
const DEFAULT_MAX_MESSAGES_PER_WINDOW = 120;
const DEFAULT_MESSAGE_WINDOW_MS = 10000;

export interface RelayServerOptions {
  hostname?: string;
  port?: number;
  maxPayloadLength?: number;
  maxConnections?: number;
  maxChannels?: number;
  maxMessagesPerWindow?: number;
  messageWindowMs?: number;
  logger?: RelayLogger;
}

function sendJson(ws: ServerWebSocket<RelaySocketData>, value: unknown): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(value));
}

function sendError(
  ws: ServerWebSocket<RelaySocketData>,
  message: string,
  id?: string
): void {
  sendJson(ws, { type: "error", message, id });
}

export function startRelayServer(options: RelayServerOptions = {}) {
  const envConfig = getRelayConfig();
  const config: RelayConfig = {
    hostname: options.hostname ?? envConfig.hostname,
    port: options.port ?? envConfig.port,
    maxPayloadLength:
      options.maxPayloadLength ?? envConfig.maxPayloadLength,
  };
  const logger = options.logger ?? console;
  const maxConnections = options.maxConnections ?? DEFAULT_MAX_CONNECTIONS;
  const maxChannels = options.maxChannels ?? DEFAULT_MAX_CHANNELS;
  const maxMessagesPerWindow =
    options.maxMessagesPerWindow ?? DEFAULT_MAX_MESSAGES_PER_WINDOW;
  const messageWindowMs = options.messageWindowMs ?? DEFAULT_MESSAGE_WINDOW_MS;
  const activeClients = new Set<ServerWebSocket<RelaySocketData>>();
  const channels = new Map<
    string,
    Set<ServerWebSocket<RelaySocketData>>
  >();

  function exceedsMessageRate(ws: ServerWebSocket<RelaySocketData>): boolean {
    const now = Date.now();
    if (now - ws.data.messageWindowStartedAt >= messageWindowMs) {
      ws.data.messageWindowStartedAt = now;
      ws.data.messageCount = 0;
    }
    ws.data.messageCount += 1;
    return ws.data.messageCount > maxMessagesPerWindow;
  }

  function removeClient(
    ws: ServerWebSocket<RelaySocketData>,
    notifyPeers: boolean
  ): void {
    const channelName = ws.data.channel;
    if (!channelName) return;

    const clients = channels.get(channelName);
    if (!clients) {
      ws.data.channel = null;
      return;
    }

    clients.delete(ws);
    ws.data.channel = null;

    if (notifyPeers) {
      for (const client of clients) {
        sendJson(client, {
          type: "system",
          message: "A peer has left the channel",
          channel: channelName,
        });
      }
    }

    if (clients.size === 0) channels.delete(channelName);
  }

  function handleJoin(
    ws: ServerWebSocket<RelaySocketData>,
    envelope: RelayEnvelope
  ): void {
    const channelName = envelope.channel;
    if (ws.data.channel && ws.data.channel !== channelName) {
      sendError(ws, "A client may only join one channel per connection.");
      return;
    }

    let clients = channels.get(channelName);
    if (!clients) {
      if (channels.size >= maxChannels) {
        sendError(ws, "Relay channel limit reached.", envelope.id);
        return;
      }
      clients = new Set();
      channels.set(channelName, clients);
    }

    if (!clients.has(ws) && clients.size >= MAX_CHANNEL_CLIENTS) {
      sendError(ws, "Channel already has the maximum number of clients.");
      return;
    }

    clients.add(ws);
    ws.data.channel = channelName;

    logger.log(
      `Client joined ${summarizeRelayEnvelope(envelope)} clients=${clients.size}`
    );
    sendJson(ws, {
      type: "system",
      message: `Joined channel: ${channelName}`,
      channel: channelName,
    });
    sendJson(ws, {
      type: "system",
      message: {
        id: envelope.id,
        result: `Connected to channel: ${channelName}`,
      },
      channel: channelName,
    });

    for (const client of clients) {
      if (client === ws) continue;
      sendJson(client, {
        type: "system",
        message: "A peer has joined the channel",
        channel: channelName,
      });
    }
  }

  function forwardEnvelope(
    ws: ServerWebSocket<RelaySocketData>,
    envelope: RelayEnvelope
  ): void {
    if (ws.data.channel !== envelope.channel) {
      sendError(ws, "You must join the requested channel first.", envelope.id);
      return;
    }

    const clients = channels.get(envelope.channel);
    if (!clients || !clients.has(ws)) {
      sendError(ws, "You must join the channel first.", envelope.id);
      return;
    }

    let broadcastCount = 0;
    for (const client of clients) {
      if (client === ws || client.readyState !== WebSocket.OPEN) continue;
      broadcastCount += 1;
      if (envelope.type === "progress_update") {
        sendJson(client, envelope);
      } else {
        sendJson(client, {
          type: "broadcast",
          message: envelope.message,
          sender: "peer",
          channel: envelope.channel,
        });
      }
    }

    const summary = summarizeRelayEnvelope(envelope);
    if (broadcastCount === 0) {
      logger.warn(`No peer available for ${summary}`);
    } else {
      logger.log(`Forwarded ${summary} peers=${broadcastCount}`);
    }
  }

  const server = Bun.serve<RelaySocketData>({
    hostname: config.hostname,
    port: config.port,
    fetch(req: Request, bunServer: Server<RelaySocketData>) {
      const url = new URL(req.url);
      if (url.pathname !== "/") {
        return new Response("Not found", { status: 404 });
      }

      const isWebSocket =
        req.headers.get("upgrade")?.toLowerCase() === "websocket";
      if (!isWebSocket) {
        return new Response("WebSocket relay running", { status: 200 });
      }
      if (activeClients.size >= maxConnections) {
        return new Response("Relay connection limit reached", { status: 503 });
      }

      const upgraded = bunServer.upgrade(req, {
        data: {
          channel: null,
          messageWindowStartedAt: Date.now(),
          messageCount: 0,
        },
      });
      return upgraded
        ? undefined
        : new Response("WebSocket upgrade failed", { status: 400 });
    },
    websocket: {
      maxPayloadLength: config.maxPayloadLength,
      backpressureLimit: 1024 * 1024,
      closeOnBackpressureLimit: true,
      idleTimeout: 120,
      open(ws) {
        activeClients.add(ws);
        logger.log("New relay client connected");
        sendJson(ws, {
          type: "system",
          message: "Please join a channel to start chatting",
        });
      },
      message(ws, rawMessage) {
        if (exceedsMessageRate(ws)) {
          sendError(ws, "Relay message rate limit exceeded.");
          ws.close(1008, "Rate limit exceeded");
          return;
        }
        try {
          const envelope = parseRelayEnvelope(rawMessage);
          if (envelope.type === "join") {
            handleJoin(ws, envelope);
          } else {
            forwardEnvelope(ws, envelope);
          }
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "Invalid relay message.";
          logger.warn(`Rejected relay message: ${message}`);
          sendError(ws, message);
        }
      },
      close(ws) {
        activeClients.delete(ws);
        removeClient(ws, true);
        logger.log("Relay client disconnected");
      },
      error(ws, error) {
        activeClients.delete(ws);
        removeClient(ws, true);
        logger.error(`Relay client error: ${error.message}`);
      },
    },
  });

  return {
    server,
    config,
    getChannelClientCount(channel: string): number {
      return channels.get(channel)?.size ?? 0;
    },
  };
}

if (import.meta.main) {
  const { server, config } = startRelayServer();
  console.log(
    `WebSocket relay running on ws://${config.hostname}:${server.port}`
  );
}
