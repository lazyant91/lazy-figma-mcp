import { randomBytes } from "node:crypto";
import {
  mkdir,
  link,
  open,
  readFile,
  rename,
  unlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import {
  MANAGED_RELAY_PROTOCOL_VERSION,
  isValidManagedId,
} from "./relay-contract.js";

type RuntimeEnvironment = Record<string, string | undefined>;

export interface RelayRuntimePaths {
  directory: string;
  stateFile: string;
  lockFile: string;
  logFile: string;
}

export interface RelayRuntimeState {
  protocolVersion: 2;
  pid: number;
  port: number;
  instanceNonce: string;
  controlToken: string;
  startedAt: string;
}

export interface StartupLockOwner {
  pid: number;
  clientId: string;
  nonce: string;
}

interface StartupLockRecord extends StartupLockOwner {
  createdAt: number;
}

export type StartupLockResult =
  | {
      acquired: true;
      release(): Promise<void>;
    }
  | {
      acquired: false;
      owner: StartupLockRecord | null;
    };

export interface RelayRuntimeStoreOptions {
  runtimeDir?: string;
  env?: RuntimeEnvironment;
  platform?: NodeJS.Platform;
  now?: () => number;
  isProcessAlive?: (pid: number) => boolean;
  /** @internal Test hook for deterministic state replacement races. */
  beforeStateRemoval?: () => void | Promise<void>;
  /** @internal Test hook for deterministic startup lock publication failures. */
  beforeStartupLockPublish?: () => void | Promise<void>;
}

const STARTUP_LOCK_STALE_MS = 5_000;

function isMissingFile(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

function isExistingFile(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === "EEXIST"
  );
}

function defaultIsProcessAlive(pid: number): boolean {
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

function requirePositiveInteger(value: unknown, field: string): number {
  if (!Number.isInteger(value) || Number(value) <= 0) {
    throw new Error(`Invalid relay runtime state: ${field}.`);
  }
  return Number(value);
}

function parseRuntimeState(value: unknown): RelayRuntimeState {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid relay runtime state: expected an object.");
  }
  const record = value as Record<string, unknown>;
  if (record.protocolVersion !== MANAGED_RELAY_PROTOCOL_VERSION) {
    throw new Error("Invalid relay runtime state: protocolVersion.");
  }
  if (!isValidManagedId(record.instanceNonce)) {
    throw new Error("Invalid relay runtime state: instanceNonce.");
  }
  if (!isValidManagedId(record.controlToken)) {
    throw new Error("Invalid relay runtime state: controlToken.");
  }
  if (
    typeof record.startedAt !== "string" ||
    Number.isNaN(Date.parse(record.startedAt))
  ) {
    throw new Error("Invalid relay runtime state: startedAt.");
  }
  return {
    protocolVersion: MANAGED_RELAY_PROTOCOL_VERSION,
    pid: requirePositiveInteger(record.pid, "pid"),
    port: requirePositiveInteger(record.port, "port"),
    instanceNonce: record.instanceNonce,
    controlToken: record.controlToken,
    startedAt: record.startedAt,
  };
}

function parseRuntimeStateText(text: string): RelayRuntimeState {
  try {
    return parseRuntimeState(JSON.parse(text));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Invalid relay")) {
      throw error;
    }
    throw new Error("Invalid relay runtime state: malformed JSON.");
  }
}

function parseStartupLock(value: unknown): StartupLockRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid startup lock.");
  }
  const record = value as Record<string, unknown>;
  if (!isValidManagedId(record.clientId) || !isValidManagedId(record.nonce)) {
    throw new Error("Invalid startup lock owner.");
  }
  if (
    !Number.isInteger(record.pid) ||
    Number(record.pid) <= 0 ||
    typeof record.createdAt !== "number" ||
    !Number.isFinite(record.createdAt)
  ) {
    throw new Error("Invalid startup lock metadata.");
  }
  return {
    pid: Number(record.pid),
    clientId: record.clientId,
    nonce: record.nonce,
    createdAt: record.createdAt,
  };
}

export function getRelayRuntimePaths(
  env: RuntimeEnvironment = process.env,
  platform: NodeJS.Platform = process.platform
): RelayRuntimePaths {
  const pathApi = platform === "win32" ? win32 : posix;
  let directory: string;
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
    const base = env.XDG_RUNTIME_DIR || tmpdir();
    const userSuffix =
      typeof process.getuid === "function" ? String(process.getuid()) : "user";
    directory = pathApi.join(base, `lazy-figma-mcp-${userSuffix}`, "runtime");
  }
  return {
    directory,
    stateFile: pathApi.join(directory, "relay.json"),
    lockFile: pathApi.join(directory, "relay.lock"),
    logFile: pathApi.join(directory, "relay.log"),
  };
}

