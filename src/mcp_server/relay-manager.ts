import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import {
  MANAGED_RELAY_PROTOCOL_VERSION,
  RELAY_SERVICE_ID,
  isValidManagedId,
  type RelayPublicStatus,
} from "../relay-contract.js";
import {
  createRelayRuntimeStore,
  type RelayRuntimeState,
  type RelayRuntimeStoreOptions,
} from "../relay-runtime.js";

export type RelayEnsureCode =
  | "ready"
  | "relay_port_conflict"
  | "legacy_relay_detected"
  | "relay_unhealthy"
  | "protocol_mismatch";

export type RelayEnsureResult =
  | {
      code: "ready";
      running: true;
      protocolVersion: 2;
      port: number;
    }
  | {
      code: Exclude<RelayEnsureCode, "ready">;
      running: boolean;
      protocolVersion?: number;
      message: string;
    };

export type RelayInspectResult =
  | {
      code: "ready";
      running: true;
      protocolVersion: 2;
      status: RelayPublicStatus;
    }
  | {
      code: "not_running";
      running: false;
      protocolVersion: null;
    }
  | {
      code: Exclude<RelayEnsureCode, "ready">;
      running: boolean;
      protocolVersion?: number;
      message: string;
    };

export type AcquireResult =
  | {
      status: "acquired";
      channel: string;
      leaseId: string;
      expiresAt: number;
    }
  | {
      status:
        | "plugin_not_connected"
        | "plugin_busy"
        | "plugin_conflict"
        | "presence_required";
    };

type RelayManagerLogger = Pick<Console, "warn" | "error"> & {
  info(message: string): void;
};

type SpawnDaemonContext = {
  daemonPath: string;
  runtimeDir: string;
  port: number;
  environment: Record<string, string>;
};

export interface RelayManagerOptions extends RelayRuntimeStoreOptions {
  port?: number;
  heartbeatMs?: number;
  healthTimeoutMs?: number;
  startupTimeoutMs?: number;
  daemonPath?: string;
  daemonEnvironment?: Record<string, string>;
  fetchImpl?: typeof fetch;
  sleep?: (durationMs: number) => Promise<void>;
  spawnDaemon?: (context: SpawnDaemonContext) => void | Promise<void>;
  logger?: RelayManagerLogger;
}

type RelayClassification = {
  result: RelayInspectResult;
  state?: RelayRuntimeState;
};

type BoundedHttpResponse = {
  ok: boolean;
  status: number;
  body: string;
};

const DEFAULT_RELAY_PORT = 3055;
const DEFAULT_HEARTBEAT_MS = 30_000;
const DEFAULT_HEALTH_TIMEOUT_MS = 750;
const DEFAULT_STARTUP_TIMEOUT_MS = 3_000;
const STARTUP_POLL_MS = 50;

function randomId(prefix: string): string {
  return `${prefix}_${randomBytes(16).toString("base64url")}`;
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (
      error instanceof Error &&
      "code" in error &&
      (error as NodeJS.ErrnoException).code === "EPERM"
    );
  }
}

function defaultDaemonPath(): string {
  const entry = process.argv[1] ? resolve(process.argv[1]) : "";
  if (/server\.(?:js|cjs)$/i.test(entry)) {
    return join(dirname(entry), "relay-daemon.js");
  }
  return resolve(process.cwd(), "dist", "relay-daemon.js");
}

function isRelayPublicStatus(value: unknown): value is RelayPublicStatus {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const status = value as Record<string, unknown>;
  return (
    typeof status.running === "boolean" &&
    (typeof status.protocolVersion === "number" ||
      status.protocolVersion === null) &&
    typeof status.presenceCount === "number" &&
    typeof status.pluginConnected === "boolean" &&
    typeof status.pluginConflict === "boolean" &&
    typeof status.leaseActive === "boolean"
  );
}

