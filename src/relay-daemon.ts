#!/usr/bin/env bun

import { randomBytes } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { DEFAULT_RELAY_HOST, DEFAULT_RELAY_PORT } from "./socket-security.js";
import {
  createRelayRuntimeStore,
  type RelayRuntimeStoreOptions,
} from "./relay-runtime.js";
import { startRelayServer } from "./socket.js";

type ShutdownReason =
  | "explicit"
  | "forced"
  | "last_presence_gone"
  | "SIGINT"
  | "SIGTERM"
  | "test";

export interface RelayDaemonOptions extends RelayRuntimeStoreOptions {
  port?: number;
  presenceTtlMs?: number;
  reservationTtlMs?: number;
  shutdownGraceMs?: number;
  /** @internal Allows deterministic tests of orphaned startup cleanup. */
  startupShutdownGraceMs?: number;
  /** @internal Test hook for delaying runtime state publication. */
  beforeStatePublication?: () => void | Promise<void>;
  /** @internal Test hook for observing shutdown requested before initialization. */
  onDeferredShutdownRequest?: (reason: ShutdownReason) => void;
}

function randomSecret(byteLength: number): string {
  return randomBytes(byteLength).toString("base64url");
}

function readPositiveInteger(
  value: string | undefined,
  fallback: number
): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65_535) {
    throw new Error(`Invalid relay daemon numeric setting: ${value}`);
  }
  return parsed;
}

function readOptionalDuration(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid relay daemon duration: ${value}`);
  }
  return parsed;
}

export async function startRelayDaemon(options: RelayDaemonOptions = {}) {
  const runtime = createRelayRuntimeStore(options);
  await runtime.ensureDirectory();
  const instanceNonce = randomSecret(16);
  const controlToken = randomSecret(32);
  let logQueue = Promise.resolve();

  function log(level: "INFO" | "WARN" | "ERROR", message: string): void {
    const safeMessage = message
      .split(controlToken)
      .join("[redacted]")
      .split(instanceNonce)
      .join("[redacted]");
    const line = `${new Date().toISOString()} [${level}] ${safeMessage}\n`;
    logQueue = logQueue
      .then(() => appendFile(runtime.paths.logFile, line, { mode: 0o600 }))
      .catch(() => undefined);
  }

  const logger = {
    log: (message: string) => log("INFO", message),
    warn: (message: string) => log("WARN", message),
    error: (message: string) => log("ERROR", message),
  };

  let resolveFinished!: () => void;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });
  let shutdownPromise: Promise<void> | null = null;
  let shutdownImpl: ((reason: ShutdownReason) => Promise<void>) | null = null;
  let pendingShutdownReason: ShutdownReason | null = null;

  function requestShutdown(reason: ShutdownReason): void | Promise<void> {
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
      onControlShutdown: (reason) => requestShutdown(reason),
    },
  });

  const state = {
    protocolVersion: 2 as const,
    pid: process.pid,
    port: relay.server.port,
    instanceNonce,
    controlToken,
    startedAt: new Date().toISOString(),
  };

  try {
    await options.beforeStatePublication?.();
    await runtime.writeState(state);
  } catch (error) {
    await relay.close(true);
    throw error;
  }

  log("INFO", `Relay daemon started pid=${process.pid} port=${state.port}`);

  shutdownImpl = async (reason: ShutdownReason): Promise<void> => {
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
    shutdown: (reason: ShutdownReason) => shutdownImpl!(reason),
  };
}

async function main(): Promise<void> {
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
    ),
  });

  let stopping = false;
  const handleSignal = (signal: "SIGINT" | "SIGTERM") => {
    if (stopping) return;
    stopping = true;
    void daemon.shutdown(signal).catch((error) => {
      process.stderr.write(
        `[ERROR] Relay daemon shutdown failed: ${
          error instanceof Error ? error.message : String(error)
        }\n`
      );
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", () => handleSignal("SIGINT"));
  process.once("SIGTERM", () => handleSignal("SIGTERM"));
  await daemon.finished;
}

const isRelayDaemonEntry = /(?:^|[\\/])relay-daemon\.(?:ts|js|cjs)$/i.test(
  process.argv[1] ?? ""
);

if (isRelayDaemonEntry) {
  main().catch((error) => {
    process.stderr.write(
      `[ERROR] Relay daemon failed: ${
        error instanceof Error ? error.message : String(error)
      }\n`
    );
    process.exit(1);
  });
}
