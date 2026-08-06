#!/usr/bin/env bun
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/relay-daemon.ts
var relay_daemon_exports = {};
__export(relay_daemon_exports, {
  startRelayDaemon: () => startRelayDaemon
});
module.exports = __toCommonJS(relay_daemon_exports);
var import_node_crypto3 = require("crypto");
var import_promises2 = require("fs/promises");

// src/mcp_server/channel-security.ts
var MAX_TRANSPORT_PAYLOAD_BYTES = 14 * 1024 * 1024;
var CHANNEL_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
function isValidChannelName(value) {
  return typeof value === "string" && CHANNEL_PATTERN.test(value);
}
function maskChannel(channel) {
  if (channel.length <= 6) return "***";
  return `${channel.slice(0, 4)}\u2026${channel.slice(-2)}`;
}

// src/relay-contract.ts
var RELAY_SERVICE_ID = "lazy-figma-mcp-relay";
var MANAGED_RELAY_PROTOCOL_VERSION = 2;
var MANAGED_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
function asRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Managed relay message must be an object.");
  }
  return value;
}
function parsePresenceRequest(value) {
  const parsed = asRecord(value);
  return {
    type: "presence",
    clientId: requireManagedId(parsed.clientId, "clientId")
  };
}
function parseAcquireRequest(value) {
  const parsed = asRecord(value);
  const requestedChannel = parsed.requestedChannel === void 0 ? void 0 : requireChannel(parsed.requestedChannel);
  return {
    clientId: requireManagedId(parsed.clientId, "clientId"),
    ...requestedChannel ? { requestedChannel } : {}
  };
}
function parseReleaseRequest(value) {
  const parsed = asRecord(value);
  return {
    clientId: requireManagedId(parsed.clientId, "clientId"),
    leaseId: requireManagedId(parsed.leaseId, "leaseId")
  };
}
function parseShutdownRequest(value) {
  const parsed = asRecord(value);
  if (parsed.force !== void 0 && typeof parsed.force !== "boolean") {
    throw new Error("force must be a boolean.");
  }
  return {
    clientId: requireManagedId(parsed.clientId, "clientId"),
    force: parsed.force === true
  };
}
function readJson(raw) {
  const text = typeof raw === "string" ? raw : raw instanceof ArrayBuffer ? Buffer.from(raw).toString("utf8") : Buffer.from(raw).toString("utf8");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Managed relay message must be valid JSON.");
  }
}
function isValidManagedId(value) {
  return typeof value === "string" && MANAGED_ID_PATTERN.test(value);
}
function requireManagedId(value, field) {
  if (!isValidManagedId(value)) {
    throw new Error(`${field} must be 8-128 URL-safe characters.`);
  }
  return value;
}
function requireChannel(value) {
  if (!isValidChannelName(value)) {
    throw new Error(
      "channel must be 8-64 characters using letters, numbers, _ or -."
    );
  }
  return value;
}
function parseManagedEnvelope(raw) {
  const parsed = asRecord(readJson(raw));
  if (parsed.type === "register") {
    if (parsed.role !== "figma-plugin") {
      throw new Error("role must be figma-plugin for registration.");
    }
    if (parsed.protocolVersion !== MANAGED_RELAY_PROTOCOL_VERSION) {
      throw new Error("protocolVersion must be 2.");
    }
    return {
      type: "register",
      role: "figma-plugin",
      protocolVersion: MANAGED_RELAY_PROTOCOL_VERSION,
      instanceId: requireManagedId(parsed.instanceId, "instanceId"),
      channel: requireChannel(parsed.channel)
    };
  }
  if (parsed.type === "join" && parsed.role === "mcp") {
    return {
      type: "join",
      role: "mcp",
      channel: requireChannel(parsed.channel),
      leaseId: requireManagedId(parsed.leaseId, "leaseId"),
      ...parsed.id === void 0 ? {} : { id: requireManagedId(parsed.id, "id") }
    };
  }
  if (parsed.type === "presence") {
    return {
      type: "presence",
      clientId: requireManagedId(parsed.clientId, "clientId")
    };
  }
  if (parsed.type === "join") {
    throw new Error("role must be mcp for a managed join.");
  }
  throw new Error("Unsupported managed relay message type.");
}
function toPublicRelayStatus(status) {
  return {
    running: status.running,
    protocolVersion: status.protocolVersion,
    presenceCount: status.presenceCount,
    pluginConnected: status.pluginConnected,
    pluginConflict: status.pluginConflict,
    leaseActive: status.leaseActive
  };
}