export class RelayManager {
  readonly clientId = randomId("mcp");
  private readonly port: number;
  private readonly heartbeatMs: number;
  private readonly healthTimeoutMs: number;
  private readonly startupTimeoutMs: number;
  private readonly daemonPath: string;
  private readonly daemonEnvironment: Record<string, string>;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (durationMs: number) => Promise<void>;
  private readonly spawnDaemonImpl: (
    context: SpawnDaemonContext
  ) => void | Promise<void>;
  private readonly logger: RelayManagerLogger;
  private readonly runtime: ReturnType<typeof createRelayRuntimeStore>;
  private ensureInFlight: Promise<RelayEnsureResult> | null = null;
  private bootstrapPromise: Promise<RelayEnsureResult> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatInFlight: Promise<void> | null = null;
  private verifiedState: RelayRuntimeState | null = null;
  private presenceInstanceNonce: string | null = null;
  private disposed = false;
  private lifecycleGeneration = 0;

  constructor(options: RelayManagerOptions = {}) {
    this.port = options.port ?? DEFAULT_RELAY_PORT;
    this.heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    this.healthTimeoutMs =
      options.healthTimeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
    this.startupTimeoutMs =
      options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
    this.daemonPath = options.daemonPath ?? defaultDaemonPath();
    this.daemonEnvironment = options.daemonEnvironment ?? {};
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? ((durationMs) => Bun.sleep(durationMs));
    this.logger = options.logger ?? console;
    this.runtime = createRelayRuntimeStore(options);
    this.spawnDaemonImpl =
      options.spawnDaemon ?? ((context) => this.spawnDetachedDaemon(context));
  }

  bootstrap(): Promise<RelayEnsureResult> {
    if (!this.bootstrapPromise) this.bootstrapPromise = this.ensureReady();
    return this.bootstrapPromise;
  }