export function createRelayRuntimeStore(
  options: RelayRuntimeStoreOptions = {}
) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const paths = options.runtimeDir
    ? getRelayRuntimePaths(
        { ...env, LAZY_FIGMA_RUNTIME_DIR: options.runtimeDir },
        platform
      )
    : getRelayRuntimePaths(env, platform);
  const now = options.now ?? Date.now;
  const isProcessAlive = options.isProcessAlive ?? defaultIsProcessAlive;
  const beforeStateRemoval = options.beforeStateRemoval;
  const beforeStartupLockPublish = options.beforeStartupLockPublish;

  async function ensureDirectory(): Promise<void> {
    await mkdir(paths.directory, { recursive: true, mode: 0o700 });
  }

  async function readState(): Promise<RelayRuntimeState | null> {
    let text: string;
    try {
      text = await readFile(paths.stateFile, "utf8");
    } catch (error) {
      if (isMissingFile(error)) return null;
      throw error;
    }
    return parseRuntimeStateText(text);
  }

  async function writeState(state: RelayRuntimeState): Promise<void> {
    const validated = parseRuntimeState(state);
    await ensureDirectory();
    const tempFile = join(
      paths.directory,
      `relay.json.${process.pid}.${randomBytes(8).toString("hex")}.tmp`
    );
    const handle = await open(tempFile, "wx", 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(validated, null, 2)}\n`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await rename(tempFile, paths.stateFile);
    } catch (error) {
      await unlink(tempFile).catch(() => undefined);
      throw error;
    }
  }

  async function removeStateIfOwned(instanceNonce: string): Promise<boolean> {
    const quarantine = join(
      paths.directory,
      `relay.json.${process.pid}.${randomBytes(8).toString("hex")}.removing`
    );
    try {
      await rename(paths.stateFile, quarantine);
    } catch (error) {
      if (isMissingFile(error)) return false;
      throw error;
    }

    const restoreQuarantine = async (): Promise<void> => {
      try {
        await link(quarantine, paths.stateFile);
      } catch (error) {
        if (!isExistingFile(error)) throw error;
      } finally {
        await unlink(quarantine).catch((error) => {
          if (!isMissingFile(error)) throw error;
        });
      }
    };

    let current: RelayRuntimeState;
    try {
      current = parseRuntimeStateText(await readFile(quarantine, "utf8"));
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
    await unlink(quarantine).catch((error) => {
      if (!isMissingFile(error)) throw error;
    });
    return true;
  }

  async function readLock(): Promise<StartupLockRecord | null> {
    try {
      return parseStartupLock(
        JSON.parse(await readFile(paths.lockFile, "utf8"))
      );
    } catch (error) {
      if (isMissingFile(error)) return null;
      throw error;
    }
  }

  async function removeLockIfOwned(owner: StartupLockRecord): Promise<boolean> {
    const current = await readLock().catch(() => null);
    if (
      !current ||
      current.clientId !== owner.clientId ||
      current.nonce !== owner.nonce
    ) {
      return false;
    }
    await unlink(paths.lockFile).catch((error) => {
      if (!isMissingFile(error)) throw error;
    });
    return true;
  }

  async function tryAcquireStartupLock(
    owner: StartupLockOwner,
    allowStaleReclaim = true
  ): Promise<StartupLockResult> {
    requirePositiveInteger(owner.pid, "lock pid");
    if (!isValidManagedId(owner.clientId) || !isValidManagedId(owner.nonce)) {
      throw new Error("Invalid startup lock owner.");
    }
    await ensureDirectory();
    const record: StartupLockRecord = { ...owner, createdAt: now() };
    const tempFile = join(
      paths.directory,
      `relay.lock.${process.pid}.${randomBytes(8).toString("hex")}.tmp`
    );
    const handle = await open(tempFile, "wx", 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(record)}\n`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }

    let published = false;
    try {
      await beforeStartupLockPublish?.();
      try {
        await link(tempFile, paths.lockFile);
        published = true;
      } catch (error) {
        if (!isExistingFile(error)) throw error;
      }
    } finally {
      await unlink(tempFile).catch(async (error) => {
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
        },
      };
    }

    let existing: StartupLockRecord | null = null;
    try {
      existing = await readLock();
    } catch {
      return { acquired: false, owner: null };
    }

    if (
      allowStaleReclaim &&
      existing &&
      now() - existing.createdAt >= STARTUP_LOCK_STALE_MS &&
      !isProcessAlive(existing.pid)
    ) {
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
    tryAcquireStartupLock,
  };
}
