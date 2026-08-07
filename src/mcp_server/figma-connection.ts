import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { normalizeRemoteOperationId } from "../remote-operation.js";
import { MCP_WEBSOCKET_MAX_PAYLOAD_BYTES } from "./security-contract.js";

type FigmaConnectionLogger = Pick<Console, "info" | "warn" | "error">;

export interface FigmaCommandProgress {
  progress: number;
  total?: number;
  message?: string;
  processedItems?: number;
  totalItems?: number;
}

export interface FigmaCommandOptions {
  timeoutMs?: number;
  onProgress?: (progress: FigmaCommandProgress) => void;
  operationId?: string;
}

type PendingRequest = {
  resolve(value: unknown): void;
  reject(reason: unknown): void;
  timeout: ReturnType<typeof setTimeout>;
  onProgress?: (progress: FigmaCommandProgress) => void;
};

export type ManagedConnectionLease = {
  port: number;
  channel: string;
  leaseId: string;
};

export interface FigmaConnectionOptions {
  logger?: FigmaConnectionLogger;
  connectTimeoutMs?: number;
  commandTimeoutMs?: number;
  progressTimeoutMs?: number;
}

const defaultLogger: FigmaConnectionLogger = {
  info(message) {
    process.stderr.write(`[INFO] ${message}\n`);
  },
  warn(message) {
    process.stderr.write(`[WARN] ${message}\n`);
  },
  error(message) {
    process.stderr.write(`[ERROR] ${message}\n`);
  },
};

function normalizeProgress(value: unknown): FigmaCommandProgress | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  if (typeof data.progress !== "number" || !Number.isFinite(data.progress)) {
    return null;
  }
  return {
    progress: data.progress,
    ...(typeof data.total === "number" && Number.isFinite(data.total)
      ? { total: data.total }
      : {}),
    ...(typeof data.message === "string" ? { message: data.message } : {}),
    ...(typeof data.processedItems === "number" && Number.isFinite(data.processedItems)
      ? { processedItems: data.processedItems }
      : {}),
    ...(typeof data.totalItems === "number" && Number.isFinite(data.totalItems)
      ? { totalItems: data.totalItems }
      : {}),
  };
}

export class FigmaConnection {
  private readonly logger: FigmaConnectionLogger;
  private readonly connectTimeoutMs: number;
  private readonly commandTimeoutMs: number;
  private readonly progressTimeoutMs: number;
  private readonly pending = new Map<string, PendingRequest>();
  private socket: WebSocket | null = null;
  private channel: string | null = null;
  private leaseId: string | null = null;
  private releaseLease: ((leaseId: string) => Promise<void>) | null = null;
  private ready = false;

  constructor(options: FigmaConnectionOptions = {}) {
    this.logger = options.logger ?? defaultLogger;
    this.connectTimeoutMs = options.connectTimeoutMs ?? 10_000;
    this.commandTimeoutMs = options.commandTimeoutMs ?? 30_000;
    this.progressTimeoutMs = options.progressTimeoutMs ?? 60_000;
  }

  isConnected(): boolean {
    return (
      this.ready === true &&
      this.socket !== null &&
      this.socket.readyState === WebSocket.OPEN
    );
  }

