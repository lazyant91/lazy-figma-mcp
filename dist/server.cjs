#!/usr/bin/env node
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/mcp_server/server.ts
var import_mcp = require("@modelcontextprotocol/sdk/server/mcp.js");
var import_stdio = require("@modelcontextprotocol/sdk/server/stdio.js");
var import_zod4 = require("zod");

// src/mcp_server/page-contract.ts
var import_zod = require("zod");
var pageIdField = import_zod.z.string().min(1).describe("Figma page ID from get_document_info");
var pageIdsField = import_zod.z.array(pageIdField).min(1).optional().describe("Specific Figma page IDs to scan");
var documentInfoShape = {
  refresh: import_zod.z.boolean().optional().describe("Rebuild the page metadata index before returning it")
};
var pageIdShape = {
  pageId: pageIdField
};
var pageScopeShape = {
  pageId: pageIdField.optional().describe("Scan only this Figma page"),
  pageIds: pageIdsField
};
function assertExclusivePageScope(input) {
  if (input.pageId && Array.isArray(input.pageIds)) {
    throw new Error("pageId and pageIds cannot be used together");
  }
}

// src/mcp_server/security-contract.ts
var import_zod2 = require("zod");

// src/mcp_server/channel-security.ts
var MAX_TRANSPORT_PAYLOAD_BYTES = 14 * 1024 * 1024;
var CHANNEL_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
function isValidChannelName(value) {
  return typeof value === "string" && CHANNEL_PATTERN.test(value);
}

// src/mcp_server/security-contract.ts
var MCP_WEBSOCKET_MAX_PAYLOAD_BYTES = MAX_TRANSPORT_PAYLOAD_BYTES;
var channelField = import_zod2.z.string().refine(isValidChannelName, {
  message: "Channel must be 8-64 characters using letters, numbers, _ or -."
});
var channelShape = {
  channel: channelField
};

// src/mcp_server/image-security.ts
var import_promises = require("dns/promises");
var import_promises2 = require("fs/promises");
var import_node_net = require("net");
var import_node_path = require("path");
var MAX_IMAGE_BINARY_BYTES = 9 * 1024 * 1024;
var MAX_IMAGE_BASE64_CHARS = Math.ceil(MAX_IMAGE_BINARY_BYTES / 3) * 4 + 128;
var MAX_IMAGE_REDIRECTS = 3;
var IMAGE_FETCH_TIMEOUT_MS = 1e4;
var defaultResolver = async (hostname) => await (0, import_promises.lookup)(hostname, { all: true, verbatim: true });
function parseIpv4(address) {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map(Number);
  if (octets.some(
    (part, index) => !Number.isInteger(part) || part < 0 || part > 255 || String(part) !== String(Number(parts[index]))
  )) {
    return null;
  }
  return octets;
}
function isPrivateOrReservedIp(address) {
  const normalized = address.replace(/^\[|\]$/g, "").toLowerCase();
  const version = (0, import_node_net.isIP)(normalized);
  if (version === 4) {
    const octets = parseIpv4(normalized);
    if (!octets) return true;
    const [a, b] = octets;
    return a === 0 || a === 10 || a === 127 || a === 100 && b >= 64 && b <= 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 0 || a === 192 && b === 168 || a === 192 && b === 0 && octets[2] === 2 || a === 198 && (b === 18 || b === 19) || a === 198 && b === 51 && octets[2] === 100 || a === 203 && b === 0 && octets[2] === 113 || a >= 224;
  }
  if (version === 6) {
    if (normalized.includes("%")) return true;
    if (normalized === "::" || normalized === "::1") return true;
    if (normalized.startsWith("::ffff:")) return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
    if (/^fe[89ab]/.test(normalized)) return true;
    if (normalized.startsWith("ff")) return true;
    if (normalized.startsWith("2001:db8")) return true;
    return false;
  }
  return true;
}
function hasSupportedImageSignature(bytes) {
  const png = bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every(
    (value, index) => bytes[index] === value
  );
  const jpeg = bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const gif = bytes.length >= 6 && (Buffer.from(bytes.subarray(0, 6)).toString("ascii") === "GIF87a" || Buffer.from(bytes.subarray(0, 6)).toString("ascii") === "GIF89a");
  const webp = bytes.length >= 12 && Buffer.from(bytes.subarray(0, 4)).toString("ascii") === "RIFF" && Buffer.from(bytes.subarray(8, 12)).toString("ascii") === "WEBP";
  return png || jpeg || gif || webp;
}
function validateImageBytes(bytes) {
  if (bytes.byteLength === 0) {
    throw new Error("Image data is empty.");
  }
  if (bytes.byteLength > MAX_IMAGE_BINARY_BYTES) {
    throw new Error("Image exceeds the 9MB binary size limit.");
  }
  if (!hasSupportedImageSignature(bytes)) {
    throw new Error("Image must be a supported PNG, JPEG, GIF, or WebP file.");
  }
  return bytes;
}
function decodeAndValidateImageBase64(value) {
  const stripped = value.replace(/^data:[^;,]+;base64,/, "").trim();
  if (stripped.length === 0 || stripped.length > MAX_IMAGE_BASE64_CHARS || stripped.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(stripped)) {
    throw new Error("Image data must be valid base64.");
  }
  const bytes = Buffer.from(stripped, "base64");
  return validateImageBytes(bytes);
}
async function readLocalImageFile(imagePath) {
  if (!(0, import_node_path.isAbsolute)(imagePath)) {
    throw new Error("imagePath must be an absolute path.");
  }
  const fileInfo = await (0, import_promises2.stat)(imagePath);
  if (!fileInfo.isFile()) {
    throw new Error("imagePath must refer to a regular file.");
  }
  if (fileInfo.size > MAX_IMAGE_BINARY_BYTES) {
    throw new Error("Image exceeds the 9MB binary size limit.");
  }
  return validateImageBytes(await (0, import_promises2.readFile)(imagePath));
}
async function assertSafeImageUrl(input, resolver = defaultResolver) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error("imageUrl must be a valid URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("imageUrl must use HTTP or HTTPS.");
  }
  if (url.username || url.password) {
    throw new Error("imageUrl must not contain credentials.");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new Error("imageUrl must not target a local or private address.");
  }
  if ((0, import_node_net.isIP)(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error("imageUrl must not target a local or private address.");
    }
    return url;
  }
  const addresses = await resolver(hostname);
  if (addresses.length === 0 || addresses.some(({ address }) => isPrivateOrReservedIp(address))) {
    throw new Error("imageUrl must not target a local or private address.");
  }
  return url;
}
async function readResponseBytes(response) {
  const declaredLength = Number(response.headers.get("content-length") || 0);
  if (declaredLength > MAX_IMAGE_BINARY_BYTES) {
    throw new Error("Image exceeds the 9MB binary size limit.");
  }
  if (!response.body) {
    throw new Error("Image response has no body.");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_IMAGE_BINARY_BYTES) {
      await reader.cancel();
      throw new Error("Image exceeds the 9MB binary size limit.");
    }
    chunks.push(value);
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}
async function fetchRemoteImage(input, resolver = defaultResolver, fetchImpl = fetch) {
  let currentUrl = await assertSafeImageUrl(input, resolver);
  for (let redirectCount = 0; redirectCount <= MAX_IMAGE_REDIRECTS; redirectCount++) {
    const response = await fetchImpl(currentUrl, {
      redirect: "manual",
      signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS)
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirectCount === MAX_IMAGE_REDIRECTS) {
        throw new Error("Image URL exceeded the redirect limit.");
      }
      currentUrl = await assertSafeImageUrl(
        new URL(location, currentUrl).toString(),
        resolver
      );
      continue;
    }
    if (!response.ok) {
      throw new Error(`Failed to fetch image URL (HTTP ${response.status}).`);
    }
    const contentType = response.headers.get("content-type")?.toLowerCase() || "";
    if (!contentType.startsWith("image/")) {
      throw new Error("Image URL response must have an image content type.");
    }
    return validateImageBytes(await readResponseBytes(response));
  }
  throw new Error("Image URL exceeded the redirect limit.");
}

// src/mcp_server/figma-connection.ts
var import_node_crypto = require("crypto");
var import_ws = __toESM(require("ws"), 1);

// src/remote-operation.ts
var REMOTE_OPERATION_META_KEY = "io.lazyfigma/operation-id";
function normalizeRemoteOperationId(value) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : void 0;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return void 0;
}
function readRemoteOperationId(meta) {
  return normalizeRemoteOperationId(meta?.[REMOTE_OPERATION_META_KEY]);
}