  ensureReady(timeoutMs = this.startupTimeoutMs): Promise<RelayEnsureResult> {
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

  async inspect(): Promise<RelayInspectResult> {
    return (await this.classifyRelay()).result;
  }

  async acquire(requestedChannel?: string): Promise<AcquireResult> {
    const state = this.requireVerifiedState();
    const response = await this.controlRequest(state, "/control/acquire", {
      method: "POST",
      body: JSON.stringify({
        clientId: this.clientId,
        ...(requestedChannel ? { requestedChannel } : {}),
      }),
    });
    const body = await this.readJson(response);
    if (response.status === 200) {
      const acquired = body as Record<string, unknown>;
      if (
        acquired.status !== "acquired" ||
        typeof acquired.channel !== "string" ||
        !isValidManagedId(acquired.leaseId) ||
        typeof acquired.expiresAt !== "number"
      ) {
        throw new Error("Relay returned a malformed acquire response.");
      }
      return {
        status: "acquired",
        channel: acquired.channel,
        leaseId: acquired.leaseId,
        expiresAt: acquired.expiresAt,
      };
    }
    const status = (body as { status?: string }).status;
    if (
      status === "plugin_not_connected" ||
      status === "plugin_busy" ||
      status === "plugin_conflict" ||
      status === "presence_required"
    ) {
      return { status };
    }
    throw new Error("Relay acquire request failed.");
  }

  async release(leaseId: string): Promise<void> {
    if (!this.verifiedState) return;
    await this.controlRequest(this.verifiedState, "/control/release", {
      method: "POST",
      body: JSON.stringify({ clientId: this.clientId, leaseId }),
    }).catch(() => undefined);
  }

  async shutdown(force = false): Promise<{ status: string }> {
    const state = this.requireVerifiedState();
    const response = await this.controlRequest(state, "/control/shutdown", {
      method: "POST",
      body: JSON.stringify({ clientId: this.clientId, force }),
    });
    return (await this.readJson(response)) as { status: string };
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.lifecycleGeneration += 1;
    this.bootstrapPromise = null;
    this.stopHeartbeat();
    const bootstrap = this.ensureInFlight;
    const heartbeat = this.heartbeatInFlight;
    const pendingOperations: Promise<unknown>[] = [];
    if (bootstrap) pendingOperations.push(bootstrap);
    if (heartbeat) pendingOperations.push(heartbeat);
    await Promise.allSettled(pendingOperations);
    const state = this.verifiedState;
    this.verifiedState = null;
    this.presenceInstanceNonce = null;
    if (state) await this.removePresence(state);
  }

  private async ensureReadyInternal(
    timeoutMs: number,
    generation: number
  ): Promise<RelayEnsureResult> {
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
        message: "Managed relay is ready without verified runtime state.",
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
      nonce: lockNonce,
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
          message: "Managed relay is ready without verified runtime state.",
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
          environment: this.daemonEnvironment,
        });
        if (!this.isActiveGeneration(generation)) {
          return this.disposedDuringBootstrapResult();
        }
      } catch (error) {
        this.logger.warn(
          `Could not start managed relay daemon: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return {
          code: "relay_unhealthy",
          running: false,
          message: "Managed relay daemon could not be started.",
        };
      }
      return await this.waitForReady(deadline, generation);
    } finally {
      await lock.release();
    }
  }

  private async waitForReady(
    deadline: number,
    generation: number
  ): Promise<RelayEnsureResult> {
    let lastResult: RelayInspectResult = {
      code: "not_running",
      running: false,
      protocolVersion: null,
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
          message: "Managed relay is ready without verified runtime state.",
        };
      }
      if (
        lastResult.code !== "not_running" &&
        lastResult.code !== "relay_unhealthy"
      ) {
        return lastResult;
      }
      if (Date.now() >= deadline) break;
      await this.sleep(STARTUP_POLL_MS);
    }
    return {
      code: "relay_unhealthy",
      running: lastResult.running,
      message: "Managed relay did not become ready before the startup timeout.",
    };
  }

  private async activate(
    state: RelayRuntimeState,
    generation: number
  ): Promise<RelayEnsureResult> {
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
      port: state.port,
    };
  }

  private startHeartbeat(generation: number): void {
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

  private stopHeartbeat(): void {
    if (!this.heartbeatTimer) return;
    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private async sendPresence(state: RelayRuntimeState): Promise<void> {
    const response = await this.controlRequest(state, "/control/presence", {
      method: "POST",
      body: JSON.stringify({ clientId: this.clientId }),
    });
    if (!response.ok) throw new Error("Relay rejected MCP presence.");
  }

  private async refreshPresence(
    state: RelayRuntimeState,
    generation: number
  ): Promise<void> {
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
        `Relay presence heartbeat failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  private async removePresence(state: RelayRuntimeState): Promise<void> {
    await this.controlRequest(
      state,
      `/control/presence/${encodeURIComponent(this.clientId)}`,
      { method: "DELETE" }
    ).catch(() => undefined);
  }

  private isActiveGeneration(generation: number): boolean {
    return !this.disposed && generation === this.lifecycleGeneration;
  }

  private disposedDuringBootstrapResult(): RelayEnsureResult {
    return {
      code: "relay_unhealthy",
      running: true,
      message: "MCP relay manager was disposed during bootstrap.",
    };
  }

  private async classifyRelay(): Promise<RelayClassification> {
    let state: RelayRuntimeState | null = null;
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
            message: "Port 3055 accepts no verifiable relay health response.",
          },
        };
      }
      if (state) {
        if (processIsAlive(state.pid)) {
          return {
            result: {
              code: "relay_unhealthy",
              running: false,
              message: "Managed relay state exists but its listener is unavailable.",
            },
          };
        }
        await this.runtime.removeStateIfOwned(state.instanceNonce);
        state = null;
      }
      return {
        result: {
          code: "not_running",
          running: false,
          protocolVersion: null,
        },
      };
    }

    const healthBody = await this.readJson(health.response).catch(() => null);
    if (
      healthBody &&
      typeof healthBody === "object" &&
      !Array.isArray(healthBody) &&
      (healthBody as Record<string, unknown>).service === RELAY_SERVICE_ID
    ) {
      const protocolVersion = (healthBody as Record<string, unknown>)
        .protocolVersion;
      if (protocolVersion !== MANAGED_RELAY_PROTOCOL_VERSION) {
        return {
          result: {
            code: "protocol_mismatch",
            running: true,
            protocolVersion:
              typeof protocolVersion === "number" ? protocolVersion : undefined,
            message: "Managed relay protocol version does not match the MCP.",
          },
        };
      }
      const nonce = (healthBody as Record<string, unknown>).instanceNonce;
      if (
        stateInvalid ||
        !state ||
        state.port !== this.port ||
        state.instanceNonce !== nonce
      ) {
        return {
          result: {
            code: "relay_unhealthy",
            running: true,
            message: "Managed relay health does not match its runtime state.",
          },
        };
      }
      const statusResponse = await this.fetchWithTimeout(
        `http://127.0.0.1:${this.port}/control/status`,
        {
          headers: { authorization: `Bearer ${state.controlToken}` },
        }
      );
      if (!statusResponse.response?.ok) {
        return {
          result: {
            code: "relay_unhealthy",
            running: true,
            message: "Managed relay control authentication failed.",
          },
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
            message: "Managed relay returned an invalid status response.",
          },
        };
      }
      return {
        state,
        result: {
          code: "ready",
          running: true,
          protocolVersion: MANAGED_RELAY_PROTOCOL_VERSION,
          status,
        },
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
            message: "A legacy Lazy Figma relay is using the configured port.",
          },
        };
      }
    }
    return {
      result: {
        code: "relay_port_conflict",
        running: true,
        message: "The relay port is occupied by an unrelated service.",
      },
    };
  }

  private async fetchWithTimeout(
    input: string,
    init: RequestInit = {}
  ): Promise<{ response: BoundedHttpResponse | null; timedOut: boolean }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.healthTimeoutMs);
    try {
      const response = await this.fetchImpl(input, {
        ...init,
        signal: controller.signal,
      });
      return {
        response: {
          ok: response.ok,
          status: response.status,
          body: await response.text(),
        },
        timedOut: false,
      };
    } catch {
      return { response: null, timedOut: controller.signal.aborted };
    } finally {
      clearTimeout(timer);
    }
  }

  private async controlRequest(
    state: RelayRuntimeState,
    path: string,
    init: RequestInit
  ): Promise<BoundedHttpResponse> {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${state.controlToken}`);
    if (init.body) headers.set("content-type", "application/json");
    const result = await this.fetchWithTimeout(
      `http://127.0.0.1:${state.port}${path}`,
      { ...init, headers }
    );
    if (!result.response) {
      throw new Error(
        result.timedOut
          ? "Relay control request timed out."
          : "Relay control request failed."
      );
    }
    return result.response;
  }

  private async readJson(response: BoundedHttpResponse): Promise<unknown> {
    return JSON.parse(response.body);
  }

  private requireVerifiedState(): RelayRuntimeState {
    if (
      !this.verifiedState ||
      this.presenceInstanceNonce !== this.verifiedState.instanceNonce
    ) {
      throw new Error("Managed relay is not ready for this MCP.");
    }
    return this.verifiedState;
  }

  private spawnDetachedDaemon(context: SpawnDaemonContext): void {
    const child = spawn(process.execPath, ["run", context.daemonPath], {
      cwd: process.cwd(),
      detached: true,
      windowsHide: true,
      stdio: "ignore",
      env: {
        ...process.env,
        ...context.environment,
        LAZY_FIGMA_RUNTIME_DIR: context.runtimeDir,
        LAZY_FIGMA_RELAY_PORT: String(context.port),
      },
    });
    child.unref();
    this.logger.info("Started detached Lazy Figma relay daemon.");
  }
}