// src/socket-security.ts
var DEFAULT_RELAY_HOST = "127.0.0.1";
var DEFAULT_RELAY_PORT = 3055;
var MAX_RELAY_PAYLOAD_BYTES = MAX_TRANSPORT_PAYLOAD_BYTES;
var MAX_CHANNEL_CLIENTS = 2;
var LOOPBACK_HOSTS = /* @__PURE__ */ new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
function parsePort(value) {
  if (!value) return DEFAULT_RELAY_PORT;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid relay port: ${value}`);
  }
  return port;
}
function getRelayConfig(env = process.env) {
  const hostname = env.FIGMA_MCP_HOST || DEFAULT_RELAY_HOST;
  if (!LOOPBACK_HOSTS.has(hostname) && env.FIGMA_MCP_ALLOW_REMOTE !== "1") {
    throw new Error(
      "Non-loopback relay binding requires FIGMA_MCP_ALLOW_REMOTE=1."
    );
  }
  return {
    hostname,
    port: parsePort(env.FIGMA_MCP_PORT || env.PORT),
    maxPayloadLength: MAX_RELAY_PAYLOAD_BYTES
  };
}
function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function readText(raw) {
  if (typeof raw === "string") return raw;
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString("utf8");
  return Buffer.from(raw).toString("utf8");
}
function validateId(value, label) {
  if (typeof value !== "string" || value.length < 1 || value.length > 128) {
    throw new Error(`${label} must be a string between 1 and 128 characters.`);
  }
}
function parseRelayEnvelope(raw) {
  let parsed;
  try {
    parsed = JSON.parse(readText(raw));
  } catch {
    throw new Error("Relay message must be valid JSON.");
  }
  if (!isRecord(parsed)) {
    throw new Error("Relay message must be an object.");
  }
  const type = parsed.type;
  if (type === "register") {
    return parseManagedEnvelope(readText(raw));
  }
  if (type === "join" && parsed.role !== void 0) {
    if (parsed.role !== "mcp") {
      throw new Error("Unsupported managed relay role.");
    }
    return parseManagedEnvelope(readText(raw));
  }
  if (type !== "join" && type !== "message" && type !== "progress_update") {
    throw new Error("Unsupported relay message type.");
  }
  if (!isValidChannelName(parsed.channel)) {
    throw new Error(
      "Channel must be 8-64 characters using letters, numbers, _ or -."
    );
  }
  if (parsed.id !== void 0) validateId(parsed.id, "Envelope id");
  if (type === "join") {
    return {
      type,
      channel: parsed.channel,
      id: parsed.id
    };
  }
  if (!isRecord(parsed.message)) {
    throw new Error("Relay message type requires a message object.");
  }
  validateId(parsed.message.id, "Message id");
  if (type === "message") {
    if (parsed.message.command !== void 0) {
      validateId(parsed.message.command, "Command");
      if (parsed.message.params !== void 0 && !isRecord(parsed.message.params)) {
        throw new Error("Command params must be an object.");
      }
    } else if (!("result" in parsed.message) && !("error" in parsed.message)) {
      throw new Error("Message must contain a command, result, or error.");
    }
  }
  return {
    type,
    channel: parsed.channel,
    id: parsed.id,
    message: parsed.message
  };
}
function summarizeRelayEnvelope(envelope) {
  const message = "message" in envelope ? envelope.message : void 0;
  const command = message && typeof message.command === "string" ? message.command : void 0;
  const id = message && typeof message.id === "string" ? message.id : "id" in envelope ? envelope.id : void 0;
  const resultKind = message ? "error" in message ? "error" : "result" in message ? "result" : command ? "command" : "message" : envelope.type;
  return [
    `type=${envelope.type}`,
    `channel=${maskChannel(envelope.channel)}`,
    id ? `id=${id}` : null,
    command ? `command=${command}` : null,
    `kind=${resultKind}`
  ].filter(Boolean).join(" ");
}

// src/relay-runtime.ts
var import_node_crypto = require("crypto");
var import_promises = require("fs/promises");
var import_node_os = require("os");
var import_node_path = require("path");
var STARTUP_LOCK_STALE_MS = 5e3;
function isMissingFile(error) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
function isExistingFile(error) {
  return error instanceof Error && "code" in error && error.code === "EEXIST";
}
function defaultIsProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}
function requirePositiveInteger(value, field) {
  if (!Number.isInteger(value) || Number(value) <= 0) {
    throw new Error(`Invalid relay runtime state: ${field}.`);
  }
  return Number(value);
}
function parseRuntimeState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid relay runtime state: expected an object.");
  }
  const record = value;
  if (record.protocolVersion !== MANAGED_RELAY_PROTOCOL_VERSION) {
    throw new Error("Invalid relay runtime state: protocolVersion.");
  }
  if (!isValidManagedId(record.instanceNonce)) {
    throw new Error("Invalid relay runtime state: instanceNonce.");
  }
  if (!isValidManagedId(record.controlToken)) {
    throw new Error("Invalid relay runtime state: controlToken.");
  }
  if (typeof record.startedAt !== "string" || Number.isNaN(Date.parse(record.startedAt))) {
    throw new Error("Invalid relay runtime state: startedAt.");
  }
  return {
    protocolVersion: MANAGED_RELAY_PROTOCOL_VERSION,
    pid: requirePositiveInteger(record.pid, "pid"),
    port: requirePositiveInteger(record.port, "port"),
    instanceNonce: record.instanceNonce,
    controlToken: record.controlToken,
    startedAt: record.startedAt
  };
}
function parseRuntimeStateText(text) {
  try {
    return parseRuntimeState(JSON.parse(text));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Invalid relay")) {
      throw error;
    }
    throw new Error("Invalid relay runtime state: malformed JSON.");
  }
}
function parseStartupLock(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid startup lock.");
  }
  const record = value;
  if (!isValidManagedId(record.clientId) || !isValidManagedId(record.nonce)) {
    throw new Error("Invalid startup lock owner.");
  }
  if (!Number.isInteger(record.pid) || Number(record.pid) <= 0 || typeof record.createdAt !== "number" || !Number.isFinite(record.createdAt)) {
    throw new Error("Invalid startup lock metadata.");
  }
  return {
    pid: Number(record.pid),
    clientId: record.clientId,
    nonce: record.nonce,
    createdAt: record.createdAt
  };
}
function getRelayRuntimePaths(env = process.env, platform = process.platform) {
  const pathApi = platform === "win32" ? import_node_path.win32 : import_node_path.posix;
  let directory;
  if (env.LAZY_FIGMA_RUNTIME_DIR) {
    directory = pathApi.normalize(env.LAZY_FIGMA_RUNTIME_DIR);
  } else if (platform === "win32") {
    if (!env.LOCALAPPDATA) {
      throw new Error("LOCALAPPDATA is required for the relay runtime.");
    }
    directory = pathApi.join(
      env.LOCALAPPDATA,
      "LazyFigmaMCP",
      "runtime"
    );
  } else {
    const base = env.XDG_RUNTIME_DIR || (0, import_node_os.tmpdir)();
    const userSuffix = typeof process.getuid === "function" ? String(process.getuid()) : "user";
    directory = pathApi.join(base, `lazy-figma-mcp-${userSuffix}`, "runtime");
  }
  return {
    directory,
    stateFile: pathApi.join(directory, "relay.json"),
    lockFile: pathApi.join(directory, "relay.lock"),
    logFile: pathApi.join(directory, "relay.log")
  };
}
function createRelayRuntimeStore(options = {}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const paths = options.runtimeDir ? getRelayRuntimePaths(
    { ...env, LAZY_FIGMA_RUNTIME_DIR: options.runtimeDir },
    platform
  ) : getRelayRuntimePaths(env, platform);
  const now = options.now ?? Date.now;
  const isProcessAlive = options.isProcessAlive ?? defaultIsProcessAlive;
  const beforeStateRemoval = options.beforeStateRemoval;
  const beforeStartupLockPublish = options.beforeStartupLockPublish;
  async function ensureDirectory() {
    await (0, import_promises.mkdir)(paths.directory, { recursive: true, mode: 448 });
  }
  async function readState() {
    let text;
    try {
      text = await (0, import_promises.readFile)(paths.stateFile, "utf8");
    } catch (error) {
      if (isMissingFile(error)) return null;
      throw error;
    }
    return parseRuntimeStateText(text);
  }
  async function writeState(state) {
    const validated = parseRuntimeState(state);
    await ensureDirectory();
    const tempFile = (0, import_node_path.join)(
      paths.directory,
      `relay.json.${process.pid}.${(0, import_node_crypto.randomBytes)(8).toString("hex")}.tmp`
    );
    const handle = await (0, import_promises.open)(tempFile, "wx", 384);
    try {
      await handle.writeFile(`${JSON.stringify(validated, null, 2)}
`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await (0, import_promises.rename)(tempFile, paths.stateFile);
    } catch (error) {
      await (0, import_promises.unlink)(tempFile).catch(() => void 0);
      throw error;
    }
  }
  async function removeStateIfOwned(instanceNonce) {
    const quarantine = (0, import_node_path.join)(
      paths.directory,
      `relay.json.${process.pid}.${(0, import_node_crypto.randomBytes)(8).toString("hex")}.removing`
    );
    try {
      await (0, import_promises.rename)(paths.stateFile, quarantine);
    } catch (error) {
      if (isMissingFile(error)) return false;
      throw error;
    }
    const restoreQuarantine = async () => {
      try {
        await (0, import_promises.link)(quarantine, paths.stateFile);
      } catch (error) {
        if (!isExistingFile(error)) throw error;
      } finally {
        await (0, import_promises.unlink)(quarantine).catch((error) => {
          if (!isMissingFile(error)) throw error;
        });
      }
    };
    let current;
    try {
      current = parseRuntimeStateText(await (0, import_promises.readFile)(quarantine, "utf8"));
    } catch (error) {
      await restoreQuarantine();
      throw error;
    }
    if (current.instanceNonce !== instanceNonce) {
      await restoreQuarantine();
      return false;
    }
    try {
      await beforeStateRemoval?.();
    } catch (error) {
      await restoreQuarantine();
      throw error;
    }
    await (0, import_promises.unlink)(quarantine).catch((error) => {
      if (!isMissingFile(error)) throw error;
    });
    return true;
  }
  async function readLock() {
    try {
      return parseStartupLock(
        JSON.parse(await (0, import_promises.readFile)(paths.lockFile, "utf8"))
      );
    } catch (error) {
      if (isMissingFile(error)) return null;
      throw error;
    }
  }
  async function removeLockIfOwned(owner) {
    const current = await readLock().catch(() => null);
    if (!current || current.clientId !== owner.clientId || current.nonce !== owner.nonce) {
      return false;
    }
    await (0, import_promises.unlink)(paths.lockFile).catch((error) => {
      if (!isMissingFile(error)) throw error;
    });
    return true;
  }
  async function tryAcquireStartupLock(owner, allowStaleReclaim = true) {
    requirePositiveInteger(owner.pid, "lock pid");
    if (!isValidManagedId(owner.clientId) || !isValidManagedId(owner.nonce)) {
      throw new Error("Invalid startup lock owner.");
    }
    await ensureDirectory();
    const record = { ...owner, createdAt: now() };
    const tempFile = (0, import_node_path.join)(
      paths.directory,
      `relay.lock.${process.pid}.${(0, import_node_crypto.randomBytes)(8).toString("hex")}.tmp`
    );
    const handle = await (0, import_promises.open)(tempFile, "wx", 384);
    try {
      await handle.writeFile(`${JSON.stringify(record)}
`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    let published = false;
    try {
      await beforeStartupLockPublish?.();
      try {
        await (0, import_promises.link)(tempFile, paths.lockFile);
        published = true;
      } catch (error) {
        if (!isExistingFile(error)) throw error;
      }
    } finally {
      await (0, import_promises.unlink)(tempFile).catch(async (error) => {
        if (isMissingFile(error)) return;
        if (published) await removeLockIfOwned(record);
        throw error;
      });
    }
    if (published) {
      return {
        acquired: true,
        release: async () => {
          await removeLockIfOwned(record);
        }
      };
    }
    let existing = null;
    try {
      existing = await readLock();
    } catch {
      return { acquired: false, owner: null };
    }
    if (allowStaleReclaim && existing && now() - existing.createdAt >= STARTUP_LOCK_STALE_MS && !isProcessAlive(existing.pid)) {
      if (await removeLockIfOwned(existing)) {
        return await tryAcquireStartupLock(owner, false);
      }
    }
    return { acquired: false, owner: existing };
  }
  return {
    paths,
    ensureDirectory,
    readState,
    writeState,
    removeStateIfOwned,
    tryAcquireStartupLock
  };
}

// src/socket.ts
var import_node_crypto2 = require("crypto");
var DEFAULT_MAX_CONNECTIONS = 8;
var DEFAULT_MAX_CHANNELS = 4;
var DEFAULT_MAX_MESSAGES_PER_WINDOW = 120;
var DEFAULT_MESSAGE_WINDOW_MS = 1e4;
var DEFAULT_PRESENCE_TTL_MS = 9e4;
var DEFAULT_RESERVATION_TTL_MS = 15e3;
var DEFAULT_SHUTDOWN_GRACE_MS = 5e3;
var DEFAULT_STARTUP_SHUTDOWN_GRACE_MS = 3e4;
var DEFAULT_PLUGIN_CONFLICT_TTL_MS = 1e4;
var MAX_CONTROL_BODY_BYTES = 16 * 1024;
function sendJson(ws, value) {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(value));
}
function sendError(ws, message, id, code) {
  sendJson(ws, { type: "error", message, id, ...code ? { code } : {} });
}
function jsonResponse(value, status = 200) {
  return Response.json(value, {
    status,
    headers: { "cache-control": "no-store" }
  });
}
function isLoopbackAddress(address) {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}
function hasBearerToken(request, token) {
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return actual.length === expected.length && (0, import_node_crypto2.timingSafeEqual)(actual, expected);
}
async function readControlBody(request) {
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
function isAddressInUse(error) {
  return error instanceof Error && ("code" in error && error.code === "EADDRINUSE" || error.message.includes("address already in use") || error.message.includes("EADDRINUSE"));
}
function startRelayServer(options = {}) {
  const envConfig = getRelayConfig();
  const config = {
    hostname: options.hostname ?? envConfig.hostname,
    port: options.port ?? envConfig.port,
    maxPayloadLength: options.maxPayloadLength ?? envConfig.maxPayloadLength
  };
  const logger = options.logger ?? console;
  const managed = options.managed;
  const maxConnections = options.maxConnections ?? DEFAULT_MAX_CONNECTIONS;
  const maxChannels = options.maxChannels ?? DEFAULT_MAX_CHANNELS;
  const maxMessagesPerWindow = options.maxMessagesPerWindow ?? DEFAULT_MAX_MESSAGES_PER_WINDOW;
  const messageWindowMs = options.messageWindowMs ?? DEFAULT_MESSAGE_WINDOW_MS;
  const presenceTtlMs = managed?.presenceTtlMs ?? DEFAULT_PRESENCE_TTL_MS;
  const reservationTtlMs = managed?.reservationTtlMs ?? DEFAULT_RESERVATION_TTL_MS;
  const shutdownGraceMs = managed?.shutdownGraceMs ?? DEFAULT_SHUTDOWN_GRACE_MS;
  const startupShutdownGraceMs = managed?.startupShutdownGraceMs ?? DEFAULT_STARTUP_SHUTDOWN_GRACE_MS;
  const pluginConflictTtlMs = managed?.pluginConflictTtlMs ?? DEFAULT_PLUGIN_CONFLICT_TTL_MS;
  const activeClients = /* @__PURE__ */ new Set();
  const channels = /* @__PURE__ */ new Map();
  const presences = /* @__PURE__ */ new Map();
  let activePlugin = null;
  let activeLease = null;
  let pluginConflictUntil = 0;
  let idleShutdownCalled = false;
  let shutdownGraceTimer = null;
  let presenceSweepTimer = null;
  function getLiveLease(now = Date.now()) {
    if (activeLease?.state === "reserved" && activeLease.expiresAt <= now) {
      activeLease = null;
    }
    return activeLease;
  }
  function cancelIdleShutdown() {
    if (!shutdownGraceTimer) return;
    clearTimeout(shutdownGraceTimer);
    shutdownGraceTimer = null;
  }
  function scheduleIdleShutdown(delayMs = shutdownGraceMs) {
    if (!managed || presences.size !== 0 || idleShutdownCalled || shutdownGraceTimer) {
      return;
    }
    shutdownGraceTimer = setTimeout(() => {
      shutdownGraceTimer = null;
      if (presences.size !== 0 || idleShutdownCalled) return;
      idleShutdownCalled = true;
      void managed.onIdleShutdown();
    }, delayMs);
  }
  function registerPresence(clientId) {
    presences.set(clientId, Date.now());
    cancelIdleShutdown();
  }
  function deletePresence(clientId) {
    const removed = presences.delete(clientId);
    if (presences.size === 0) scheduleIdleShutdown();
    return removed;
  }
  function sweepPresences() {
    const now = Date.now();
    for (const [clientId, lastSeenAt] of presences) {
      if (now - lastSeenAt >= presenceTtlMs) presences.delete(clientId);
    }
    getLiveLease(now);
    if (presences.size === 0) scheduleIdleShutdown();
  }
  if (managed) {
    const sweepEveryMs = Math.max(10, Math.min(1e3, presenceTtlMs / 3));
    presenceSweepTimer = setInterval(sweepPresences, sweepEveryMs);
  }
  function exceedsMessageRate(ws) {
    const now = Date.now();
    if (now - ws.data.messageWindowStartedAt >= messageWindowMs) {
      ws.data.messageWindowStartedAt = now;
      ws.data.messageCount = 0;
    }
    ws.data.messageCount += 1;
    return ws.data.messageCount > maxMessagesPerWindow;
  }
  function getOrCreateChannel(channelName) {
    let clients = channels.get(channelName);
    if (!clients) {
      if (channels.size >= maxChannels) return null;
      clients = /* @__PURE__ */ new Set();
      channels.set(channelName, clients);
    }
    return clients;
  }
  function removeClient(ws, notifyPeers) {
    if (activePlugin?.socket === ws) {
      activePlugin = null;
      pluginConflictUntil = 0;
      const lease = getLiveLease();
      if (lease?.state === "bound") {
        sendError(
          lease.socket,
          "The Figma plugin disconnected.",
          void 0,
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
          message: "A peer has left the channel"
        });
      }
    }
    if (clients.size === 0) channels.delete(channelName);
  }
  function handlePluginRegistration(ws, envelope) {
    if (activePlugin && activePlugin.socket !== ws) {
      pluginConflictUntil = Date.now() + pluginConflictTtlMs;
      sendError(
        ws,
        "Only one Figma plugin may be connected.",
        void 0,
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
      connectedAt: Date.now()
    };
    logger.log(
      `Plugin registered ${summarizeRelayEnvelope(envelope)} clients=${clients.size}`
    );
    sendJson(ws, {
      type: "system",
      code: "plugin_registered",
      message: "Figma plugin registered"
    });
  }
  function handleManagedJoin(ws, envelope) {
    const lease = getLiveLease();
    if (!managed || !activePlugin || lease?.state !== "reserved" || lease.channel !== envelope.channel || lease.leaseId !== envelope.leaseId) {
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
      socket: ws
    };
    sendJson(ws, {
      type: "system",
      code: "managed_joined",
      message: "Managed Figma connection established",
      ...envelope.id ? { id: envelope.id } : {}
    });
  }
  function handleLegacyJoin(ws, envelope) {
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
      channel: channelName
    });
    sendJson(ws, {
      type: "system",
      message: {
        id: envelope.id,
        result: `Connected to channel: ${channelName}`
      },
      channel: channelName
    });
    for (const client of clients) {
      if (client === ws) continue;
      sendJson(client, {
        type: "system",
        message: "A peer has joined the channel",
        channel: channelName
      });
    }
  }
  function forwardEnvelope(ws, envelope) {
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
          channel: envelope.channel
        });
      }
    }
    const summary = summarizeRelayEnvelope(envelope);
    if (broadcastCount === 0) logger.warn(`No peer available for ${summary}`);
    else logger.log(`Forwarded ${summary} peers=${broadcastCount}`);
  }
  async function handleControlRequest(request, server2, url) {
    if (!managed) return new Response("Not found", { status: 404 });
    const requestAddress = server2.requestIP(request)?.address;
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
          leaseActive: getLiveLease() !== null
        })
      );
    }
    try {
      if (request.method === "POST" && url.pathname === "/control/presence") {
        const { clientId } = parsePresenceRequest(await readControlBody(request));
        registerPresence(clientId);
        return jsonResponse({ status: "registered" });
      }
      if (request.method === "DELETE" && url.pathname.startsWith("/control/presence/")) {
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
        if (!activePlugin || requestedChannel !== void 0 && activePlugin.channel !== requestedChannel) {
          return jsonResponse({ status: "plugin_not_connected" }, 409);
        }
        if (getLiveLease()) {
          return jsonResponse({ status: "plugin_busy" }, 409);
        }
        const leaseId = (0, import_node_crypto2.randomBytes)(16).toString("base64url");
        const expiresAt = Date.now() + reservationTtlMs;
        activeLease = {
          state: "reserved",
          clientId,
          channel: activePlugin.channel,
          leaseId,
          expiresAt
        };
        return jsonResponse({
          status: "acquired",
          channel: activePlugin.channel,
          leaseId,
          expiresAt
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
          lease.socket.close(1e3, "Lease released");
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
          message: error instanceof Error ? error.message : "Invalid request."
        },
        400
      );
    }
    return new Response("Not found", { status: 404 });
  }
  const server = Bun.serve({
    hostname: config.hostname,
    port: config.port,
    async fetch(request, bunServer) {
      const url = new URL(request.url);
      if (managed && request.method === "GET" && url.pathname === "/healthz") {
        return jsonResponse({
          service: RELAY_SERVICE_ID,
          protocolVersion: MANAGED_RELAY_PROTOCOL_VERSION,
          instanceNonce: managed.instanceNonce,
          ready: true
        });
      }
      if (url.pathname.startsWith("/control/")) {
        return await handleControlRequest(request, bunServer, url);
      }
      if (url.pathname !== "/") {
        return new Response("Not found", { status: 404 });
      }
      const isWebSocket = request.headers.get("upgrade")?.toLowerCase() === "websocket";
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
          messageCount: 0
        }
      });
      return upgraded ? void 0 : new Response("WebSocket upgrade failed", { status: 400 });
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
          message: "Please register or join a channel"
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
          const message = error instanceof Error ? error.message : "Invalid relay message.";
          logger.warn(`Rejected relay message: ${message}`);
          sendError(
            ws,
            message,
            void 0,
            message.includes("protocolVersion") ? "protocol_mismatch" : void 0
          );
        }
      },
      close(ws) {
        activeClients.delete(ws);
        removeClient(ws, true);
        logger.log("Relay client disconnected");
      }
    }
  });
  scheduleIdleShutdown(startupShutdownGraceMs);
  async function waitForListenerRelease(signal, timeoutMs = 2e3) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() <= deadline) {
      if (signal.aborted) return;
      try {
        const probe = Bun.serve({
          hostname: config.hostname,
          port: server.port,
          fetch: () => new Response("relay shutdown probe")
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
    async close(closeActiveConnections = true) {
      cancelIdleShutdown();
      if (presenceSweepTimer) {
        clearInterval(presenceSweepTimer);
        presenceSweepTimer = null;
      }
      const probeController = new AbortController();
      const stopOutcome = server.stop(closeActiveConnections).then(() => "stop");
      const probeOutcome = waitForListenerRelease(probeController.signal).then(
        () => "probe"
      );
      const winner = await Promise.race([stopOutcome, probeOutcome]);
      probeController.abort();
      if (winner === "stop") await probeOutcome;
    },
    getChannelClientCount(channelName) {
      return channels.get(channelName)?.size ?? 0;
    }
  };
}
var isSocketEntry = /(?:^|[\\/])socket\.(?:ts|js|cjs)$/i.test(
  process.argv[1] ?? ""
);
if (isSocketEntry) {
  const { server, config } = startRelayServer();
  console.log(
    `WebSocket relay running on ws://${config.hostname}:${server.port}`
  );
}