// src/mcp_server/figma-connection.ts
var defaultLogger = {
  info(message) {
    process.stderr.write(`[INFO] ${message}
`);
  },
  warn(message) {
    process.stderr.write(`[WARN] ${message}
`);
  },
  error(message) {
    process.stderr.write(`[ERROR] ${message}
`);
  }
};
function normalizeProgress(value) {
  if (!value || typeof value !== "object") return null;
  const data = value;
  if (typeof data.progress !== "number" || !Number.isFinite(data.progress)) {
    return null;
  }
  return {
    progress: data.progress,
    ...typeof data.total === "number" && Number.isFinite(data.total) ? { total: data.total } : {},
    ...typeof data.message === "string" ? { message: data.message } : {},
    ...typeof data.processedItems === "number" && Number.isFinite(data.processedItems) ? { processedItems: data.processedItems } : {},
    ...typeof data.totalItems === "number" && Number.isFinite(data.totalItems) ? { totalItems: data.totalItems } : {}
  };
}
var FigmaConnection = class {
  logger;
  connectTimeoutMs;
  commandTimeoutMs;
  progressTimeoutMs;
  pending = /* @__PURE__ */ new Map();
  socket = null;
  channel = null;
  leaseId = null;
  releaseLease = null;
  ready = false;
  constructor(options = {}) {
    this.logger = options.logger ?? defaultLogger;
    this.connectTimeoutMs = options.connectTimeoutMs ?? 1e4;
    this.commandTimeoutMs = options.commandTimeoutMs ?? 3e4;
    this.progressTimeoutMs = options.progressTimeoutMs ?? 6e4;
  }
  isConnected() {
    return this.ready === true && this.socket !== null && this.socket.readyState === import_ws.default.OPEN;
  }
  async connectManaged(lease, releaseLease) {
    await this.disconnect();
    this.channel = lease.channel;
    this.leaseId = lease.leaseId;
    this.releaseLease = releaseLease;
    const socket = new import_ws.default(`ws://127.0.0.1:${lease.port}`, {
      maxPayload: MCP_WEBSOCKET_MAX_PAYLOAD_BYTES,
      perMessageDeflate: false,
      handshakeTimeout: this.connectTimeoutMs
    });
    this.socket = socket;
    socket.on("message", (raw) => this.handleMessage(raw, socket));
    socket.on("close", () => this.handleClose(socket));
    socket.on("error", (error) => {
      this.logger.warn(`Figma relay socket error: ${error.message}`);
    });
    try {
      await new Promise((resolve2, reject) => {
        let settled = false;
        const timeout = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new Error("Managed Figma join timed out."));
        }, this.connectTimeoutMs);
        const finish = (callback) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          socket.off("message", onJoinMessage);
          socket.off("error", onJoinError);
          socket.off("close", onJoinClose);
          callback();
        };
        const onJoinMessage = (raw) => {
          try {
            const message = JSON.parse(raw.toString());
            if (message.code === "managed_joined") {
              finish(resolve2);
            } else if (message.type === "error") {
              finish(
                () => reject(new Error("Managed Figma join was rejected."))
              );
            }
          } catch {
            finish(() => reject(new Error("Relay returned invalid JSON.")));
          }
        };
        const onJoinError = () => finish(() => reject(new Error("Managed Figma socket failed.")));
        const onJoinClose = () => finish(() => reject(new Error("Managed Figma socket closed.")));
        socket.on("message", onJoinMessage);
        socket.once("error", onJoinError);
        socket.once("close", onJoinClose);
        socket.once("open", () => {
          socket.send(
            JSON.stringify({
              type: "join",
              role: "mcp",
              channel: lease.channel,
              leaseId: lease.leaseId
            })
          );
        });
      });
      this.ready = true;
      this.logger.info("Managed Figma relay connection established.");
    } catch (error) {
      await this.disconnect();
      throw error;
    }
  }
  sendCommand(command, params = {}, options = {}) {
    if (!this.isConnected() || !this.socket || !this.channel) {
      return Promise.reject(new Error("Figma connection is not connected."));
    }
    const id = normalizeRemoteOperationId(options.operationId) ?? (0, import_node_crypto.randomUUID)();
    if (this.pending.has(id)) {
      return Promise.reject(
        new Error(`Figma operation id is already pending: ${id}`)
      );
    }
    const commandParams = params && typeof params === "object" && !Array.isArray(params) ? { ...params, commandId: id } : { commandId: id };
    const timeoutMs = options.timeoutMs ?? this.commandTimeoutMs;
    return new Promise((resolve2, reject) => {
      const timeout = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        reject(new Error("Request to Figma timed out."));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: resolve2,
        reject,
        timeout,
        onProgress: options.onProgress
      });
      this.socket.send(
        JSON.stringify({
          id,
          type: "message",
          channel: this.channel,
          message: { id, command, params: commandParams }
        })
      );
    });
  }
  async disconnect() {
    const socket = this.socket;
    this.socket = null;
    this.ready = false;
    this.channel = null;
    this.rejectAllPending(new Error("Figma connection closed."));
    if (socket && socket.readyState !== import_ws.default.CLOSED) {
      socket.close(1e3, "MCP connection closed");
    }
    await this.releaseCurrentLease();
  }
  handleMessage(raw, socket) {
    if (this.socket !== socket) return;
    let envelope;
    try {
      envelope = JSON.parse(raw.toString());
    } catch {
      this.logger.warn("Ignored invalid JSON from the Figma relay.");
      return;
    }
    if (envelope.type === "error") {
      if (envelope.code === "plugin_disconnected") {
        this.rejectAllPending(new Error("Figma plugin disconnected."));
      }
      return;
    }
    if (envelope.type === "progress_update") {
      const requestId = typeof envelope.id === "string" ? envelope.id : envelope.message?.id;
      const request2 = requestId ? this.pending.get(requestId) : void 0;
      if (!request2) return;
      clearTimeout(request2.timeout);
      request2.timeout = setTimeout(() => {
        if (!this.pending.delete(requestId)) return;
        request2.reject(new Error("Request to Figma timed out."));
      }, this.progressTimeoutMs);
      const progress = normalizeProgress(envelope.message?.data);
      if (progress && request2.onProgress) {
        try {
          request2.onProgress(progress);
        } catch (error) {
          this.logger.warn(
            `Ignored Figma progress callback error: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
      return;
    }
    const response = envelope.message;
    if (!response || typeof response.id !== "string") return;
    const request = this.pending.get(response.id);
    if (!request) return;
    clearTimeout(request.timeout);
    this.pending.delete(response.id);
    if (response.error) {
      request.reject(new Error(String(response.error)));
    } else if ("result" in response) {
      request.resolve(response.result);
    } else {
      request.reject(new Error("Malformed response from Figma relay."));
    }
  }
  handleClose(socket) {
    if (this.socket !== socket) return;
    this.socket = null;
    this.ready = false;
    this.channel = null;
    this.rejectAllPending(new Error("Figma connection closed."));
    void this.releaseCurrentLease();
  }
  rejectAllPending(error) {
    for (const [id, request] of this.pending) {
      clearTimeout(request.timeout);
      request.reject(error);
      this.pending.delete(id);
    }
  }
  async releaseCurrentLease() {
    const leaseId = this.leaseId;
    const release = this.releaseLease;
    this.leaseId = null;
    this.releaseLease = null;
    if (leaseId && release) await release(leaseId).catch(() => void 0);
  }
};

// src/mcp_server/mcp-progress.ts
async function sendMcpProgress(extra, progress) {
  const progressToken = extra._meta?.progressToken;
  if (typeof progressToken !== "string" && typeof progressToken !== "number") {
    return;
  }
  await extra.sendNotification({
    method: "notifications/progress",
    params: {
      progressToken,
      progress: progress.processedItems ?? progress.progress,
      ...progress.totalItems !== void 0 ? { total: progress.totalItems } : progress.total !== void 0 ? { total: progress.total } : {},
      ...progress.message !== void 0 ? { message: progress.message } : {}
    }
  });
}

// src/mcp_server/managed-figma-workflow.ts
var DEFAULT_PLUGIN_WAIT_MS = 1e4;
var DEFAULT_PLUGIN_POLL_MS = 250;
var ManagedFigmaWorkflow = class {
  constructor(manager, connection, options = {}) {
    this.manager = manager;
    this.connection = connection;
    this.pluginWaitMs = options.pluginWaitMs ?? DEFAULT_PLUGIN_WAIT_MS;
    this.pluginPollMs = options.pluginPollMs ?? DEFAULT_PLUGIN_POLL_MS;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((durationMs) => Bun.sleep(durationMs));
  }
  manager;
  connection;
  pluginWaitMs;
  pluginPollMs;
  now;
  sleep;
  async prepareFigma() {
    const ensured = await this.manager.ensureReady(1e4);
    if (ensured.code !== "ready") return this.mapRelayFailure(ensured);
    if (this.connection.isConnected?.()) {
      return await this.verifyDocumentRoundtrip();
    }
    const acquired = await this.waitForPluginAcquire();
    if (acquired.status !== "acquired") {
      return this.mapAcquireFailure(acquired.status);
    }
    try {
      await this.connectWithLease(acquired, ensured.port);
      return await this.verifyDocumentRoundtrip(acquired.leaseId);
    } catch {
      await this.connection.disconnect().catch(() => void 0);
      await this.manager.release(acquired.leaseId);
      return {
        status: "roundtrip_failed",
        message: "Figma \uD50C\uB7EC\uADF8\uC778 \uB4F1\uB85D \uD6C4 \uBB38\uC11C \uC655\uBCF5\uC5D0 \uC2E4\uD328\uD588\uC2B5\uB2C8\uB2E4. \uD50C\uB7EC\uADF8\uC778 \uC5F0\uACB0 \uC0C1\uD0DC\uB97C \uD655\uC778\uD574 \uC8FC\uC138\uC694."
      };
    }
  }
  async getRelayStatus() {
    return await this.manager.inspect();
  }
  async shutdownRelay(force = false) {
    return await this.manager.shutdown(force);
  }
  async joinRequestedChannel(channel) {
    const ensured = await this.manager.ensureReady(1e4);
    if (ensured.code !== "ready") {
      throw new Error(ensured.message);
    }
    await this.connection.disconnect();
    const acquired = await this.manager.acquire(channel);
    if (acquired.status !== "acquired") {
      throw new Error(`Could not acquire requested Figma channel: ${acquired.status}`);
    }
    await this.connectWithLease(acquired, ensured.port);
    return { status: "joined", channel };
  }
  async waitForPluginAcquire() {
    const deadline = this.now() + this.pluginWaitMs;
    while (true) {
      const acquired = await this.manager.acquire();
      if (acquired.status !== "plugin_not_connected") return acquired;
      if (this.now() >= deadline) return acquired;
      await this.sleep(Math.min(this.pluginPollMs, deadline - this.now()));
    }
  }
  async connectWithLease(acquired, port) {
    const lease = {
      port,
      channel: acquired.channel,
      leaseId: acquired.leaseId
    };
    await this.connection.connectManaged(
      lease,
      (leaseId) => this.manager.release(leaseId)
    );
  }
  async verifyDocumentRoundtrip(leaseId) {
    try {
      const result = await this.connection.sendCommand("get_document_info", {});
      if (!result || typeof result !== "object" || Array.isArray(result)) {
        throw new Error("Invalid document info.");
      }
      const document = result;
      if (!("currentPage" in document) || !("pages" in document)) {
        throw new Error("Incomplete document info.");
      }
      return {
        status: "ready",
        document: {
          ...document.name !== void 0 ? { name: document.name } : {},
          ...document.id !== void 0 ? { id: document.id } : {},
          ...document.type !== void 0 ? { type: document.type } : {},
          currentPage: document.currentPage,
          pages: document.pages
        }
      };
    } catch {
      await this.connection.disconnect().catch(() => void 0);
      if (leaseId) await this.manager.release(leaseId);
      return {
        status: "roundtrip_failed",
        message: "Figma \uD50C\uB7EC\uADF8\uC778 \uB4F1\uB85D \uD6C4 \uBB38\uC11C \uC655\uBCF5\uC5D0 \uC2E4\uD328\uD588\uC2B5\uB2C8\uB2E4. \uD50C\uB7EC\uADF8\uC778 \uC5F0\uACB0 \uC0C1\uD0DC\uB97C \uD655\uC778\uD574 \uC8FC\uC138\uC694."
      };
    }
  }
  mapRelayFailure(result) {
    return {
      status: result.code,
      message: result.message
    };
  }
  mapAcquireFailure(status) {
    if (status === "plugin_not_connected") {
      return {
        status,
        message: "Figma Desktop\uC5D0\uC11C \uB300\uC0C1 \uD30C\uC77C\uC744 \uC5F4\uACE0 Lazy Figma MCP \uD50C\uB7EC\uADF8\uC778\uC744 \uC2E4\uD589\uD574 \uC8FC\uC138\uC694. \uD50C\uB7EC\uADF8\uC778\uC740 relay\uC5D0 \uC790\uB3D9 \uC7AC\uC5F0\uACB0\uD558\uBBC0\uB85C \uAC19\uC740 \uC138\uC158\uC5D0\uC11C prepare_figma\uB97C \uB2E4\uC2DC \uD638\uCD9C\uD574 \uC8FC\uC138\uC694."
      };
    }
    if (status === "plugin_busy") {
      return {
        status,
        message: "\uB2E4\uB978 MCP \uC791\uC5C5\uC774 \uD604\uC7AC Figma \uD50C\uB7EC\uADF8\uC778\uC744 \uC0AC\uC6A9 \uC911\uC785\uB2C8\uB2E4."
      };
    }
    if (status === "plugin_conflict") {
      return {
        status,
        message: "Figma \uD50C\uB7EC\uADF8\uC778\uC744 \uD558\uB098\uB9CC \uB0A8\uAE34 \uB4A4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574 \uC8FC\uC138\uC694."
      };
    }
    return {
      status: "relay_unhealthy",
      message: "\uD604\uC7AC MCP presence\uB97C relay\uAC00 \uD655\uC778\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4."
    };
  }
};

// src/mcp_server/managed-tools.ts
var import_zod3 = require("zod");
var SECRET_KEYS = /* @__PURE__ */ new Set([
  "channel",
  "controlToken",
  "leaseId",
  "instanceNonce"
]);
function sanitizeManagedResult(value) {
  if (Array.isArray(value)) return value.map(sanitizeManagedResult);
  if (!value || typeof value !== "object") return value;
  const sanitized = {};
  for (const [key, child] of Object.entries(value)) {
    if (SECRET_KEYS.has(key)) continue;
    sanitized[key] = sanitizeManagedResult(child);
  }
  return sanitized;
}
function textResult(value) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(sanitizeManagedResult(value))
      }
    ]
  };
}
function registerManagedTools(registrar, workflow) {
  registrar.tool(
    "prepare_figma",
    "Prepare the managed local relay, acquire the single connected Figma plugin internally, and verify a real document roundtrip before design work",
    {},
    async () => textResult(await workflow.prepareFigma())
  );
  registrar.tool(
    "get_relay_status",
    "Read managed relay, MCP presence, plugin, and lease status; this does not start the relay",
    {},
    async () => textResult(await workflow.getRelayStatus())
  );
  registrar.tool(
    "shutdown_relay",
    "Request verified managed relay shutdown without terminating unknown port owners",
    {
      force: import_zod3.z.boolean().optional().describe("Close all managed relay connections when true")
    },
    async ({ force }) => textResult(await workflow.shutdownRelay(force))
  );
}

// src/mcp_server/mcp-lifecycle.ts
async function startMcpTransport(options) {
  const bootstrap = options.bootstrap();
  void bootstrap.then(options.reportBootstrap, (error) => {
    options.reportBootstrapError?.(error);
  });
  await options.connectTransport();
  return { bootstrap };
}
function createIdempotentCleanup(cleanup) {
  let cleanupPromise = null;
  return () => {
    if (!cleanupPromise) cleanupPromise = cleanup();
    return cleanupPromise;
  };
}

// src/mcp_server/relay-manager.ts
var import_node_crypto3 = require("crypto");
var import_node_child_process = require("child_process");
var import_node_path3 = require("path");

// src/relay-contract.ts
var RELAY_SERVICE_ID = "lazy-figma-mcp-relay";
var MANAGED_RELAY_PROTOCOL_VERSION = 2;
var MANAGED_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
function isValidManagedId(value) {
  return typeof value === "string" && MANAGED_ID_PATTERN.test(value);
}

// src/relay-runtime.ts
var import_node_crypto2 = require("crypto");
var import_promises3 = require("fs/promises");
var import_node_os = require("os");
var import_node_path2 = require("path");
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
  const pathApi = platform === "win32" ? import_node_path2.win32 : import_node_path2.posix;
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
    await (0, import_promises3.mkdir)(paths.directory, { recursive: true, mode: 448 });
  }
  async function readState() {
    let text;
    try {
      text = await (0, import_promises3.readFile)(paths.stateFile, "utf8");
    } catch (error) {
      if (isMissingFile(error)) return null;
      throw error;
    }
    return parseRuntimeStateText(text);
  }
  async function writeState(state) {
    const validated = parseRuntimeState(state);
    await ensureDirectory();
    const tempFile = (0, import_node_path2.join)(
      paths.directory,
      `relay.json.${process.pid}.${(0, import_node_crypto2.randomBytes)(8).toString("hex")}.tmp`
    );
    const handle = await (0, import_promises3.open)(tempFile, "wx", 384);
    try {
      await handle.writeFile(`${JSON.stringify(validated, null, 2)}
`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await (0, import_promises3.rename)(tempFile, paths.stateFile);
    } catch (error) {
      await (0, import_promises3.unlink)(tempFile).catch(() => void 0);
      throw error;
    }
  }
  async function removeStateIfOwned(instanceNonce) {
    const quarantine = (0, import_node_path2.join)(
      paths.directory,
      `relay.json.${process.pid}.${(0, import_node_crypto2.randomBytes)(8).toString("hex")}.removing`
    );
    try {
      await (0, import_promises3.rename)(paths.stateFile, quarantine);
    } catch (error) {
      if (isMissingFile(error)) return false;
      throw error;
    }
    const restoreQuarantine = async () => {
      try {
        await (0, import_promises3.link)(quarantine, paths.stateFile);
      } catch (error) {
        if (!isExistingFile(error)) throw error;
      } finally {
        await (0, import_promises3.unlink)(quarantine).catch((error) => {
          if (!isMissingFile(error)) throw error;
        });
      }
    };
    let current;
    try {
      current = parseRuntimeStateText(await (0, import_promises3.readFile)(quarantine, "utf8"));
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
    await (0, import_promises3.unlink)(quarantine).catch((error) => {
      if (!isMissingFile(error)) throw error;
    });
    return true;
  }
  async function readLock() {
    try {
      return parseStartupLock(
        JSON.parse(await (0, import_promises3.readFile)(paths.lockFile, "utf8"))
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
    await (0, import_promises3.unlink)(paths.lockFile).catch((error) => {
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
    const tempFile = (0, import_node_path2.join)(
      paths.directory,
      `relay.lock.${process.pid}.${(0, import_node_crypto2.randomBytes)(8).toString("hex")}.tmp`
    );
    const handle = await (0, import_promises3.open)(tempFile, "wx", 384);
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
        await (0, import_promises3.link)(tempFile, paths.lockFile);
        published = true;
      } catch (error) {
        if (!isExistingFile(error)) throw error;
      }
    } finally {
      await (0, import_promises3.unlink)(tempFile).catch(async (error) => {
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

// src/mcp_server/relay-manager.ts
var DEFAULT_RELAY_PORT = 3055;
var DEFAULT_HEARTBEAT_MS = 3e4;
var DEFAULT_HEALTH_TIMEOUT_MS = 750;
var DEFAULT_STARTUP_TIMEOUT_MS = 3e3;
var STARTUP_POLL_MS = 50;
function randomId(prefix) {
  return `${prefix}_${(0, import_node_crypto3.randomBytes)(16).toString("base64url")}`;
}
function processIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}
function defaultDaemonPath() {
  const entry = process.argv[1] ? (0, import_node_path3.resolve)(process.argv[1]) : "";
  if (/server\.(?:js|cjs)$/i.test(entry)) {
    return (0, import_node_path3.join)((0, import_node_path3.dirname)(entry), "relay-daemon.js");
  }
  return (0, import_node_path3.resolve)(process.cwd(), "dist", "relay-daemon.js");
}
function isRelayPublicStatus(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const status = value;
  return typeof status.running === "boolean" && (typeof status.protocolVersion === "number" || status.protocolVersion === null) && typeof status.presenceCount === "number" && typeof status.pluginConnected === "boolean" && typeof status.pluginConflict === "boolean" && typeof status.leaseActive === "boolean";
}
var RelayManager = class {
  clientId = randomId("mcp");
  port;
  heartbeatMs;
  healthTimeoutMs;
  startupTimeoutMs;
  daemonPath;
  daemonEnvironment;
  fetchImpl;
  sleep;
  spawnDaemonImpl;
  logger;
  runtime;
  ensureInFlight = null;
  bootstrapPromise = null;
  heartbeatTimer = null;
  heartbeatInFlight = null;
  verifiedState = null;
  presenceInstanceNonce = null;
  disposed = false;
  lifecycleGeneration = 0;
  constructor(options = {}) {
    this.port = options.port ?? DEFAULT_RELAY_PORT;
    this.heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    this.healthTimeoutMs = options.healthTimeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
    this.startupTimeoutMs = options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
    this.daemonPath = options.daemonPath ?? defaultDaemonPath();
    this.daemonEnvironment = options.daemonEnvironment ?? {};
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? ((durationMs) => Bun.sleep(durationMs));
    this.logger = options.logger ?? console;
    this.runtime = createRelayRuntimeStore(options);
    this.spawnDaemonImpl = options.spawnDaemon ?? ((context) => this.spawnDetachedDaemon(context));
  }
  bootstrap() {
    if (!this.bootstrapPromise) this.bootstrapPromise = this.ensureReady();
    return this.bootstrapPromise;
  }
  ensureReady(timeoutMs = this.startupTimeoutMs) {
    if (this.ensureInFlight) return this.ensureInFlight;
    this.disposed = false;
    const generation = this.lifecycleGeneration;
    const pending = this.ensureReadyInternal(timeoutMs, generation);
    this.ensureInFlight = pending;
    const clearInFlight = () => {
      if (this.ensureInFlight === pending) this.ensureInFlight = null;
    };
    void pending.then(clearInFlight, clearInFlight);
    return pending;
  }
  async inspect() {
    return (await this.classifyRelay()).result;
  }
  async acquire(requestedChannel) {
    const state = this.requireVerifiedState();
    const response = await this.controlRequest(state, "/control/acquire", {
      method: "POST",
      body: JSON.stringify({
        clientId: this.clientId,
        ...requestedChannel ? { requestedChannel } : {}
      })
    });
    const body = await this.readJson(response);
    if (response.status === 200) {
      const acquired = body;
      if (acquired.status !== "acquired" || typeof acquired.channel !== "string" || !isValidManagedId(acquired.leaseId) || typeof acquired.expiresAt !== "number") {
        throw new Error("Relay returned a malformed acquire response.");
      }
      return {
        status: "acquired",
        channel: acquired.channel,
        leaseId: acquired.leaseId,
        expiresAt: acquired.expiresAt
      };
    }
    const status = body.status;
    if (status === "plugin_not_connected" || status === "plugin_busy" || status === "plugin_conflict" || status === "presence_required") {
      return { status };
    }
    throw new Error("Relay acquire request failed.");
  }
  async release(leaseId) {
    if (!this.verifiedState) return;
    await this.controlRequest(this.verifiedState, "/control/release", {
      method: "POST",
      body: JSON.stringify({ clientId: this.clientId, leaseId })
    }).catch(() => void 0);
  }
  async shutdown(force = false) {
    const state = this.requireVerifiedState();
    const response = await this.controlRequest(state, "/control/shutdown", {
      method: "POST",
      body: JSON.stringify({ clientId: this.clientId, force })
    });
    return await this.readJson(response);
  }
  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.lifecycleGeneration += 1;
    this.bootstrapPromise = null;
    this.stopHeartbeat();
    const bootstrap = this.ensureInFlight;
    const heartbeat = this.heartbeatInFlight;
    const pendingOperations = [];
    if (bootstrap) pendingOperations.push(bootstrap);
    if (heartbeat) pendingOperations.push(heartbeat);
    await Promise.allSettled(pendingOperations);
    const state = this.verifiedState;
    this.verifiedState = null;
    this.presenceInstanceNonce = null;
    if (state) await this.removePresence(state);
  }
  async ensureReadyInternal(timeoutMs, generation) {
    const initial = await this.classifyRelay();
    if (!this.isActiveGeneration(generation)) {
      return this.disposedDuringBootstrapResult();
    }
    if (initial.result.code === "ready" && initial.state) {
      return await this.activate(initial.state, generation);
    }
    if (initial.result.code === "ready") {
      return {
        code: "relay_unhealthy",
        running: true,
        message: "Managed relay is ready without verified runtime state."
      };
    }
    if (initial.result.code !== "not_running") {
      return initial.result;
    }
    const lockNonce = randomId("lock");
    if (!this.isActiveGeneration(generation)) {
      return this.disposedDuringBootstrapResult();
    }
    const lock = await this.runtime.tryAcquireStartupLock({
      pid: process.pid,
      clientId: this.clientId,
      nonce: lockNonce
    });
    const deadline = Date.now() + timeoutMs;
    if (!this.isActiveGeneration(generation)) {
      if (lock.acquired) await lock.release();
      return this.disposedDuringBootstrapResult();
    }
    if (!lock.acquired) {
      return await this.waitForReady(deadline, generation);
    }
    try {
      const afterLock = await this.classifyRelay();
      if (!this.isActiveGeneration(generation)) {
        return this.disposedDuringBootstrapResult();
      }
      if (afterLock.result.code === "ready" && afterLock.state) {
        return await this.activate(afterLock.state, generation);
      }
      if (afterLock.result.code === "ready") {
        return {
          code: "relay_unhealthy",
          running: true,
          message: "Managed relay is ready without verified runtime state."
        };
      }
      if (afterLock.result.code !== "not_running") {
        return afterLock.result;
      }
      if (!this.isActiveGeneration(generation)) {
        return this.disposedDuringBootstrapResult();
      }
      try {
        await this.spawnDaemonImpl({
          daemonPath: this.daemonPath,
          runtimeDir: this.runtime.paths.directory,
          port: this.port,
          environment: this.daemonEnvironment
        });
        if (!this.isActiveGeneration(generation)) {
          return this.disposedDuringBootstrapResult();
        }
      } catch (error) {
        this.logger.warn(
          `Could not start managed relay daemon: ${error instanceof Error ? error.message : String(error)}`
        );
        return {
          code: "relay_unhealthy",
          running: false,
          message: "Managed relay daemon could not be started."
        };
      }
      return await this.waitForReady(deadline, generation);
    } finally {
      await lock.release();
    }
  }
  async waitForReady(deadline, generation) {
    let lastResult = {
      code: "not_running",
      running: false,
      protocolVersion: null
    };
    while (Date.now() <= deadline) {
      if (!this.isActiveGeneration(generation)) {
        return this.disposedDuringBootstrapResult();
      }
      const classification = await this.classifyRelay();
      if (!this.isActiveGeneration(generation)) {
        return this.disposedDuringBootstrapResult();
      }
      lastResult = classification.result;
      if (lastResult.code === "ready" && classification.state) {
        return await this.activate(classification.state, generation);
      }
      if (lastResult.code === "ready") {
        return {
          code: "relay_unhealthy",
          running: true,
          message: "Managed relay is ready without verified runtime state."
        };
      }
      if (lastResult.code !== "not_running" && lastResult.code !== "relay_unhealthy") {
        return lastResult;
      }
      if (Date.now() >= deadline) break;
      await this.sleep(STARTUP_POLL_MS);
    }
    return {
      code: "relay_unhealthy",
      running: lastResult.running,
      message: "Managed relay did not become ready before the startup timeout."
    };
  }
  async activate(state, generation) {
    if (!this.isActiveGeneration(generation)) {
      return this.disposedDuringBootstrapResult();
    }
    if (this.presenceInstanceNonce !== state.instanceNonce) {
      await this.sendPresence(state);
      if (!this.isActiveGeneration(generation)) {
        await this.removePresence(state);
        return this.disposedDuringBootstrapResult();
      }
      this.verifiedState = state;
      this.presenceInstanceNonce = state.instanceNonce;
      this.startHeartbeat(generation);
    } else {
      this.verifiedState = state;
    }
    return {
      code: "ready",
      running: true,
      protocolVersion: MANAGED_RELAY_PROTOCOL_VERSION,
      port: state.port
    };
  }
  startHeartbeat(generation) {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      const state = this.verifiedState;
      if (!state || !this.isActiveGeneration(generation)) {
        this.stopHeartbeat();
        return;
      }
      if (this.heartbeatInFlight) return;
      const pending = this.refreshPresence(state, generation);
      this.heartbeatInFlight = pending;
      void pending.then(
        () => {
          if (this.heartbeatInFlight === pending) {
            this.heartbeatInFlight = null;
          }
        },
        () => {
          if (this.heartbeatInFlight === pending) {
            this.heartbeatInFlight = null;
          }
        }
      );
    }, this.heartbeatMs);
  }
  stopHeartbeat() {
    if (!this.heartbeatTimer) return;
    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }
  async sendPresence(state) {
    const response = await this.controlRequest(state, "/control/presence", {
      method: "POST",
      body: JSON.stringify({ clientId: this.clientId })
    });
    if (!response.ok) throw new Error("Relay rejected MCP presence.");
  }
  async refreshPresence(state, generation) {
    try {
      await this.sendPresence(state);
      if (!this.isActiveGeneration(generation)) {
        await this.removePresence(state);
      } else if (this.verifiedState?.instanceNonce === state.instanceNonce) {
        this.presenceInstanceNonce = state.instanceNonce;
      }
    } catch (error) {
      if (this.presenceInstanceNonce === state.instanceNonce) {
        this.presenceInstanceNonce = null;
      }
      this.logger.warn(
        `Relay presence heartbeat failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  async removePresence(state) {
    await this.controlRequest(
      state,
      `/control/presence/${encodeURIComponent(this.clientId)}`,
      { method: "DELETE" }
    ).catch(() => void 0);
  }
  isActiveGeneration(generation) {
    return !this.disposed && generation === this.lifecycleGeneration;
  }
  disposedDuringBootstrapResult() {
    return {
      code: "relay_unhealthy",
      running: true,
      message: "MCP relay manager was disposed during bootstrap."
    };
  }
  async classifyRelay() {
    let state = null;
    let stateInvalid = false;
    try {
      state = await this.runtime.readState();
    } catch {
      stateInvalid = true;
    }
    const health = await this.fetchWithTimeout(
      `http://127.0.0.1:${this.port}/healthz`
    );
    if (!health.response) {
      if (health.timedOut) {
        return {
          result: {
            code: state ? "relay_unhealthy" : "relay_port_conflict",
            running: true,
            message: "Port 3055 accepts no verifiable relay health response."
          }
        };
      }
      if (state) {
        if (processIsAlive(state.pid)) {
          return {
            result: {
              code: "relay_unhealthy",
              running: false,
              message: "Managed relay state exists but its listener is unavailable."
            }
          };
        }
        await this.runtime.removeStateIfOwned(state.instanceNonce);
        state = null;
      }
      return {
        result: {
          code: "not_running",
          running: false,
          protocolVersion: null
        }
      };
    }
    const healthBody = await this.readJson(health.response).catch(() => null);
    if (healthBody && typeof healthBody === "object" && !Array.isArray(healthBody) && healthBody.service === RELAY_SERVICE_ID) {
      const protocolVersion = healthBody.protocolVersion;
      if (protocolVersion !== MANAGED_RELAY_PROTOCOL_VERSION) {
        return {
          result: {
            code: "protocol_mismatch",
            running: true,
            protocolVersion: typeof protocolVersion === "number" ? protocolVersion : void 0,
            message: "Managed relay protocol version does not match the MCP."
          }
        };
      }
      const nonce = healthBody.instanceNonce;
      if (stateInvalid || !state || state.port !== this.port || state.instanceNonce !== nonce) {
        return {
          result: {
            code: "relay_unhealthy",
            running: true,
            message: "Managed relay health does not match its runtime state."
          }
        };
      }
      const statusResponse = await this.fetchWithTimeout(
        `http://127.0.0.1:${this.port}/control/status`,
        {
          headers: { authorization: `Bearer ${state.controlToken}` }
        }
      );
      if (!statusResponse.response?.ok) {
        return {
          result: {
            code: "relay_unhealthy",
            running: true,
            message: "Managed relay control authentication failed."
          }
        };
      }
      const status = await this.readJson(statusResponse.response).catch(
        () => null
      );
      if (!isRelayPublicStatus(status)) {
        return {
          result: {
            code: "relay_unhealthy",
            running: true,
            message: "Managed relay returned an invalid status response."
          }
        };
      }
      return {
        state,
        result: {
          code: "ready",
          running: true,
          protocolVersion: MANAGED_RELAY_PROTOCOL_VERSION,
          status
        }
      };
    }
    const root = await this.fetchWithTimeout(
      `http://127.0.0.1:${this.port}/`
    );
    if (root.response) {
      if (root.response.body.trim() === "WebSocket relay running") {
        return {
          result: {
            code: "legacy_relay_detected",
            running: true,
            message: "A legacy Lazy Figma relay is using the configured port."
          }
        };
      }
    }
    return {
      result: {
        code: "relay_port_conflict",
        running: true,
        message: "The relay port is occupied by an unrelated service."
      }
    };
  }
  async fetchWithTimeout(input, init = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.healthTimeoutMs);
    try {
      const response = await this.fetchImpl(input, {
        ...init,
        signal: controller.signal
      });
      return {
        response: {
          ok: response.ok,
          status: response.status,
          body: await response.text()
        },
        timedOut: false
      };
    } catch {
      return { response: null, timedOut: controller.signal.aborted };
    } finally {
      clearTimeout(timer);
    }
  }
  async controlRequest(state, path, init) {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${state.controlToken}`);
    if (init.body) headers.set("content-type", "application/json");
    const result = await this.fetchWithTimeout(
      `http://127.0.0.1:${state.port}${path}`,
      { ...init, headers }
    );
    if (!result.response) {
      throw new Error(
        result.timedOut ? "Relay control request timed out." : "Relay control request failed."
      );
    }
    return result.response;
  }
  async readJson(response) {
    return JSON.parse(response.body);
  }
  requireVerifiedState() {
    if (!this.verifiedState || this.presenceInstanceNonce !== this.verifiedState.instanceNonce) {
      throw new Error("Managed relay is not ready for this MCP.");
    }
    return this.verifiedState;
  }
  spawnDetachedDaemon(context) {
    const child = (0, import_node_child_process.spawn)(process.execPath, ["run", context.daemonPath], {
      cwd: process.cwd(),
      detached: true,
      windowsHide: true,
      stdio: "ignore",
      env: {
        ...process.env,
        ...context.environment,
        LAZY_FIGMA_RUNTIME_DIR: context.runtimeDir,
        LAZY_FIGMA_RELAY_PORT: String(context.port)
      }
    });
    child.unref();
    this.logger.info("Started detached Lazy Figma relay daemon.");
  }
};

// src/mcp_server/node-info-service.ts
async function readNodesInfo(connection, nodeIds) {
  const result = await connection.sendCommand("get_nodes_info", { nodeIds });
  if (!Array.isArray(result)) {
    throw new Error("get_nodes_info returned an invalid batch result.");
  }
  return result;
}

// src/mcp_server/tool-result.ts
function toolFailureText(text) {
  return {
    isError: true,
    content: [{ type: "text", text }]
  };
}

// src/mcp_server/remote-operation-context.ts
var import_node_async_hooks = require("async_hooks");
var RemoteOperationContext = class {
  storage = new import_node_async_hooks.AsyncLocalStorage();
  currentOperationId() {
    return this.storage.getStore();
  }
  run(meta, callback) {
    const operationId = readRemoteOperationId(meta);
    return operationId === void 0 ? callback() : this.storage.run(operationId, callback);
  }
  wrapToolCallback(callback) {
    return ((...args) => {
      const extra = args.at(-1);
      return this.run(extra?._meta, () => callback(...args));
    });
  }
};

// src/mcp_server/server.ts
var debugLoggingEnabled = process.env.FIGMA_MCP_DEBUG === "1";
var logger = {
  info: (message) => process.stderr.write(`[INFO] ${message}
`),
  debug: (message) => {
    if (debugLoggingEnabled) {
      process.stderr.write(`[DEBUG] ${message}
`);
    }
  },
  warn: (message) => process.stderr.write(`[WARN] ${message}
`),
  error: (message) => process.stderr.write(`[ERROR] ${message}
`)
};
var server = new import_mcp.McpServer({
  name: "LazyFigmaMCP",
  version: "1.0.0"
});
var remoteOperationContext = new RemoteOperationContext();
function registerTool(...args) {
  const callbackIndex = args.length - 1;
  const callback = args[callbackIndex];
  if (typeof callback !== "function") {
    throw new Error("MCP tool registration requires a callback.");
  }
  args[callbackIndex] = remoteOperationContext.wrapToolCallback(callback);
  return server["tool"](...args);
}
var configuredRelayPort = Number(
  process.env.LAZY_FIGMA_RELAY_PORT ?? process.env.FIGMA_MCP_PORT ?? "3055"
);
var relayManager = new RelayManager({
  port: Number.isInteger(configuredRelayPort) && configuredRelayPort > 0 ? configuredRelayPort : 3055,
  logger
});
var figmaConnection = new FigmaConnection({ logger });
var managedWorkflow = new ManagedFigmaWorkflow(
  relayManager,
  figmaConnection
);
registerManagedTools(server, managedWorkflow);
function sendCommandToFigma(command, params = {}, options = {}) {
  const operationId = options.operationId ?? remoteOperationContext.currentOperationId();
  return figmaConnection.sendCommand(command, params, {
    ...options,
    ...operationId !== void 0 ? { operationId } : {}
  });
}
function forwardMcpProgress(extra, progress) {
  void sendMcpProgress(extra, progress).catch((error) => {
    logger.warn(
      `Failed to forward Figma progress: ${error instanceof Error ? error.message : String(error)}`
    );
  });
}
registerTool(
  "get_document_info",
  "Get the current page summary and the full Figma page metadata index without loading other page contents",
  documentInfoShape,
  async ({ refresh }) => {
    try {
      const result = await sendCommandToFigma("get_document_info", {
        refresh: Boolean(refresh)
      });
      return {
        content: [{ type: "text", text: JSON.stringify(result) }]
      };
    } catch (error) {
      return toolFailureText(`Error getting document info: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "get_page_info",
  "Load one Figma page internally and return its top-level nodes without changing the visible page",
  pageIdShape,
  async ({ pageId }) => {
    try {
      const result = await sendCommandToFigma("get_page_info", { pageId });
      return {
        content: [{ type: "text", text: JSON.stringify(result) }]
      };
    } catch (error) {
      return toolFailureText(`Error getting page info: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "switch_page",
  "Switch the visible Figma Desktop canvas to a specific page. This changes what the user is currently viewing.",
  pageIdShape,
  async ({ pageId }) => {
    try {
      const result = await sendCommandToFigma("switch_page", { pageId });
      return {
        content: [{ type: "text", text: JSON.stringify(result) }]
      };
    } catch (error) {
      return toolFailureText(`Error switching page: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "get_selection",
  "Get information about the current selection in Figma",
  {},
  async () => {
    try {
      const result = await sendCommandToFigma("get_selection");
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result)
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error getting selection: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "read_my_design",
  "Get detailed information about the current selection in Figma, including all node details",
  {},
  async () => {
    try {
      const result = await sendCommandToFigma("read_my_design", {});
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result)
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error getting node info: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "get_node_info",
  "Get detailed information about a specific node in Figma",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node to get information about")
  },
  async ({ nodeId }) => {
    try {
      const result = await sendCommandToFigma("get_node_info", { nodeId });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(filterFigmaNode(result))
          }
        ]
      };
    } catch (error) {
      return toolFailureText(
        `Error getting node info: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
);
function rgbaToHex(color) {
  if (color.startsWith("#")) {
    return color;
  }
  const r = Math.round(color.r * 255);
  const g = Math.round(color.g * 255);
  const b = Math.round(color.b * 255);
  const a = Math.round(color.a * 255);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}${a === 255 ? "" : a.toString(16).padStart(2, "0")}`;
}
function filterFigmaNode(node) {
  if (node.type === "VECTOR") {
    return null;
  }
  const filtered = {
    id: node.id,
    name: node.name,
    type: node.type
  };
  if (node.fills && node.fills.length > 0) {
    filtered.fills = node.fills.map((fill) => {
      const processedFill = { ...fill };
      delete processedFill.boundVariables;
      delete processedFill.imageRef;
      if (processedFill.gradientStops) {
        processedFill.gradientStops = processedFill.gradientStops.map((stop) => {
          const processedStop = { ...stop };
          if (processedStop.color) {
            processedStop.color = rgbaToHex(processedStop.color);
          }
          delete processedStop.boundVariables;
          return processedStop;
        });
      }
      if (processedFill.color) {
        processedFill.color = rgbaToHex(processedFill.color);
      }
      return processedFill;
    });
  }
  if (node.strokes && node.strokes.length > 0) {
    filtered.strokes = node.strokes.map((stroke) => {
      const processedStroke = { ...stroke };
      delete processedStroke.boundVariables;
      if (processedStroke.color) {
        processedStroke.color = rgbaToHex(processedStroke.color);
      }
      return processedStroke;
    });
  }
  if (node.cornerRadius !== void 0) {
    filtered.cornerRadius = node.cornerRadius;
  }
  if (node.absoluteBoundingBox) {
    filtered.absoluteBoundingBox = node.absoluteBoundingBox;
  }
  if (node.characters) {
    filtered.characters = node.characters;
  }
  if (node.style) {
    filtered.style = {
      fontFamily: node.style.fontFamily,
      fontStyle: node.style.fontStyle,
      fontWeight: node.style.fontWeight,
      fontSize: node.style.fontSize,
      textAlignHorizontal: node.style.textAlignHorizontal,
      letterSpacing: node.style.letterSpacing,
      lineHeightPx: node.style.lineHeightPx
    };
  }
  if (node.children) {
    filtered.children = node.children.map((child) => filterFigmaNode(child)).filter((child) => child !== null);
  }
  return filtered;
}
registerTool(
  "get_nodes_info",
  "Get detailed information about multiple nodes in Figma",
  {
    nodeIds: import_zod4.z.array(import_zod4.z.string()).describe("Array of node IDs to get information about")
  },
  async ({ nodeIds }) => {
    try {
      const results = await readNodesInfo(
        {
          sendCommand: async (command, params) => await sendCommandToFigma(command, params)
        },
        nodeIds
      );
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              results.map((result) => filterFigmaNode(result.document))
            )
          }
        ]
      };
    } catch (error) {
      return toolFailureText(
        `Error getting nodes info: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
);
registerTool(
  "create_rectangle",
  "Create a new rectangle in Figma",
  {
    x: import_zod4.z.number().describe("X position"),
    y: import_zod4.z.number().describe("Y position"),
    width: import_zod4.z.number().describe("Width of the rectangle"),
    height: import_zod4.z.number().describe("Height of the rectangle"),
    name: import_zod4.z.string().optional().describe("Optional name for the rectangle"),
    cornerRadius: import_zod4.z.number().min(0).optional().describe("Optional non-negative corner radius"),
    parentId: import_zod4.z.string().optional().describe("Optional parent node ID to append the rectangle to"),
    pageId: pageIdField.optional().describe(
      "Optional target page ID. parentId takes precedence and must belong to this page when both are provided; does not change the visible page."
    )
  },
  async ({ x, y, width, height, name, cornerRadius, parentId, pageId }) => {
    try {
      const result = await sendCommandToFigma("create_rectangle", {
        x,
        y,
        width,
        height,
        name: name || "Rectangle",
        cornerRadius,
        parentId,
        pageId
      });
      return {
        content: [
          {
            type: "text",
            text: `Created rectangle "${JSON.stringify(result)}"`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error creating rectangle: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "create_frame",
  "Create a new frame in Figma",
  {
    x: import_zod4.z.number().describe("X position"),
    y: import_zod4.z.number().describe("Y position"),
    width: import_zod4.z.number().describe("Width of the frame"),
    height: import_zod4.z.number().describe("Height of the frame"),
    name: import_zod4.z.string().optional().describe("Optional name for the frame"),
    cornerRadius: import_zod4.z.number().min(0).optional().describe("Optional non-negative corner radius"),
    parentId: import_zod4.z.string().optional().describe("Optional parent node ID to append the frame to"),
    pageId: pageIdField.optional().describe(
      "Optional target page ID. parentId takes precedence and must belong to this page when both are provided; does not change the visible page."
    ),
    fillColor: import_zod4.z.object({
      r: import_zod4.z.number().min(0).max(1).describe("Red component (0-1)"),
      g: import_zod4.z.number().min(0).max(1).describe("Green component (0-1)"),
      b: import_zod4.z.number().min(0).max(1).describe("Blue component (0-1)"),
      a: import_zod4.z.number().min(0).max(1).optional().describe("Alpha component (0-1)")
    }).optional().describe("Fill color in RGBA format"),
    strokeColor: import_zod4.z.object({
      r: import_zod4.z.number().min(0).max(1).describe("Red component (0-1)"),
      g: import_zod4.z.number().min(0).max(1).describe("Green component (0-1)"),
      b: import_zod4.z.number().min(0).max(1).describe("Blue component (0-1)"),
      a: import_zod4.z.number().min(0).max(1).optional().describe("Alpha component (0-1)")
    }).optional().describe("Stroke color in RGBA format"),
    strokeWeight: import_zod4.z.number().positive().optional().describe("Stroke weight"),
    layoutMode: import_zod4.z.enum(["NONE", "HORIZONTAL", "VERTICAL"]).optional().describe("Auto-layout mode for the frame"),
    layoutWrap: import_zod4.z.enum(["NO_WRAP", "WRAP"]).optional().describe("Whether the auto-layout frame wraps its children"),
    paddingTop: import_zod4.z.number().optional().describe("Top padding for auto-layout frame"),
    paddingRight: import_zod4.z.number().optional().describe("Right padding for auto-layout frame"),
    paddingBottom: import_zod4.z.number().optional().describe("Bottom padding for auto-layout frame"),
    paddingLeft: import_zod4.z.number().optional().describe("Left padding for auto-layout frame"),
    primaryAxisAlignItems: import_zod4.z.enum(["MIN", "MAX", "CENTER", "SPACE_BETWEEN"]).optional().describe("Primary axis alignment for auto-layout frame. Note: When set to SPACE_BETWEEN, itemSpacing will be ignored as children will be evenly spaced."),
    counterAxisAlignItems: import_zod4.z.enum(["MIN", "MAX", "CENTER", "BASELINE"]).optional().describe("Counter axis alignment for auto-layout frame"),
    layoutSizingHorizontal: import_zod4.z.enum(["FIXED", "HUG", "FILL"]).optional().describe("Horizontal sizing mode for auto-layout frame"),
    layoutSizingVertical: import_zod4.z.enum(["FIXED", "HUG", "FILL"]).optional().describe("Vertical sizing mode for auto-layout frame"),
    itemSpacing: import_zod4.z.number().optional().describe("Distance between children in auto-layout frame. Note: This value will be ignored if primaryAxisAlignItems is set to SPACE_BETWEEN.")
  },
  async ({
    x,
    y,
    width,
    height,
    name,
    cornerRadius,
    parentId,
    pageId,
    fillColor,
    strokeColor,
    strokeWeight,
    layoutMode,
    layoutWrap,
    paddingTop,
    paddingRight,
    paddingBottom,
    paddingLeft,
    primaryAxisAlignItems,
    counterAxisAlignItems,
    layoutSizingHorizontal,
    layoutSizingVertical,
    itemSpacing
  }) => {
    try {
      const result = await sendCommandToFigma("create_frame", {
        x,
        y,
        width,
        height,
        name: name || "Frame",
        cornerRadius,
        parentId,
        pageId,
        fillColor: fillColor || { r: 1, g: 1, b: 1, a: 1 },
        strokeColor,
        strokeWeight,
        layoutMode,
        layoutWrap,
        paddingTop,
        paddingRight,
        paddingBottom,
        paddingLeft,
        primaryAxisAlignItems,
        counterAxisAlignItems,
        layoutSizingHorizontal,
        layoutSizingVertical,
        itemSpacing
      });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Created frame "${typedResult.name}" with ID: ${typedResult.id}. Use the ID as the parentId to appendChild inside this frame.`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error creating frame: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "create_text",
  "Create a new text element in Figma",
  {
    x: import_zod4.z.number().describe("X position"),
    y: import_zod4.z.number().describe("Y position"),
    text: import_zod4.z.string().describe("Text content"),
    fontSize: import_zod4.z.number().optional().describe("Font size (default: 14)"),
    fontWeight: import_zod4.z.number().optional().describe("Font weight (e.g., 400 for Regular, 700 for Bold)"),
    fontColor: import_zod4.z.object({
      r: import_zod4.z.number().min(0).max(1).describe("Red component (0-1)"),
      g: import_zod4.z.number().min(0).max(1).describe("Green component (0-1)"),
      b: import_zod4.z.number().min(0).max(1).describe("Blue component (0-1)"),
      a: import_zod4.z.number().min(0).max(1).optional().describe("Alpha component (0-1)")
    }).optional().describe("Font color in RGBA format"),
    name: import_zod4.z.string().optional().describe("Semantic layer name for the text node"),
    parentId: import_zod4.z.string().optional().describe("Optional parent node ID to append the text to"),
    pageId: pageIdField.optional().describe(
      "Optional target page ID. parentId takes precedence and must belong to this page when both are provided; does not change the visible page."
    )
  },
  async ({ x, y, text, fontSize, fontWeight, fontColor, name, parentId, pageId }) => {
    try {
      const result = await sendCommandToFigma("create_text", {
        x,
        y,
        text,
        fontSize: fontSize || 14,
        fontWeight: fontWeight || 400,
        fontColor: fontColor || { r: 0, g: 0, b: 0, a: 1 },
        name: name || "Text",
        parentId,
        pageId
      });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Created text "${typedResult.name}" with ID: ${typedResult.id}`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error creating text: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_fill_color",
  "Set the fill color of a node in Figma can be TextNode or FrameNode",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node to modify"),
    r: import_zod4.z.number().min(0).max(1).describe("Red component (0-1)"),
    g: import_zod4.z.number().min(0).max(1).describe("Green component (0-1)"),
    b: import_zod4.z.number().min(0).max(1).describe("Blue component (0-1)"),
    a: import_zod4.z.number().min(0).max(1).optional().describe("Alpha component (0-1)")
  },
  async ({ nodeId, r, g, b, a }) => {
    try {
      const result = await sendCommandToFigma("set_fill_color", {
        nodeId,
        color: { r, g, b, a: a || 1 }
      });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Set fill color of node "${typedResult.name}" to RGBA(${r}, ${g}, ${b}, ${a || 1})`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting fill color: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_stroke_color",
  "Set the stroke color of a node in Figma",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node to modify"),
    r: import_zod4.z.number().min(0).max(1).describe("Red component (0-1)"),
    g: import_zod4.z.number().min(0).max(1).describe("Green component (0-1)"),
    b: import_zod4.z.number().min(0).max(1).describe("Blue component (0-1)"),
    a: import_zod4.z.number().min(0).max(1).optional().describe("Alpha component (0-1)"),
    weight: import_zod4.z.number().positive().optional().describe("Stroke weight")
  },
  async ({ nodeId, r, g, b, a, weight }) => {
    try {
      const result = await sendCommandToFigma("set_stroke_color", {
        nodeId,
        color: { r, g, b, a: a || 1 },
        weight: weight || 1
      });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Set stroke color of node "${typedResult.name}" to RGBA(${r}, ${g}, ${b}, ${a || 1}) with weight ${weight || 1}`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting stroke color: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "move_node",
  "Move a node to a new position in Figma",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node to move"),
    x: import_zod4.z.number().describe("New X position"),
    y: import_zod4.z.number().describe("New Y position")
  },
  async ({ nodeId, x, y }) => {
    try {
      const result = await sendCommandToFigma("move_node", { nodeId, x, y });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Moved node "${typedResult.name}" to position (${x}, ${y})`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error moving node: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "clone_node",
  "Clone an existing node in Figma",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node to clone"),
    x: import_zod4.z.number().optional().describe("New X position for the clone"),
    y: import_zod4.z.number().optional().describe("New Y position for the clone")
  },
  async ({ nodeId, x, y }) => {
    try {
      const result = await sendCommandToFigma("clone_node", { nodeId, x, y });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Cloned node "${typedResult.name}" with new ID: ${typedResult.id}${x !== void 0 && y !== void 0 ? ` at position (${x}, ${y})` : ""}`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error cloning node: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "resize_node",
  "Resize a node in Figma",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node to resize"),
    width: import_zod4.z.number().positive().describe("New width"),
    height: import_zod4.z.number().positive().describe("New height")
  },
  async ({ nodeId, width, height }) => {
    try {
      const result = await sendCommandToFigma("resize_node", {
        nodeId,
        width,
        height
      });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Resized node "${typedResult.name}" to width ${width} and height ${height}`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error resizing node: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "delete_node",
  "Delete a node from Figma",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node to delete")
  },
  async ({ nodeId }) => {
    try {
      await sendCommandToFigma("delete_node", { nodeId });
      return {
        content: [
          {
            type: "text",
            text: `Deleted node with ID: ${nodeId}`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error deleting node: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "delete_multiple_nodes",
  "Delete multiple nodes from Figma at once",
  {
    nodeIds: import_zod4.z.array(import_zod4.z.string()).describe("Array of node IDs to delete")
  },
  async ({ nodeIds }) => {
    try {
      const result = await sendCommandToFigma("delete_multiple_nodes", { nodeIds });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result)
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error deleting multiple nodes: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "export_node_as_image",
  "Export a node as an image from Figma",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node to export"),
    format: import_zod4.z.enum(["PNG", "JPG", "SVG", "PDF"]).optional().describe("Export format"),
    scale: import_zod4.z.number().positive().optional().describe("Export scale")
  },
  async ({ nodeId, format, scale }) => {
    try {
      const result = await sendCommandToFigma(
        "export_node_as_image",
        {
          nodeId,
          format: format || "PNG",
          scale: scale || 1
        },
        { timeoutMs: 9e4 }
      );
      const typedResult = result;
      return {
        content: [
          {
            type: "image",
            data: typedResult.imageData,
            mimeType: typedResult.mimeType || "image/png"
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error exporting node as image: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_text_content",
  "Set the text content of an existing text node in Figma",
  {
    nodeId: import_zod4.z.string().describe("The ID of the text node to modify"),
    text: import_zod4.z.string().describe("New text content")
  },
  async ({ nodeId, text }) => {
    try {
      const result = await sendCommandToFigma("set_text_content", {
        nodeId,
        text
      });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Updated text content of node "${typedResult.name}" to "${text}"`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting text content: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "get_styles",
  "Get all styles from the current Figma document",
  {},
  async () => {
    try {
      const result = await sendCommandToFigma("get_styles");
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result)
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error getting styles: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "get_local_components",
  "Get local components from selected pages. With no page scope, scans all pages for backward compatibility.",
  pageScopeShape,
  async ({ pageId, pageIds }, extra) => {
    try {
      assertExclusivePageScope({ pageId, pageIds });
      const result = await sendCommandToFigma(
        "get_local_components",
        {
          pageId,
          pageIds
        },
        { onProgress: (progress) => forwardMcpProgress(extra, progress) }
      );
      return {
        content: [{ type: "text", text: JSON.stringify(result) }]
      };
    } catch (error) {
      return toolFailureText(`Error getting local components: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "get_annotations",
  "Get all annotations in the current document or specific node",
  {
    nodeId: import_zod4.z.string().describe("node ID to get annotations for specific node"),
    includeCategories: import_zod4.z.boolean().optional().default(true).describe("Whether to include category information")
  },
  async ({ nodeId, includeCategories }) => {
    try {
      const result = await sendCommandToFigma("get_annotations", {
        nodeId,
        includeCategories
      });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result)
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error getting annotations: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_annotation",
  "Create or update an annotation",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node to annotate"),
    annotationId: import_zod4.z.string().optional().describe("The ID of the annotation to update (if updating existing annotation)"),
    labelMarkdown: import_zod4.z.string().describe("The annotation text in markdown format"),
    categoryId: import_zod4.z.string().optional().describe("The ID of the annotation category"),
    properties: import_zod4.z.array(import_zod4.z.object({
      type: import_zod4.z.string()
    })).optional().describe("Additional properties for the annotation")
  },
  async ({ nodeId, annotationId, labelMarkdown, categoryId, properties }) => {
    try {
      const result = await sendCommandToFigma("set_annotation", {
        nodeId,
        annotationId,
        labelMarkdown,
        categoryId,
        properties
      });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result)
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting annotation: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_multiple_annotations",
  "Set multiple annotations parallelly in a node",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node containing the elements to annotate"),
    annotations: import_zod4.z.array(
      import_zod4.z.object({
        nodeId: import_zod4.z.string().describe("The ID of the node to annotate"),
        labelMarkdown: import_zod4.z.string().describe("The annotation text in markdown format"),
        categoryId: import_zod4.z.string().optional().describe("The ID of the annotation category"),
        annotationId: import_zod4.z.string().optional().describe("The ID of the annotation to update (if updating existing annotation)"),
        properties: import_zod4.z.array(import_zod4.z.object({
          type: import_zod4.z.string()
        })).optional().describe("Additional properties for the annotation")
      })
    ).describe("Array of annotations to apply")
  },
  async ({ nodeId, annotations }, extra) => {
    try {
      if (!annotations || annotations.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: "No annotations provided"
            }
          ]
        };
      }
      const initialStatus = {
        type: "text",
        text: `Starting annotation process for ${annotations.length} nodes. This will be processed in batches of 5...`
      };
      let totalProcessed = 0;
      const totalToProcess = annotations.length;
      const result = await sendCommandToFigma(
        "set_multiple_annotations",
        { nodeId, annotations },
        { onProgress: (progress) => forwardMcpProgress(extra, progress) }
      );
      const typedResult = result;
      const success = typedResult.annotationsApplied && typedResult.annotationsApplied > 0;
      const progressText = `
      Annotation process completed:
      - ${typedResult.annotationsApplied || 0} of ${totalToProcess} successfully applied
      - ${typedResult.annotationsFailed || 0} failed
      - Processed in ${typedResult.completedInChunks || 1} batches
      `;
      const detailedResults = typedResult.results || [];
      const failedResults = detailedResults.filter((item) => !item.success);
      let detailedResponse = "";
      if (failedResults.length > 0) {
        detailedResponse = `

Nodes that failed:
${failedResults.map(
          (item) => `- ${item.nodeId}: ${item.error || "Unknown error"}`
        ).join("\n")}`;
      }
      return {
        content: [
          initialStatus,
          {
            type: "text",
            text: progressText + detailedResponse
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting multiple annotations: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "create_component_instance",
  "Create an instance of a component in Figma. For LOCAL components (from get_local_components), use componentId with the id field. For published LIBRARY components, use componentKey with the publishedKey field.",
  {
    componentId: import_zod4.z.string().optional().describe("ID of a local component (use the id field from get_local_components result). Use this for unpublished/local components."),
    componentKey: import_zod4.z.string().optional().describe("Key of a published library component to instantiate (use the publishedKey field from get_local_components result). Only works for published components."),
    x: import_zod4.z.number().describe("X position"),
    y: import_zod4.z.number().describe("Y position"),
    parentId: import_zod4.z.string().optional().describe("Optional parent node ID to place the instance into"),
    pageId: pageIdField.optional().describe(
      "Optional target page ID. parentId takes precedence and must belong to this page when both are provided; does not change the visible page."
    )
  },
  async ({ componentId, componentKey, x, y, parentId, pageId }) => {
    try {
      const result = await sendCommandToFigma("create_component_instance", {
        componentId,
        componentKey,
        x,
        y,
        parentId,
        pageId
      });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(typedResult)
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error creating component instance: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "get_instance_overrides",
  "Get all override properties from a selected component instance. These overrides can be applied to other instances, which will swap them to match the source component.",
  {
    nodeId: import_zod4.z.string().optional().describe("Optional ID of the component instance to get overrides from. If not provided, currently selected instance will be used.")
  },
  async ({ nodeId }) => {
    try {
      const result = await sendCommandToFigma("get_instance_overrides", {
        instanceNodeId: nodeId || null
      });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: typedResult.success ? `Successfully got instance overrides: ${typedResult.message}` : `Failed to get instance overrides: ${typedResult.message}`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error copying instance overrides: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_instance_overrides",
  "Apply previously copied overrides to selected component instances. Target instances will be swapped to the source component and all copied override properties will be applied.",
  {
    sourceInstanceId: import_zod4.z.string().describe("ID of the source component instance"),
    targetNodeIds: import_zod4.z.array(import_zod4.z.string()).describe("Array of target instance IDs. Currently selected instances will be used.")
  },
  async ({ sourceInstanceId, targetNodeIds }) => {
    try {
      const result = await sendCommandToFigma("set_instance_overrides", {
        sourceInstanceId,
        targetNodeIds: targetNodeIds || []
      });
      const typedResult = result;
      if (typedResult.success) {
        const successCount = typedResult.results?.filter((r) => r.success).length || 0;
        return {
          content: [
            {
              type: "text",
              text: `Successfully applied ${typedResult.totalCount || 0} overrides to ${successCount} instances.`
            }
          ]
        };
      } else {
        return {
          content: [
            {
              type: "text",
              text: `Failed to set instance overrides: ${typedResult.message}`
            }
          ]
        };
      }
    } catch (error) {
      return toolFailureText(`Error setting instance overrides: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_corner_radius",
  "Set the corner radius of a node in Figma",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node to modify"),
    radius: import_zod4.z.number().min(0).describe("Corner radius value"),
    corners: import_zod4.z.array(import_zod4.z.boolean()).length(4).optional().describe(
      "Optional array of 4 booleans to specify which corners to round [topLeft, topRight, bottomRight, bottomLeft]"
    )
  },
  async ({ nodeId, radius, corners }) => {
    try {
      const result = await sendCommandToFigma("set_corner_radius", {
        nodeId,
        radius,
        corners: corners || [true, true, true, true]
      });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Set corner radius of node "${typedResult.name}" to ${radius}px`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting corner radius: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
server.prompt(
  "design_strategy",
  "Best practices for working with Figma designs",
  (extra) => {
    return {
      messages: [
        {
          role: "assistant",
          content: {
            type: "text",
            text: `When working with Figma designs, follow these best practices:

1. Start with Document Structure:
   - Call get_document_info() once after joining the channel.
   - Retain the returned page IDs and reuse them instead of rescanning all pages.
   - Use get_page_info(pageId) or page-scoped searches only for pages needed by the task.
   - Use switch_page(pageId) only when the user needs the visible canvas to change.
   - Plan your layout hierarchy before creating elements.
   - Create a main container frame for each screen/section.

2. Naming Conventions:
   - Use descriptive, semantic names for all elements
   - Follow a consistent naming pattern (e.g., "Login Screen", "Logo Container", "Email Input")
   - Group related elements with meaningful names

3. Layout Hierarchy:
   - Create parent frames first, then add child elements
   - For forms/login screens:
     * Start with the main screen container frame
     * Create a logo container at the top
     * Group input fields in their own containers
     * Place action buttons (login, submit) after inputs
     * Add secondary elements (forgot password, signup links) last

4. Input Fields Structure:
   - Create a container frame for each input field
   - Include a label text above or inside the input
   - Group related inputs (e.g., username/password) together

5. Element Creation:
   - Use create_frame() for containers and input fields
   - Use create_text() for labels, buttons text, and links
   - Set appropriate colors and styles:
     * Use fillColor for backgrounds
     * Use strokeColor for borders
     * Set proper fontWeight for different text elements

6. Mofifying existing elements:
  - use set_text_content() to modify text content.

7. Visual Hierarchy:
   - Position elements in logical reading order (top to bottom)
   - Maintain consistent spacing between elements
   - Use appropriate font sizes for different text types:
     * Larger for headings/welcome text
     * Medium for input labels
     * Standard for button text
     * Smaller for helper text/links

8. Best Practices:
   - Verify each creation with get_node_info()
   - Use parentId to maintain proper hierarchy
   - Group related elements together in frames
   - Keep consistent spacing and alignment

Example Login Screen Structure:
- Login Screen (main frame)
  - Logo Container (frame)
    - Logo (image/text)
  - Welcome Text (text)
  - Input Container (frame)
    - Email Input (frame)
      - Email Label (text)
      - Email Field (frame)
    - Password Input (frame)
      - Password Label (text)
      - Password Field (frame)
  - Login Button (frame)
    - Button Text (text)
  - Helper Links (frame)
    - Forgot Password (text)
    - Don't have account (text)`
          }
        }
      ],
      description: "Best practices for working with Figma designs"
    };
  }
);
server.prompt(
  "read_design_strategy",
  "Best practices for reading Figma designs",
  (extra) => {
    return {
      messages: [
        {
          role: "assistant",
          content: {
            type: "text",
            text: `When reading Figma designs, follow these best practices:

1. Start with selection:
   - First use read_my_design() to understand the current selection
   - If no selection ask user to select single or multiple nodes
`
          }
        }
      ],
      description: "Best practices for reading Figma designs"
    };
  }
);
registerTool(
  "scan_text_nodes",
  "Scan all text nodes in the selected Figma node",
  {
    nodeId: import_zod4.z.string().optional().describe("Optional node root; cannot be combined with pageId or pageIds"),
    ...pageScopeShape
  },
  async ({ nodeId, pageId, pageIds }, extra) => {
    try {
      assertExclusivePageScope({ pageId, pageIds });
      if (nodeId && (pageId || pageIds)) {
        throw new Error("nodeId cannot be combined with pageId or pageIds");
      }
      if (!nodeId && !pageId && !pageIds) {
        throw new Error("Provide nodeId, pageId, or pageIds");
      }
      const initialStatus = {
        type: "text",
        text: "Starting text node scanning. This may take a moment for large designs..."
      };
      const result = await sendCommandToFigma(
        "scan_text_nodes",
        {
          nodeId,
          pageId,
          pageIds,
          useChunking: true,
          chunkSize: 10
        },
        { onProgress: (progress) => forwardMcpProgress(extra, progress) }
      );
      if (result && typeof result === "object" && "chunks" in result) {
        const typedResult = result;
        const summaryText = `
        Scan completed:
        - Found ${typedResult.totalNodes} text nodes
        - Processed in ${typedResult.chunks} chunks
        `;
        return {
          content: [
            initialStatus,
            {
              type: "text",
              text: summaryText
            },
            {
              type: "text",
              text: JSON.stringify(typedResult.textNodes, null, 2)
            }
          ]
        };
      }
      return {
        content: [
          initialStatus,
          {
            type: "text",
            text: JSON.stringify(result, null, 2)
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error scanning text nodes: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "scan_nodes_by_types",
  "Scan for child nodes with specific types in the selected Figma node",
  {
    nodeId: import_zod4.z.string().optional().describe("Optional node root; cannot be combined with pageId or pageIds"),
    ...pageScopeShape,
    types: import_zod4.z.array(import_zod4.z.string()).min(1).describe("Node types to find, such as COMPONENT or FRAME")
  },
  async ({ nodeId, pageId, pageIds, types }, extra) => {
    try {
      assertExclusivePageScope({ pageId, pageIds });
      if (nodeId && (pageId || pageIds)) {
        throw new Error("nodeId cannot be combined with pageId or pageIds");
      }
      if (!nodeId && !pageId && !pageIds) {
        throw new Error("Provide nodeId, pageId, or pageIds");
      }
      const initialStatus = {
        type: "text",
        text: `Starting node type scanning for types: ${types.join(", ")}...`
      };
      const result = await sendCommandToFigma(
        "scan_nodes_by_types",
        { nodeId, pageId, pageIds, types },
        { onProgress: (progress) => forwardMcpProgress(extra, progress) }
      );
      if (result && typeof result === "object" && "matchingNodes" in result) {
        const typedResult = result;
        const summaryText = `Scan completed: Found ${typedResult.count} nodes matching types: ${typedResult.searchedTypes.join(", ")}`;
        return {
          content: [
            initialStatus,
            {
              type: "text",
              text: summaryText
            },
            {
              type: "text",
              text: JSON.stringify(typedResult.matchingNodes, null, 2)
            }
          ]
        };
      }
      return {
        content: [
          initialStatus,
          {
            type: "text",
            text: JSON.stringify(result, null, 2)
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error scanning nodes by types: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
server.prompt(
  "text_replacement_strategy",
  "Systematic approach for replacing text in Figma designs",
  (extra) => {
    return {
      messages: [
        {
          role: "assistant",
          content: {
            type: "text",
            text: `# Intelligent Text Replacement Strategy

## 1. Analyze Design & Identify Structure
- Scan text nodes to understand the overall structure of the design
- Use AI pattern recognition to identify logical groupings:
  * Tables (rows, columns, headers, cells)
  * Lists (items, headers, nested lists)
  * Card groups (similar cards with recurring text fields)
  * Forms (labels, input fields, validation text)
  * Navigation (menu items, breadcrumbs)
\`\`\`
scan_text_nodes(nodeId: "node-id")
get_node_info(nodeId: "node-id")  // optional
\`\`\`

## 2. Strategic Chunking for Complex Designs
- Divide replacement tasks into logical content chunks based on design structure
- Use one of these chunking strategies that best fits the design:
  * **Structural Chunking**: Table rows/columns, list sections, card groups
  * **Spatial Chunking**: Top-to-bottom, left-to-right in screen areas
  * **Semantic Chunking**: Content related to the same topic or functionality
  * **Component-Based Chunking**: Process similar component instances together

## 3. Progressive Replacement with Verification
- Create a safe copy of the node for text replacement
- Replace text chunk by chunk with continuous progress updates
- After each chunk is processed:
  * Export that section as a small, manageable image
  * Verify text fits properly and maintain design integrity
  * Fix issues before proceeding to the next chunk

\`\`\`
// Clone the node to create a safe copy
clone_node(nodeId: "selected-node-id", x: [new-x], y: [new-y])

// Replace text chunk by chunk
set_multiple_text_contents(
  nodeId: "parent-node-id", 
  text: [
    { nodeId: "node-id-1", text: "New text 1" },
    // More nodes in this chunk...
  ]
)

// Verify chunk with small, targeted image exports
export_node_as_image(nodeId: "chunk-node-id", format: "PNG", scale: 0.5)
\`\`\`

## 4. Intelligent Handling for Table Data
- For tabular content:
  * Process one row or column at a time
  * Maintain alignment and spacing between cells
  * Consider conditional formatting based on cell content
  * Preserve header/data relationships

## 5. Smart Text Adaptation
- Adaptively handle text based on container constraints:
  * Auto-detect space constraints and adjust text length
  * Apply line breaks at appropriate linguistic points
  * Maintain text hierarchy and emphasis
  * Consider font scaling for critical content that must fit

## 6. Progressive Feedback Loop
- Establish a continuous feedback loop during replacement:
  * Real-time progress updates (0-100%)
  * Small image exports after each chunk for verification
  * Issues identified early and resolved incrementally
  * Quick adjustments applied to subsequent chunks

## 7. Final Verification & Context-Aware QA
- After all chunks are processed:
  * Export the entire design at reduced scale for final verification
  * Check for cross-chunk consistency issues
  * Verify proper text flow between different sections
  * Ensure design harmony across the full composition

## 8. Chunk-Specific Export Scale Guidelines
- Scale exports appropriately based on chunk size:
  * Small chunks (1-5 elements): scale 1.0
  * Medium chunks (6-20 elements): scale 0.7
  * Large chunks (21-50 elements): scale 0.5
  * Very large chunks (50+ elements): scale 0.3
  * Full design verification: scale 0.2

## Sample Chunking Strategy for Common Design Types

### Tables
- Process by logical rows (5-10 rows per chunk)
- Alternative: Process by column for columnar analysis
- Tip: Always include header row in first chunk for reference

### Card Lists
- Group 3-5 similar cards per chunk
- Process entire cards to maintain internal consistency
- Verify text-to-image ratio within cards after each chunk

### Forms
- Group related fields (e.g., "Personal Information", "Payment Details")
- Process labels and input fields together
- Ensure validation messages and hints are updated with their fields

### Navigation & Menus
- Process hierarchical levels together (main menu, submenu)
- Respect information architecture relationships
- Verify menu fit and alignment after replacement

## Best Practices
- **Preserve Design Intent**: Always prioritize design integrity
- **Structural Consistency**: Maintain alignment, spacing, and hierarchy
- **Visual Feedback**: Verify each chunk visually before proceeding
- **Incremental Improvement**: Learn from each chunk to improve subsequent ones
- **Balance Automation & Control**: Let AI handle repetitive replacements but maintain oversight
- **Respect Content Relationships**: Keep related content consistent across chunks

Remember that text is never just text?\u904A\uCB3D's a core design element that must work harmoniously with the overall composition. This chunk-based strategy allows you to methodically transform text while maintaining design integrity.`
          }
        }
      ],
      description: "Systematic approach for replacing text in Figma designs"
    };
  }
);
registerTool(
  "set_multiple_text_contents",
  "Set multiple text contents parallelly in a node",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node containing the text nodes to replace"),
    text: import_zod4.z.array(
      import_zod4.z.object({
        nodeId: import_zod4.z.string().describe("The ID of the text node"),
        text: import_zod4.z.string().describe("The replacement text")
      })
    ).describe("Array of text node IDs and their replacement texts")
  },
  async ({ nodeId, text }, extra) => {
    try {
      if (!text || text.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: "No text provided"
            }
          ]
        };
      }
      const initialStatus = {
        type: "text",
        text: `Starting text replacement for ${text.length} nodes. This will be processed in batches of 5...`
      };
      let totalProcessed = 0;
      const totalToProcess = text.length;
      const result = await sendCommandToFigma(
        "set_multiple_text_contents",
        { nodeId, text },
        { onProgress: (progress) => forwardMcpProgress(extra, progress) }
      );
      const typedResult = result;
      const success = typedResult.replacementsApplied && typedResult.replacementsApplied > 0;
      const progressText = `
      Text replacement completed:
      - ${typedResult.replacementsApplied || 0} of ${totalToProcess} successfully updated
      - ${typedResult.replacementsFailed || 0} failed
      - Processed in ${typedResult.completedInChunks || 1} batches
      `;
      const detailedResults = typedResult.results || [];
      const failedResults = detailedResults.filter((item) => !item.success);
      let detailedResponse = "";
      if (failedResults.length > 0) {
        detailedResponse = `

Nodes that failed:
${failedResults.map(
          (item) => `- ${item.nodeId}: ${item.error || "Unknown error"}`
        ).join("\n")}`;
      }
      return {
        content: [
          initialStatus,
          {
            type: "text",
            text: progressText + detailedResponse
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting multiple text contents: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
server.prompt(
  "annotation_conversion_strategy",
  "Strategy for converting manual annotations to Figma's native annotations",
  (extra) => {
    return {
      messages: [
        {
          role: "assistant",
          content: {
            type: "text",
            text: `# Automatic Annotation Conversion
            
## Process Overview

The process of converting manual annotations (numbered/alphabetical indicators with connected descriptions) to Figma's native annotations:

1. Get selected frame/component information
2. Scan and collect all annotation text nodes
3. Scan target UI elements (components, instances, frames)
4. Match annotations to appropriate UI elements
5. Apply native Figma annotations

## Step 1: Get Selection and Initial Setup

First, get the selected frame or component that contains annotations:

\`\`\`typescript
// Get the selected frame/component
const selection = await get_selection();
const selectedNodeId = selection[0].id

// Get available annotation categories for later use
const annotationData = await get_annotations({
  nodeId: selectedNodeId,
  includeCategories: true
});
const categories = annotationData.categories;
\`\`\`

## Step 2: Scan Annotation Text Nodes

Scan all text nodes to identify annotations and their descriptions:

\`\`\`typescript
// Get all text nodes in the selection
const textNodes = await scan_text_nodes({
  nodeId: selectedNodeId
});

// Filter and group annotation markers and descriptions

// Markers typically have these characteristics:
// - Short text content (usually single digit/letter)
// - Specific font styles (often bold)
// - Located in a container with "Marker" or "Dot" in the name
// - Have a clear naming pattern (e.g., "1", "2", "3" or "A", "B", "C")


// Identify description nodes
// Usually longer text nodes near markers or with matching numbers in path
  
\`\`\`

## Step 3: Scan Target UI Elements

Get all potential target elements that annotations might refer to:

\`\`\`typescript
// Scan for all UI elements that could be annotation targets
const targetNodes = await scan_nodes_by_types({
  nodeId: selectedNodeId,
  types: [
    "COMPONENT",
    "INSTANCE",
    "FRAME"
  ]
});
\`\`\`

## Step 4: Match Annotations to Targets

Match each annotation to its target UI element using these strategies in order of priority:

1. **Path-Based Matching**:
   - Look at the marker's parent container name in the Figma layer hierarchy
   - Remove any "Marker:" or "Annotation:" prefixes from the parent name
   - Find UI elements that share the same parent name or have it in their path
   - This works well when markers are grouped with their target elements

2. **Name-Based Matching**:
   - Extract key terms from the annotation description
   - Look for UI elements whose names contain these key terms
   - Consider both exact matches and semantic similarities
   - Particularly effective for form fields, buttons, and labeled components

3. **Proximity-Based Matching** (fallback):
   - Calculate the center point of the marker
   - Find the closest UI element by measuring distances to element centers
   - Consider the marker's position relative to nearby elements
   - Use this method when other matching strategies fail

Additional Matching Considerations:
- Give higher priority to matches found through path-based matching
- Consider the type of UI element when evaluating matches
- Take into account the annotation's context and content
- Use a combination of strategies for more accurate matching

## Step 5: Apply Native Annotations

Convert matched annotations to Figma's native annotations using batch processing:

\`\`\`typescript
// Prepare annotations array for batch processing
const annotationsToApply = Object.values(annotations).map(({ marker, description }) => {
  // Find target using multiple strategies
  const target = 
    findTargetByPath(marker, targetNodes) ||
    findTargetByName(description, targetNodes) ||
    findTargetByProximity(marker, targetNodes);
  
  if (target) {
    // Determine appropriate category based on content
    const category = determineCategory(description.characters, categories);

    // Determine appropriate additional annotationProperty based on content
    const annotationProperty = determineProperties(description.characters, target.type);
    
    return {
      nodeId: target.id,
      labelMarkdown: description.characters,
      categoryId: category.id,
      properties: annotationProperty
    };
  }
  return null;
}).filter(Boolean); // Remove null entries

// Apply annotations in batches using set_multiple_annotations
if (annotationsToApply.length > 0) {
  await set_multiple_annotations({
    nodeId: selectedNodeId,
    annotations: annotationsToApply
  });
}
\`\`\`


This strategy focuses on practical implementation based on real-world usage patterns, emphasizing the importance of handling various UI elements as annotation targets, not just text nodes.`
          }
        }
      ],
      description: "Strategy for converting manual annotations to Figma's native annotations"
    };
  }
);
server.prompt(
  "swap_overrides_instances",
  "Guide to swap instance overrides between instances",
  (extra) => {
    return {
      messages: [
        {
          role: "assistant",
          content: {
            type: "text",
            text: `# Swap Component Instance and Override Strategy

## Overview
This strategy enables transferring content and property overrides from a source instance to one or more target instances in Figma, maintaining design consistency while reducing manual work.

## Step-by-Step Process

### 1. Selection Analysis
- Use \`get_selection()\` to identify the parent component or selected instances
- For parent components, scan for instances with \`scan_nodes_by_types({ nodeId: "parent-id", types: ["INSTANCE"] })\`
- Identify custom slots by name patterns (e.g. "Custom Slot*" or "Instance Slot") or by examining text content
- Determine which is the source instance (with content to copy) and which are targets (where to apply content)

### 2. Extract Source Overrides
- Use \`get_instance_overrides()\` to extract customizations from the source instance
- This captures text content, property values, and style overrides
- Command syntax: \`get_instance_overrides({ nodeId: "source-instance-id" })\`
- Look for successful response like "Got component information from [instance name]"

### 3. Apply Overrides to Targets
- Apply captured overrides using \`set_instance_overrides()\`
- Command syntax:
  \`\`\`
  set_instance_overrides({
    sourceInstanceId: "source-instance-id", 
    targetNodeIds: ["target-id-1", "target-id-2", ...]
  })
  \`\`\`

### 4. Verification
- Verify results with \`get_node_info()\` or \`read_my_design()\`
- Confirm text content and style overrides have transferred successfully

## Key Tips
- Always join the appropriate channel first with \`join_channel()\`
- When working with multiple targets, check the full selection with \`get_selection()\`
- Preserve component relationships by using instance overrides rather than direct text manipulation`
          }
        }
      ],
      description: "Strategy for transferring overrides between component instances in Figma"
    };
  }
);
registerTool(
  "set_layout_mode",
  "Set the layout mode and wrap behavior of a frame in Figma",
  {
    nodeId: import_zod4.z.string().describe("The ID of the frame to modify"),
    layoutMode: import_zod4.z.enum(["NONE", "HORIZONTAL", "VERTICAL"]).describe("Layout mode for the frame"),
    layoutWrap: import_zod4.z.enum(["NO_WRAP", "WRAP"]).optional().describe("Whether the auto-layout frame wraps its children")
  },
  async ({ nodeId, layoutMode, layoutWrap }) => {
    try {
      const result = await sendCommandToFigma("set_layout_mode", {
        nodeId,
        layoutMode,
        layoutWrap: layoutWrap || "NO_WRAP"
      });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Set layout mode of frame "${typedResult.name}" to ${layoutMode}${layoutWrap ? ` with ${layoutWrap}` : ""}`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting layout mode: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_padding",
  "Set padding values for an auto-layout frame in Figma",
  {
    nodeId: import_zod4.z.string().describe("The ID of the frame to modify"),
    paddingTop: import_zod4.z.number().optional().describe("Top padding value"),
    paddingRight: import_zod4.z.number().optional().describe("Right padding value"),
    paddingBottom: import_zod4.z.number().optional().describe("Bottom padding value"),
    paddingLeft: import_zod4.z.number().optional().describe("Left padding value")
  },
  async ({ nodeId, paddingTop, paddingRight, paddingBottom, paddingLeft }) => {
    try {
      const result = await sendCommandToFigma("set_padding", {
        nodeId,
        paddingTop,
        paddingRight,
        paddingBottom,
        paddingLeft
      });
      const typedResult = result;
      const paddingMessages = [];
      if (paddingTop !== void 0) paddingMessages.push(`top: ${paddingTop}`);
      if (paddingRight !== void 0) paddingMessages.push(`right: ${paddingRight}`);
      if (paddingBottom !== void 0) paddingMessages.push(`bottom: ${paddingBottom}`);
      if (paddingLeft !== void 0) paddingMessages.push(`left: ${paddingLeft}`);
      const paddingText = paddingMessages.length > 0 ? `padding (${paddingMessages.join(", ")})` : "padding";
      return {
        content: [
          {
            type: "text",
            text: `Set ${paddingText} for frame "${typedResult.name}"`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting padding: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_axis_align",
  "Set primary and counter axis alignment for an auto-layout frame in Figma",
  {
    nodeId: import_zod4.z.string().describe("The ID of the frame to modify"),
    primaryAxisAlignItems: import_zod4.z.enum(["MIN", "MAX", "CENTER", "SPACE_BETWEEN"]).optional().describe("Primary axis alignment (MIN/MAX = left/right in horizontal, top/bottom in vertical). Note: When set to SPACE_BETWEEN, itemSpacing will be ignored as children will be evenly spaced."),
    counterAxisAlignItems: import_zod4.z.enum(["MIN", "MAX", "CENTER", "BASELINE"]).optional().describe("Counter axis alignment (MIN/MAX = top/bottom in horizontal, left/right in vertical)")
  },
  async ({ nodeId, primaryAxisAlignItems, counterAxisAlignItems }) => {
    try {
      const result = await sendCommandToFigma("set_axis_align", {
        nodeId,
        primaryAxisAlignItems,
        counterAxisAlignItems
      });
      const typedResult = result;
      const alignMessages = [];
      if (primaryAxisAlignItems !== void 0) alignMessages.push(`primary: ${primaryAxisAlignItems}`);
      if (counterAxisAlignItems !== void 0) alignMessages.push(`counter: ${counterAxisAlignItems}`);
      const alignText = alignMessages.length > 0 ? `axis alignment (${alignMessages.join(", ")})` : "axis alignment";
      return {
        content: [
          {
            type: "text",
            text: `Set ${alignText} for frame "${typedResult.name}"`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting axis alignment: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_layout_sizing",
  "Set horizontal and vertical sizing modes for an auto-layout frame in Figma",
  {
    nodeId: import_zod4.z.string().describe("The ID of the frame to modify"),
    layoutSizingHorizontal: import_zod4.z.enum(["FIXED", "HUG", "FILL"]).optional().describe("Horizontal sizing mode (HUG for frames/text only, FILL for auto-layout children only)"),
    layoutSizingVertical: import_zod4.z.enum(["FIXED", "HUG", "FILL"]).optional().describe("Vertical sizing mode (HUG for frames/text only, FILL for auto-layout children only)")
  },
  async ({ nodeId, layoutSizingHorizontal, layoutSizingVertical }) => {
    try {
      const result = await sendCommandToFigma("set_layout_sizing", {
        nodeId,
        layoutSizingHorizontal,
        layoutSizingVertical
      });
      const typedResult = result;
      const sizingMessages = [];
      if (layoutSizingHorizontal !== void 0) sizingMessages.push(`horizontal: ${layoutSizingHorizontal}`);
      if (layoutSizingVertical !== void 0) sizingMessages.push(`vertical: ${layoutSizingVertical}`);
      const sizingText = sizingMessages.length > 0 ? `layout sizing (${sizingMessages.join(", ")})` : "layout sizing";
      return {
        content: [
          {
            type: "text",
            text: `Set ${sizingText} for frame "${typedResult.name}"`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting layout sizing: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_item_spacing",
  "Set distance between children in an auto-layout frame",
  {
    nodeId: import_zod4.z.string().describe("The ID of the frame to modify"),
    itemSpacing: import_zod4.z.number().optional().describe("Distance between children. Note: This value will be ignored if primaryAxisAlignItems is set to SPACE_BETWEEN."),
    counterAxisSpacing: import_zod4.z.number().optional().describe("Distance between wrapped rows/columns. Only works when layoutWrap is set to WRAP.")
  },
  async ({ nodeId, itemSpacing, counterAxisSpacing }) => {
    try {
      const params = { nodeId };
      if (itemSpacing !== void 0) params.itemSpacing = itemSpacing;
      if (counterAxisSpacing !== void 0) params.counterAxisSpacing = counterAxisSpacing;
      const result = await sendCommandToFigma("set_item_spacing", params);
      const typedResult = result;
      let message = `Updated spacing for frame "${typedResult.name}":`;
      if (itemSpacing !== void 0) message += ` itemSpacing=${itemSpacing}`;
      if (counterAxisSpacing !== void 0) message += ` counterAxisSpacing=${counterAxisSpacing}`;
      return {
        content: [
          {
            type: "text",
            text: message
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting spacing: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "get_reactions",
  "Get Figma Prototyping Reactions from multiple nodes. CRITICAL: The output MUST be processed using the 'reaction_to_connector_strategy' prompt IMMEDIATELY to generate parameters for connector lines via the 'create_connections' tool.",
  {
    nodeIds: import_zod4.z.array(import_zod4.z.string()).describe("Array of node IDs to get reactions from")
  },
  async ({ nodeIds }, extra) => {
    try {
      const result = await sendCommandToFigma(
        "get_reactions",
        { nodeIds },
        { onProgress: (progress) => forwardMcpProgress(extra, progress) }
      );
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result)
          },
          {
            type: "text",
            text: "IMPORTANT: You MUST now use the reaction data above and follow the `reaction_to_connector_strategy` prompt to prepare the parameters for the `create_connections` tool call. This is a required next step."
          }
        ],
        followUp: {
          type: "prompt",
          prompt: "reaction_to_connector_strategy"
        }
      };
    } catch (error) {
      return toolFailureText(`Error getting reactions: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_default_connector",
  "Set a copied connector node as the default connector",
  {
    connectorId: import_zod4.z.string().optional().describe("The ID of the connector node to set as default")
  },
  async ({ connectorId }) => {
    try {
      const result = await sendCommandToFigma("set_default_connector", {
        connectorId
      });
      return {
        content: [
          {
            type: "text",
            text: `Default connector set: ${JSON.stringify(result)}`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting default connector: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "create_connections",
  "Create connections between nodes using the default connector style",
  {
    connections: import_zod4.z.array(import_zod4.z.object({
      startNodeId: import_zod4.z.string().describe("ID of the starting node"),
      endNodeId: import_zod4.z.string().describe("ID of the ending node"),
      text: import_zod4.z.string().optional().describe("Optional text to display on the connector")
    })).describe("Array of node connections to create")
  },
  async ({ connections }) => {
    try {
      if (!connections || connections.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: "No connections provided"
            }
          ]
        };
      }
      const result = await sendCommandToFigma("create_connections", {
        connections
      });
      return {
        content: [
          {
            type: "text",
            text: `Created ${connections.length} connections: ${JSON.stringify(result)}`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error creating connections: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_focus",
  "Focus a node by selecting it and scrolling to it. If the node is on another page, this visibly switches the Figma page.",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node to focus on")
  },
  async ({ nodeId }) => {
    try {
      const result = await sendCommandToFigma("set_focus", { nodeId });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Focused on node "${typedResult.name}" (ID: ${typedResult.id}) on page "${typedResult.pageName}" (${typedResult.pageId}). Visible page changed: ${typedResult.pageChanged}.`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting focus: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_selections",
  "Select multiple nodes from one page and scroll to show them. Nodes from different pages are rejected; another target page is visibly opened when required.",
  {
    nodeIds: import_zod4.z.array(import_zod4.z.string()).describe("Array of node IDs to select")
  },
  async ({ nodeIds }) => {
    try {
      const result = await sendCommandToFigma("set_selections", { nodeIds });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Selected ${typedResult.count} nodes on page "${typedResult.pageName}" (${typedResult.pageId}); visible page changed: ${typedResult.pageChanged}. Nodes: ${typedResult.selectedNodes.map((node) => `"${node.name}" (${node.id})`).join(", ")}`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting selections: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
server.prompt(
  "reaction_to_connector_strategy",
  "Strategy for converting Figma prototype reactions to connector lines using the output of 'get_reactions'",
  (extra) => {
    return {
      messages: [
        {
          role: "assistant",
          content: {
            type: "text",
            text: `# Strategy: Convert Figma Prototype Reactions to Connector Lines

## Goal
Process the JSON output from the \`get_reactions\` tool to generate an array of connection objects suitable for the \`create_connections\` tool. This visually represents prototype flows as connector lines on the Figma canvas.

## Input Data
You will receive JSON data from the \`get_reactions\` tool. This data contains an array of nodes, each with potential reactions. A typical reaction object looks like this:
\`\`\`json
{
  "trigger": { "type": "ON_CLICK" },
  "action": {
    "type": "NAVIGATE",
    "destinationId": "destination-node-id",
    "navigationTransition": { ... },
    "preserveScrollPosition": false
  }
}
\`\`\`

## Step-by-Step Process

### 1. Preparation & Context Gathering
   - **Action:** Call \`read_my_design\` on the relevant node(s) to get context about the nodes involved (names, types, etc.). This helps in generating meaningful connector labels later.
   - **Action:** Call \`set_default_connector\` **without** the \`connectorId\` parameter.
   - **Check Result:** Analyze the response from \`set_default_connector\`.
     - If it confirms a default connector is already set (e.g., "Default connector is already set"), proceed to Step 2.
     - If it indicates no default connector is set (e.g., "No default connector set..."), you **cannot** proceed with \`create_connections\` yet. Inform the user they need to manually copy a connector from FigJam, paste it onto the current page, select it, and then you can run \`set_default_connector({ connectorId: "SELECTED_NODE_ID" })\` before attempting \`create_connections\`. **Do not proceed to Step 2 until a default connector is confirmed.**

### 2. Filter and Transform Reactions from \`get_reactions\` Output
   - **Iterate:** Go through the JSON array provided by \`get_reactions\`. For each node in the array:
     - Iterate through its \`reactions\` array.
   - **Filter:** Keep only reactions where the \`action\` meets these criteria:
     - Has a \`type\` that implies a connection (e.g., \`NAVIGATE\`, \`OPEN_OVERLAY\`, \`SWAP_OVERLAY\`). **Ignore** types like \`CHANGE_TO\`, \`CLOSE_OVERLAY\`, etc.
     - Has a valid \`destinationId\` property.
   - **Extract:** For each valid reaction, extract the following information:
     - \`sourceNodeId\`: The ID of the node the reaction belongs to (from the outer loop).
     - \`destinationNodeId\`: The value of \`action.destinationId\`.
     - \`actionType\`: The value of \`action.type\`.
     - \`triggerType\`: The value of \`trigger.type\`.

### 3. Generate Connector Text Labels
   - **For each extracted connection:** Create a concise, descriptive text label string.
   - **Combine Information:** Use the \`actionType\`, \`triggerType\`, and potentially the names of the source/destination nodes (obtained from Step 1's \`read_my_design\` or by calling \`get_node_info\` if necessary) to generate the label.
   - **Example Labels:**
     - If \`triggerType\` is "ON_CLICK" and \`actionType\` is "NAVIGATE": "On click, navigate to [Destination Node Name]"
     - If \`triggerType\` is "ON_DRAG" and \`actionType\` is "OPEN_OVERLAY": "On drag, open [Destination Node Name] overlay"
   - **Keep it brief and informative.** Let this generated string be \`generatedText\`.

### 4. Prepare the \`connections\` Array for \`create_connections\`
   - **Structure:** Create a JSON array where each element is an object representing a connection.
   - **Format:** Each object in the array must have the following structure:
     \`\`\`json
     {
       "startNodeId": "sourceNodeId_from_step_2",
       "endNodeId": "destinationNodeId_from_step_2",
       "text": "generatedText_from_step_3"
     }
     \`\`\`
   - **Result:** This final array is the value you will pass to the \`connections\` parameter when calling the \`create_connections\` tool.

### 5. Execute Connection Creation
   - **Action:** Call the \`create_connections\` tool, passing the array generated in Step 4 as the \`connections\` argument.
   - **Verify:** Check the response from \`create_connections\` to confirm success or failure.

This detailed process ensures you correctly interpret the reaction data, prepare the necessary information, and use the appropriate tools to create the connector lines.`
          }
        }
      ],
      description: "Strategy for converting Figma prototype reactions to connector lines using the output of 'get_reactions'"
    };
  }
);
registerTool(
  "set_image_fill",
  "Fill a node with a validated PNG, JPEG, GIF, or WebP image up to 9MB. Remote URLs must resolve only to public HTTP(S) addresses.",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node to fill"),
    imagePath: import_zod4.z.string().optional().describe(
      "Absolute path to a local PNG, JPEG, GIF, or WebP image up to 9MB"
    ),
    imageUrl: import_zod4.z.string().optional().describe(
      "Public HTTP(S) URL for a PNG, JPEG, GIF, or WebP image up to 9MB; local and private network targets are rejected"
    ),
    imageBase64: import_zod4.z.string().optional().describe(
      "Base64-encoded PNG, JPEG, GIF, or WebP data up to 9MB, with or without a data URI prefix"
    ),
    scaleMode: import_zod4.z.enum(["FILL", "FIT", "CROP", "TILE"]).optional().describe("How the image fills the node (default: FILL)")
  },
  async ({ nodeId, imagePath, imageUrl, imageBase64, scaleMode }) => {
    try {
      const sources = [imagePath, imageUrl, imageBase64].filter(
        (source) => source !== void 0 && source !== ""
      );
      if (sources.length !== 1) {
        throw new Error("Provide exactly one of imagePath, imageUrl or imageBase64");
      }
      let imageBytes;
      if (imagePath) {
        imageBytes = await readLocalImageFile(imagePath);
      } else if (imageUrl) {
        imageBytes = await fetchRemoteImage(imageUrl);
      } else {
        imageBytes = decodeAndValidateImageBase64(imageBase64);
      }
      const result = await sendCommandToFigma("set_image_fill", {
        nodeId,
        imageBase64: Buffer.from(imageBytes).toString("base64"),
        scaleMode: scaleMode || "FILL"
      });
      const typedResult = result;
      const sizeInfo = typedResult.imageWidth ? ` (${typedResult.imageWidth}x${typedResult.imageHeight})` : "";
      return {
        content: [
          {
            type: "text",
            text: `Set image fill of node "${typedResult.name}"${sizeInfo} with scale mode ${scaleMode || "FILL"}, imageHash: ${typedResult.imageHash}`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting image fill: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "rename_node",
  "Rename a node in Figma",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node to rename"),
    name: import_zod4.z.string().describe("The new name for the node")
  },
  async ({ nodeId, name }) => {
    try {
      const result = await sendCommandToFigma("rename_node", { nodeId, name });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Renamed node from "${typedResult.previousName}" to "${typedResult.name}"`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error renaming node: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "create_section",
  "Create a section in Figma to group related content on the canvas",
  {
    x: import_zod4.z.number().describe("X position"),
    y: import_zod4.z.number().describe("Y position"),
    width: import_zod4.z.number().describe("Width of the section"),
    height: import_zod4.z.number().describe("Height of the section"),
    name: import_zod4.z.string().optional().describe("Optional name for the section"),
    pageId: pageIdField.optional().describe(
      "Optional target page ID. Does not change the visible page."
    )
  },
  async ({ x, y, width, height, name, pageId }) => {
    try {
      const result = await sendCommandToFigma("create_section", {
        x,
        y,
        width,
        height,
        name: name || "Section",
        pageId
      });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Created section "${typedResult.name}" with ID: ${typedResult.id}`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error creating section: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "set_parent",
  "Move a node into a new parent node (e.g. a section, frame or group). Preserves the node's absolute position unless x/y are provided",
  {
    nodeId: import_zod4.z.string().describe("The ID of the node to move"),
    parentId: import_zod4.z.string().describe("The ID of the new parent node (must support children, e.g. a section, frame or group)"),
    x: import_zod4.z.number().optional().describe("Optional X position relative to the new parent"),
    y: import_zod4.z.number().optional().describe("Optional Y position relative to the new parent"),
    index: import_zod4.z.number().optional().describe("Optional child index to insert at (default: appended as last child)")
  },
  async ({ nodeId, parentId, x, y, index }) => {
    try {
      const result = await sendCommandToFigma("set_parent", {
        nodeId,
        parentId,
        x,
        y,
        index
      });
      const typedResult = result;
      return {
        content: [
          {
            type: "text",
            text: `Moved node "${typedResult.name}" into "${typedResult.parentName}" at (${typedResult.x}, ${typedResult.y})`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error setting parent: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
registerTool(
  "join_channel",
  "Join a specific channel to communicate with Figma",
  channelShape,
  async ({ channel }) => {
    try {
      if (!channel) {
        return {
          content: [
            {
              type: "text",
              text: "Please provide a channel name to join:"
            }
          ],
          followUp: {
            tool: "join_channel",
            description: "Join the specified channel"
          }
        };
      }
      await managedWorkflow.joinRequestedChannel(channel);
      return {
        content: [
          {
            type: "text",
            text: `Successfully joined channel: ${channel}`
          }
        ]
      };
    } catch (error) {
      return toolFailureText(`Error joining channel: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
);
async function main() {
  const transport = new import_stdio.StdioServerTransport();
  const cleanup = createIdempotentCleanup(async () => {
    await figmaConnection.disconnect();
    await relayManager.dispose();
  });
  let shutdownStarted = false;
  const handleShutdown = () => {
    if (shutdownStarted) return;
    shutdownStarted = true;
    const forcedExit = setTimeout(() => {
      logger.warn("MCP cleanup timed out; exiting process");
      process.exit(0);
    }, 2e3);
    void cleanup().catch((error) => {
      logger.warn(
        `MCP cleanup failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }).finally(() => {
      clearTimeout(forcedExit);
      process.exit(0);
    });
  };
  transport.onclose = handleShutdown;
  process.stdin.once("end", handleShutdown);
  process.once("SIGINT", handleShutdown);
  process.once("SIGTERM", handleShutdown);
  await startMcpTransport({
    bootstrap: () => relayManager.bootstrap(),
    connectTransport: () => server.connect(transport),
    reportBootstrap: (result) => {
      if (result.code === "ready") {
        logger.info("Managed relay bootstrap completed");
      } else {
        logger.warn(`Managed relay bootstrap status: ${result.code}`);
      }
    },
    reportBootstrapError: (error) => {
      logger.warn(
        `Managed relay bootstrap failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  });
  logger.info("FigmaMCP server running on stdio");
}
main().catch((error) => {
  logger.error(`Error starting FigmaMCP server: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
//# sourceMappingURL=server.cjs.map