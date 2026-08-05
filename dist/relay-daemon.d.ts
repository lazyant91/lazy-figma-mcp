#!/usr/bin/env bun
type RuntimeEnvironment = Record<string, string | undefined>;
interface RelayRuntimeStoreOptions {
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

type ShutdownReason = "explicit" | "forced" | "last_presence_gone" | "SIGINT" | "SIGTERM" | "test";
interface RelayDaemonOptions extends RelayRuntimeStoreOptions {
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
declare function startRelayDaemon(options?: RelayDaemonOptions): Promise<{
    port: number;
    instanceNonce: string;
    finished: Promise<void>;
    shutdown: (reason: ShutdownReason) => Promise<void>;
}>;

export { type RelayDaemonOptions, startRelayDaemon };