// src/relay-daemon.ts
function randomSecret(byteLength) {
  return (0, import_node_crypto3.randomBytes)(byteLength).toString("base64url");
}
function readPositiveInteger(value, fallback) {
  if (value === void 0) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`Invalid relay daemon numeric setting: ${value}`);
  }
  return parsed;
}
function readOptionalDuration(value) {
  if (value === void 0) return void 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid relay daemon duration: ${value}`);
  }
  return parsed;
}
async function startRelayDaemon(options = {}) {
  const runtime = createRelayRuntimeStore(options);
  await runtime.ensureDirectory();
  const instanceNonce = randomSecret(16);
  const controlToken = randomSecret(32);
  let logQueue = Promise.resolve();
  function log(level, message) {
    const safeMessage = message.split(controlToken).join("[redacted]").split(instanceNonce).join("[redacted]");
    const line = `${(/* @__PURE__ */ new Date()).toISOString()} [${level}] ${safeMessage}
`;
    logQueue = logQueue.then(() => (0, import_promises2.appendFile)(runtime.paths.logFile, line, { mode: 384 })).catch(() => void 0);
  }
  const logger = {
    log: (message) => log("INFO", message),
    warn: (message) => log("WARN", message),
    error: (message) => log("ERROR", message)
  };
  let resolveFinished;
  const finished = new Promise((resolve) => {
    resolveFinished = resolve;
  });
  let shutdownPromise = null;
  let shutdownImpl = null;
  let pendingShutdownReason = null;
  function requestShutdown(reason) {
    if (shutdownImpl) return shutdownImpl(reason);
    pendingShutdownReason ??= reason;
    options.onDeferredShutdownRequest?.(reason);
  }
  const relay = startRelayServer({
    hostname: DEFAULT_RELAY_HOST,
    port: options.port ?? DEFAULT_RELAY_PORT,
    logger,
    managed: {
      instanceNonce,
      controlToken,
      presenceTtlMs: options.presenceTtlMs,
      reservationTtlMs: options.reservationTtlMs,
      shutdownGraceMs: options.shutdownGraceMs,
      startupShutdownGraceMs: options.startupShutdownGraceMs,
      onIdleShutdown: () => requestShutdown("last_presence_gone"),
      onControlShutdown: (reason) => requestShutdown(reason)
    }
  });
  const state = {
    protocolVersion: 2,
    pid: process.pid,
    port: relay.server.port,
    instanceNonce,
    controlToken,
    startedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  try {
    await options.beforeStatePublication?.();
    await runtime.writeState(state);
  } catch (error) {
    await relay.close(true);
    throw error;
  }
  log("INFO", `Relay daemon started pid=${process.pid} port=${state.port}`);
  shutdownImpl = async (reason) => {
    if (shutdownPromise) return await shutdownPromise;
    shutdownPromise = (async () => {
      log("INFO", `Relay daemon stopping reason=${reason}`);
      await relay.close(true);
      await runtime.removeStateIfOwned(instanceNonce);
      log("INFO", "Relay daemon stopped");
      await logQueue;
      resolveFinished();
    })();
    return await shutdownPromise;
  };
  if (pendingShutdownReason) {
    const reason = pendingShutdownReason;
    pendingShutdownReason = null;
    void shutdownImpl(reason);
  }
  return {
    port: state.port,
    instanceNonce,
    finished,
    shutdown: (reason) => shutdownImpl(reason)
  };
}
async function main() {
  const env = process.env;
  const daemon = await startRelayDaemon({
    runtimeDir: env.LAZY_FIGMA_RUNTIME_DIR,
    port: readPositiveInteger(
      env.LAZY_FIGMA_RELAY_PORT ?? env.FIGMA_MCP_PORT,
      DEFAULT_RELAY_PORT
    ),
    presenceTtlMs: readOptionalDuration(
      env.LAZY_FIGMA_PRESENCE_TTL_MS
    ),
    reservationTtlMs: readOptionalDuration(
      env.LAZY_FIGMA_RESERVATION_TTL_MS
    ),
    shutdownGraceMs: readOptionalDuration(
      env.LAZY_FIGMA_SHUTDOWN_GRACE_MS
    )
  });
  let stopping = false;
  const handleSignal = (signal) => {
    if (stopping) return;
    stopping = true;
    void daemon.shutdown(signal).catch((error) => {
      process.stderr.write(
        `[ERROR] Relay daemon shutdown failed: ${error instanceof Error ? error.message : String(error)}
`
      );
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", () => handleSignal("SIGINT"));
  process.once("SIGTERM", () => handleSignal("SIGTERM"));
  await daemon.finished;
}
var isRelayDaemonEntry = /(?:^|[\\/])relay-daemon\.(?:ts|js|cjs)$/i.test(
  process.argv[1] ?? ""
);
if (isRelayDaemonEntry) {
  main().catch((error) => {
    process.stderr.write(
      `[ERROR] Relay daemon failed: ${error instanceof Error ? error.message : String(error)}
`
    );
    process.exit(1);
  });
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  startRelayDaemon
});
//# sourceMappingURL=relay-daemon.cjs.map