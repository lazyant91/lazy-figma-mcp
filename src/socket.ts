#!/usr/bin/env bun

import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Server, ServerWebSocket } from "bun";
import {
  MANAGED_RELAY_PROTOCOL_VERSION,
  parseAcquireRequest,
  parsePresenceRequest,
  parseReleaseRequest,
  parseShutdownRequest,
  RELAY_SERVICE_ID,
  toPublicRelayStatus,
  type ManagedMcpJoin,
  type PluginRegistration,
} from "./relay-contract.js";
import {
  getRelayConfig,
  isValidChannelName,
  MAX_CHANNEL_CLIENTS,
  parseRelayEnvelope,
  summarizeRelayEnvelope,
  type LegacyRelayEnvelope,
  type RelayConfig,
  type RelayEnvelope,
} from "./socket-security.js";

type RelayRole = "unregistered" | "figma-plugin" | "mcp" | "legacy";

type RelaySocketData = {
  channel: string | null;
  role: RelayRole;
  boundLeaseId: string | null;
  messageWindowStartedAt: number;
  messageCount: number;
};

type RelayLogger = Pick<Console, "log" | "warn" | "error">;

type ActivePlugin = {
  instanceId: string;
  channel: string;
  socket: ServerWebSocket<RelaySocketData>;
  connectedAt: number;
};

type LeaseState =
  | {
      state: "reserved";
      clientId: string;
      channel: string;
      leaseId: string;
      expiresAt: number;
    }
  | {
      state: "bound";
      clientId: string;
      channel: string;
      leaseId: string;
      socket: ServerWebSocket<RelaySocketData>;
    };

const DEFAULT_MAX_CONNECTIONS = 8;
const DEFAULT_MAX_CHANNELS = 4;
const DEFAULT_MAX_MESSAGES_PER_WINDOW = 120;
const DEFAULT_MESSAGE_WINDOW_MS = 10000;
const DEFAULT_PRESENCE_TTL_MS = 90_000;
const DEFAULT_RESERVATION_TTL_MS = 15_000;
const DEFAULT_SHUTDOWN_GRACE_MS = 5_000;
const DEFAULT_STARTUP_SHUTDOWN_GRACE_MS = 30_000;
const DEFAULT_PLUGIN_CONFLICT_TTL_MS = 10_000;
const MAX_CONTROL_BODY_BYTES = 16 * 1024;

export interface ManagedRelayOptions {
  instanceNonce: string;
  controlToken: string;
  presenceTtlMs?: number;
  reservationTtlMs?: number;
  shutdownGraceMs?: number;
  /** @internal Allows deterministic tests of orphaned startup cleanup. */
  startupShutdownGraceMs?: number;
  pluginConflictTtlMs?: number;
  onIdleShutdown(): void | Promise<void>;
  onControlShutdown?(reason: "explicit" | "forced"): void | Promise<void>;
}

export interface RelayServerOptions {
  hostname?: string;
  port?: number;
  maxPayloadLength?: number;
  maxConnections?: number;
  maxChannels?: number;
  maxMessagesPerWindow?: number;
  messageWindowMs?: number;
  logger?: RelayLogger;
  managed?: ManagedRelayOptions;
}

function sendJson(ws: ServerWebSocket<RelaySocketData>, value: unknown): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(value));
}

function sendError(
  ws: ServerWebSocket<RelaySocketData>,
  message: string,
  id?: string,
  code?: string
): void {
  sendJson(ws, { type: "error", message, id, ...(code ? { code } : {}) });
}