  async connectManaged(
    lease: ManagedConnectionLease,
    releaseLease: (leaseId: string) => Promise<void>
  ): Promise<void> {
    await this.disconnect();
    this.channel = lease.channel;
    this.leaseId = lease.leaseId;
    this.releaseLease = releaseLease;
    const socket = new WebSocket(`ws://127.0.0.1:${lease.port}`, {
      maxPayload: MCP_WEBSOCKET_MAX_PAYLOAD_BYTES,
      perMessageDeflate: false,
      handshakeTimeout: this.connectTimeoutMs,
    });
    this.socket = socket;
    socket.on("message", (raw) => this.handleMessage(raw, socket));
    socket.on("close", () => this.handleClose(socket));
    socket.on("error", (error) => {
      this.logger.warn(`Figma relay socket error: ${error.message}`);
    });

    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const timeout = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new Error("Managed Figma join timed out."));
        }, this.connectTimeoutMs);

        const finish = (callback: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          socket.off("message", onJoinMessage);
          socket.off("error", onJoinError);
          socket.off("close", onJoinClose);
          callback();
        };
        const onJoinMessage = (raw: WebSocket.RawData) => {
          try {
            const message = JSON.parse(raw.toString());
            if (message.code === "managed_joined") {
              finish(resolve);
            } else if (message.type === "error") {
              finish(() =>
                reject(new Error("Managed Figma join was rejected."))
              );
            }
          } catch {
            finish(() => reject(new Error("Relay returned invalid JSON.")));
          }
        };
        const onJoinError = () =>
          finish(() => reject(new Error("Managed Figma socket failed.")));
        const onJoinClose = () =>
          finish(() => reject(new Error("Managed Figma socket closed.")));

        socket.on("message", onJoinMessage);
        socket.once("error", onJoinError);
        socket.once("close", onJoinClose);
        socket.once("open", () => {
          socket.send(
            JSON.stringify({
              type: "join",
              role: "mcp",
              channel: lease.channel,
              leaseId: lease.leaseId,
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

  sendCommand(
    command: string,
    params: unknown = {},
    options: FigmaCommandOptions = {}
  ): Promise<unknown> {
    if (!this.isConnected() || !this.socket || !this.channel) {
      return Promise.reject(new Error("Figma connection is not connected."));
    }
    const id = normalizeRemoteOperationId(options.operationId) ?? randomUUID();
    if (this.pending.has(id)) {
      return Promise.reject(
        new Error(`Figma operation id is already pending: ${id}`)
      );
    }
    const commandParams =
      params && typeof params === "object" && !Array.isArray(params)
        ? { ...(params as Record<string, unknown>), commandId: id }
        : { commandId: id };
    const timeoutMs = options.timeoutMs ?? this.commandTimeoutMs;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        reject(new Error("Request to Figma timed out."));
      }, timeoutMs);
      this.pending.set(id, {
        resolve,
        reject,
        timeout,
        onProgress: options.onProgress,
      });
      this.socket!.send(
        JSON.stringify({
          id,
          type: "message",
          channel: this.channel,
          message: { id, command, params: commandParams },
        })
      );
    });
  }

  async disconnect(): Promise<void> {
    const socket = this.socket;
    this.socket = null;
    this.ready = false;
    this.channel = null;
    this.rejectAllPending(new Error("Figma connection closed."));
    if (socket && socket.readyState !== WebSocket.CLOSED) {
      socket.close(1000, "MCP connection closed");
    }
    await this.releaseCurrentLease();
  }

  private handleMessage(raw: WebSocket.RawData, socket: WebSocket): void {
    if (this.socket !== socket) return;
    let envelope: any;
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
      const requestId =
        typeof envelope.id === "string" ? envelope.id : envelope.message?.id;
      const request = requestId ? this.pending.get(requestId) : undefined;
      if (!request) return;
      clearTimeout(request.timeout);
      request.timeout = setTimeout(() => {
        if (!this.pending.delete(requestId)) return;
        request.reject(new Error("Request to Figma timed out."));
      }, this.progressTimeoutMs);
      const progress = normalizeProgress(envelope.message?.data);
      if (progress && request.onProgress) {
        try {
          request.onProgress(progress);
        } catch (error) {
          this.logger.warn(
            `Ignored Figma progress callback error: ${
              error instanceof Error ? error.message : String(error)
            }`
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

  private handleClose(socket: WebSocket): void {
    if (this.socket !== socket) return;
    this.socket = null;
    this.ready = false;
    this.channel = null;
    this.rejectAllPending(new Error("Figma connection closed."));
    void this.releaseCurrentLease();
  }

  private rejectAllPending(error: Error): void {
    for (const [id, request] of this.pending) {
      clearTimeout(request.timeout);
      request.reject(error);
      this.pending.delete(id);
    }
  }

  private async releaseCurrentLease(): Promise<void> {
    const leaseId = this.leaseId;
    const release = this.releaseLease;
    this.leaseId = null;
    this.releaseLease = null;
    if (leaseId && release) await release(leaseId).catch(() => undefined);
  }
}