function jsonResponse(value: unknown, status = 200): Response {
  return Response.json(value, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function isLoopbackAddress(address: string | undefined): boolean {
  return (
    address === "127.0.0.1" ||
    address === "::1" ||
    address === "::ffff:127.0.0.1"
  );
}

function hasBearerToken(request: Request, token: string): boolean {
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function readControlBody(request: Request): Promise<unknown> {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (declaredLength > MAX_CONTROL_BODY_BYTES) {
    throw new Error("Control request body is too large.");
  }
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > MAX_CONTROL_BODY_BYTES) {
    throw new Error("Control request body is too large.");
  }
  try {
    return JSON.parse(text || "{}");
  } catch {
    throw new Error("Control request body must be valid JSON.");
  }
}

function isAddressInUse(error: unknown): boolean {
  return (
    error instanceof Error &&
    (("code" in error &&
      (error as NodeJS.ErrnoException).code === "EADDRINUSE") ||
      error.message.includes("address already in use") ||
      error.message.includes("EADDRINUSE"))
  );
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
  const managed = options.managed;
  const maxConnections = options.maxConnections ?? DEFAULT_MAX_CONNECTIONS;
  const maxChannels = options.maxChannels ?? DEFAULT_MAX_CHANNELS;
  const maxMessagesPerWindow =
    options.maxMessagesPerWindow ?? DEFAULT_MAX_MESSAGES_PER_WINDOW;
  const messageWindowMs = options.messageWindowMs ?? DEFAULT_MESSAGE_WINDOW_MS;
  const presenceTtlMs = managed?.presenceTtlMs ?? DEFAULT_PRESENCE_TTL_MS;
  const reservationTtlMs =
    managed?.reservationTtlMs ?? DEFAULT_RESERVATION_TTL_MS;
  const shutdownGraceMs =
    managed?.shutdownGraceMs ?? DEFAULT_SHUTDOWN_GRACE_MS;
  const startupShutdownGraceMs =
    managed?.startupShutdownGraceMs ?? DEFAULT_STARTUP_SHUTDOWN_GRACE_MS;
  const pluginConflictTtlMs =
    managed?.pluginConflictTtlMs ?? DEFAULT_PLUGIN_CONFLICT_TTL_MS;
  const activeClients = new Set<ServerWebSocket<RelaySocketData>>();
  const channels = new Map<
    string,
    Set<ServerWebSocket<RelaySocketData>>
  >();
  const presences = new Map<string, number>();
  let activePlugin: ActivePlugin | null = null;
  let activeLease: LeaseState | null = null;
  let pluginConflictUntil = 0;
  let idleShutdownCalled = false;
  let shutdownGraceTimer: ReturnType<typeof setTimeout> | null = null;
  let presenceSweepTimer: ReturnType<typeof setInterval> | null = null;

  function getLiveLease(now = Date.now()): LeaseState | null {
    if (activeLease?.state === "reserved" && activeLease.expiresAt <= now) {
      activeLease = null;
    }
    return activeLease;
  }

  function cancelIdleShutdown(): void {
    if (!shutdownGraceTimer) return;
    clearTimeout(shutdownGraceTimer);
    shutdownGraceTimer = null;
  }

  function scheduleIdleShutdown(delayMs = shutdownGraceMs): void {
    if (
      !managed ||
      presences.size !== 0 ||
      idleShutdownCalled ||
      shutdownGraceTimer
    ) {
      return;
    }
    shutdownGraceTimer = setTimeout(() => {
      shutdownGraceTimer = null;
      if (presences.size !== 0 || idleShutdownCalled) return;
      idleShutdownCalled = true;
      void managed.onIdleShutdown();
    }, delayMs);
  }

  function registerPresence(clientId: string): void {
    presences.set(clientId, Date.now());
    cancelIdleShutdown();
  }

  function deletePresence(clientId: string): boolean {
    const removed = presences.delete(clientId);
    if (presences.size === 0) scheduleIdleShutdown();
    return removed;
  }

  function sweepPresences(): void {
    const now = Date.now();
    for (const [clientId, lastSeenAt] of presences) {
      if (now - lastSeenAt >= presenceTtlMs) presences.delete(clientId);
    }
    getLiveLease(now);
    if (presences.size === 0) scheduleIdleShutdown();
  }

  if (managed) {
    const sweepEveryMs = Math.max(10, Math.min(1_000, presenceTtlMs / 3));
    presenceSweepTimer = setInterval(sweepPresences, sweepEveryMs);
  }

  function exceedsMessageRate(ws: ServerWebSocket<RelaySocketData>): boolean {
    const now = Date.now();
    if (now - ws.data.messageWindowStartedAt >= messageWindowMs) {
      ws.data.messageWindowStartedAt = now;
      ws.data.messageCount = 0;
    }
    ws.data.messageCount += 1;
    return ws.data.messageCount > maxMessagesPerWindow;
  }

  function getOrCreateChannel(
    channelName: string
  ): Set<ServerWebSocket<RelaySocketData>> | null {
    let clients = channels.get(channelName);
    if (!clients) {
      if (channels.size >= maxChannels) return null;
      clients = new Set();
      channels.set(channelName, clients);
    }
    return clients;
  }

  function removeClient(
    ws: ServerWebSocket<RelaySocketData>,
    notifyPeers: boolean
  ): void {
    if (activePlugin?.socket === ws) {
      activePlugin = null;
      pluginConflictUntil = 0;
      const lease = getLiveLease();
      if (lease?.state === "bound") {
        sendError(
          lease.socket,
          "The Figma plugin disconnected.",
          undefined,
          "plugin_disconnected"
        );
        lease.socket.close(1012, "Figma plugin disconnected");
      }
      activeLease = null;
    } else if (activeLease?.state === "bound" && activeLease.socket === ws) {
      activeLease = null;
    }

    const channelName = ws.data.channel;
    if (!channelName) return;
    const clients = channels.get(channelName);
    if (!clients) {
      ws.data.channel = null;
      return;
    }
    clients.delete(ws);
    ws.data.channel = null;
    ws.data.boundLeaseId = null;
    ws.data.role = "unregistered";

    if (notifyPeers) {
      for (const client of clients) {
        sendJson(client, {
          type: "system",
          code: "peer_disconnected",
          message: "A peer has left the channel",
        });
      }
    }
    if (clients.size === 0) channels.delete(channelName);
  }

  function handlePluginRegistration(
    ws: ServerWebSocket<RelaySocketData>,
    envelope: PluginRegistration
  ): void {
    if (activePlugin && activePlugin.socket !== ws) {
      pluginConflictUntil = Date.now() + pluginConflictTtlMs;
      sendError(
        ws,
        "Only one Figma plugin may be connected.",
        undefined,
        "plugin_conflict"
      );
      ws.close(1008, "Only one Figma plugin is supported");
      return;
    }
    if (ws.data.channel && ws.data.channel !== envelope.channel) {
      sendError(ws, "A client may only register one channel.");
      return;
    }
    const clients = getOrCreateChannel(envelope.channel);
    if (!clients) {
      sendError(ws, "Relay channel limit reached.");
      return;
    }
    clients.add(ws);
    ws.data.channel = envelope.channel;
    ws.data.role = "figma-plugin";
    activePlugin = {
      instanceId: envelope.instanceId,
      channel: envelope.channel,
      socket: ws,
      connectedAt: Date.now(),
    };
    logger.log(
      `Plugin registered ${summarizeRelayEnvelope(envelope)} clients=${clients.size}`
    );
    sendJson(ws, {
      type: "system",
      code: "plugin_registered",
      message: "Figma plugin registered",
    });
  }

  function handleManagedJoin(
    ws: ServerWebSocket<RelaySocketData>,
    envelope: ManagedMcpJoin
  ): void {
    const lease = getLiveLease();
    if (
      !managed ||
      !activePlugin ||
      lease?.state !== "reserved" ||
      lease.channel !== envelope.channel ||
      lease.leaseId !== envelope.leaseId
    ) {
      sendError(
        ws,
        "Managed join requires a valid reservation.",
        envelope.id,
        "invalid_lease"
      );
      return;
    }
    if (ws.data.channel && ws.data.channel !== envelope.channel) {
      sendError(ws, "A client may only join one channel per connection.");
      return;
    }
    const clients = channels.get(envelope.channel);
    if (!clients || !clients.has(activePlugin.socket)) {
      sendError(ws, "The Figma plugin is not connected.", envelope.id);
      activeLease = null;
      return;
    }
    if (!clients.has(ws) && clients.size >= MAX_CHANNEL_CLIENTS) {
      sendError(ws, "Channel already has the maximum number of clients.");
      return;
    }
    clients.add(ws);
    ws.data.channel = envelope.channel;
    ws.data.role = "mcp";
    ws.data.boundLeaseId = envelope.leaseId;
    activeLease = {
      state: "bound",
      clientId: lease.clientId,
      channel: lease.channel,
      leaseId: lease.leaseId,
      socket: ws,
    };
    sendJson(ws, {
      type: "system",
      code: "managed_joined",
      message: "Managed Figma connection established",
      ...(envelope.id ? { id: envelope.id } : {}),
    });
  }

  function handleLegacyJoin(
    ws: ServerWebSocket<RelaySocketData>,
    envelope: LegacyRelayEnvelope
  ): void {
    const channelName = envelope.channel;
    if (managed && activePlugin?.channel === channelName) {
      sendError(
        ws,
        "Managed plugin channels require an acquired lease.",
        envelope.id,
        "lease_required"
      );
      return;
    }
    if (ws.data.channel && ws.data.channel !== channelName) {
      sendError(ws, "A client may only join one channel per connection.");
      return;
    }
    const clients = getOrCreateChannel(channelName);
    if (!clients) {
      sendError(ws, "Relay channel limit reached.", envelope.id);
      return;
    }
    if (!clients.has(ws) && clients.size >= MAX_CHANNEL_CLIENTS) {
      sendError(ws, "Channel already has the maximum number of clients.");
      return;
    }
    clients.add(ws);
    ws.data.channel = channelName;
    ws.data.role = "legacy";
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
    envelope: LegacyRelayEnvelope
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
    if (broadcastCount === 0) logger.warn(`No peer available for ${summary}`);
    else logger.log(`Forwarded ${summary} peers=${broadcastCount}`);
  }

  async function handleControlRequest(
    request: Request,
    server: Server<RelaySocketData>,
    url: URL
  ): Promise<Response> {
    if (!managed) return new Response("Not found", { status: 404 });
    const requestAddress = server.requestIP(request)?.address;
    if (!isLoopbackAddress(requestAddress)) {
      return jsonResponse({ status: "forbidden" }, 403);
    }
    if (!hasBearerToken(request, managed.controlToken)) {
      return jsonResponse({ status: "unauthorized" }, 401);
    }

    if (request.method === "GET" && url.pathname === "/control/status") {
      return jsonResponse(
        toPublicRelayStatus({
          running: true,
          protocolVersion: MANAGED_RELAY_PROTOCOL_VERSION,
          presenceCount: presences.size,
          pluginConnected: activePlugin !== null,
          pluginConflict: pluginConflictUntil > Date.now(),
          leaseActive: getLiveLease() !== null,
        })
      );
    }

    try {
      if (request.method === "POST" && url.pathname === "/control/presence") {
        const { clientId } = parsePresenceRequest(await readControlBody(request));
        registerPresence(clientId);
        return jsonResponse({ status: "registered" });
      }

      if (
        request.method === "DELETE" &&
        url.pathname.startsWith("/control/presence/")
      ) {
        const clientId = decodeURIComponent(
          url.pathname.slice("/control/presence/".length)
        );
        const parsed = parsePresenceRequest({ clientId });
        deletePresence(parsed.clientId);
        return jsonResponse({ status: "removed" });
      }

      if (request.method === "POST" && url.pathname === "/control/acquire") {
        const { clientId, requestedChannel } = parseAcquireRequest(
          await readControlBody(request)
        );
        if (!presences.has(clientId)) {
          return jsonResponse({ status: "presence_required" }, 409);
        }
        if (pluginConflictUntil > Date.now()) {
          return jsonResponse({ status: "plugin_conflict" }, 409);
        }
        if (
          !activePlugin ||
          (requestedChannel !== undefined &&
            activePlugin.channel !== requestedChannel)
        ) {
          return jsonResponse({ status: "plugin_not_connected" }, 409);
        }
        if (getLiveLease()) {
          return jsonResponse({ status: "plugin_busy" }, 409);
        }
        const leaseId = randomBytes(16).toString("base64url");
        const expiresAt = Date.now() + reservationTtlMs;
        activeLease = {
          state: "reserved",
          clientId,
          channel: activePlugin.channel,
          leaseId,
          expiresAt,
        };
        return jsonResponse({
          status: "acquired",
          channel: activePlugin.channel,
          leaseId,
          expiresAt,
        });
      }

      if (request.method === "POST" && url.pathname === "/control/release") {
        const { clientId, leaseId } = parseReleaseRequest(
          await readControlBody(request)
        );
        const lease = getLiveLease();
        if (!lease) return jsonResponse({ status: "released" });
        if (lease.clientId !== clientId || lease.leaseId !== leaseId) {
          return jsonResponse({ status: "lease_owner_mismatch" }, 409);
        }
        if (lease.state === "bound") {
          lease.socket.close(1000, "Lease released");
        }
        activeLease = null;
        return jsonResponse({ status: "released" });
      }

      if (request.method === "POST" && url.pathname === "/control/shutdown") {
        const { clientId, force } = parseShutdownRequest(
          await readControlBody(request)
        );
        if (!presences.has(clientId)) {
          return jsonResponse({ status: "presence_required" }, 409);
        }
        if (!force && (presences.size !== 1 || getLiveLease() !== null)) {
          return jsonResponse({ status: "shutdown_refused" }, 409);
        }
        const reason = force ? "forced" : "explicit";
        setTimeout(() => void managed.onControlShutdown?.(reason), 0).unref?.();
        return jsonResponse({ status: "shutting_down" });
      }
    } catch (error) {
      return jsonResponse(
        {
          status: "invalid_request",
          message: error instanceof Error ? error.message : "Invalid request.",
        },
        400
      );
    }

    return new Response("Not found", { status: 404 });
  }

  const server = Bun.serve<RelaySocketData>({
    hostname: config.hostname,
    port: config.port,
    async fetch(request: Request, bunServer: Server<RelaySocketData>) {
      const url = new URL(request.url);
      if (managed && request.method === "GET" && url.pathname === "/healthz") {
        return jsonResponse({
          service: RELAY_SERVICE_ID,
          protocolVersion: MANAGED_RELAY_PROTOCOL_VERSION,
          instanceNonce: managed.instanceNonce,
          ready: true,
        });
      }
      if (url.pathname.startsWith("/control/")) {
        return await handleControlRequest(request, bunServer, url);
      }
      if (url.pathname !== "/") {
        return new Response("Not found", { status: 404 });
      }
      const isWebSocket =
        request.headers.get("upgrade")?.toLowerCase() === "websocket";
      if (!isWebSocket) {
        return new Response("WebSocket relay running", { status: 200 });
      }
      if (activeClients.size >= maxConnections) {
        return new Response("Relay connection limit reached", { status: 503 });
      }
      const upgraded = bunServer.upgrade(request, {
        data: {
          channel: null,
          role: "unregistered",
          boundLeaseId: null,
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
          message: "Please register or join a channel",
        });
      },
      message(ws, rawMessage) {
        if (exceedsMessageRate(ws)) {
          sendError(ws, "Relay message rate limit exceeded.");
          ws.close(1008, "Rate limit exceeded");
          return;
        }
        try {
          const envelope: RelayEnvelope = parseRelayEnvelope(rawMessage);
          if (envelope.type === "register") {
            handlePluginRegistration(ws, envelope);
          } else if (envelope.type === "join" && "role" in envelope) {
            handleManagedJoin(ws, envelope);
          } else if (envelope.type === "join") {
            handleLegacyJoin(ws, envelope);
          } else {
            forwardEnvelope(ws, envelope);
          }
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "Invalid relay message.";
          logger.warn(`Rejected relay message: ${message}`);
          sendError(
            ws,
            message,
            undefined,
            message.includes("protocolVersion")
              ? "protocol_mismatch"
              : undefined
          );
        }
      },
      close(ws) {
        activeClients.delete(ws);
        removeClient(ws, true);
        logger.log("Relay client disconnected");
      },
    },
  });

  scheduleIdleShutdown(startupShutdownGraceMs);

  async function waitForListenerRelease(
    signal: AbortSignal,
    timeoutMs = 2_000
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() <= deadline) {
      if (signal.aborted) return;
      try {
        const probe = Bun.serve({
          hostname: config.hostname,
          port: server.port,
          fetch: () => new Response("relay shutdown probe"),
        });
        await probe.stop(true);
        return;
      } catch (error) {
        if (!isAddressInUse(error)) throw error;
      }
      if (signal.aborted) return;
      await Bun.sleep(10);
    }
    throw new Error("Relay listener did not release its port during shutdown.");
  }

  return {
    server,
    config,
    async close(closeActiveConnections = true): Promise<void> {
      cancelIdleShutdown();
      if (presenceSweepTimer) {
        clearInterval(presenceSweepTimer);
        presenceSweepTimer = null;
      }
      // Bun 1.3.14 on Windows can release an upgraded WebSocket listener while
      // leaving stop(true) pending. Either completion proves the listener is gone.
      const probeController = new AbortController();
      const stopOutcome = server
        .stop(closeActiveConnections)
        .then(() => "stop" as const);
      const probeOutcome = waitForListenerRelease(probeController.signal).then(
        () => "probe" as const
      );
      const winner = await Promise.race([stopOutcome, probeOutcome]);
      probeController.abort();
      if (winner === "stop") await probeOutcome;
    },
    getChannelClientCount(channelName: string): number {
      return channels.get(channelName)?.size ?? 0;
    },
  };
}

const isSocketEntry = /(?:^|[\\/])socket\.(?:ts|js|cjs)$/i.test(
  process.argv[1] ?? ""
);

if (isSocketEntry) {
  const { server, config } = startRelayServer();
  console.log(
    `WebSocket relay running on ws://${config.hostname}:${server.port}`
  );
}
