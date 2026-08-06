import net from "node:net";
import { RELAY_SERVICE_ID } from "../src/relay-contract";
import {
  createRelayRuntimeStore,
  type RelayRuntimeState,
} from "../src/relay-runtime";

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs: number,
  message: string
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await Bun.sleep(50);
  }
  throw new Error(message);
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

function portAcceptsConnections(port: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      callback();
    };
    socket.setTimeout(250, () => finish(() => resolve(true)));
    socket.once("connect", () => finish(() => resolve(true)));
    socket.once("error", (error: NodeJS.ErrnoException) => {
      finish(() => {
        if (error.code === "ECONNREFUSED") resolve(false);
        else reject(error);
      });
    });
  });
}

export async function waitForPortRelease(
  port: number,
  timeoutMs = 5_000
): Promise<void> {
  await waitUntil(
    async () => !(await portAcceptsConnections(port)),
    timeoutMs,
    `Isolated relay port ${port} was not released.`
  );
}

async function readHealth(port: number): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/healthz`, {
      signal: AbortSignal.timeout(250),
    });
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function requestForcedShutdown(
  state: RelayRuntimeState,
  clientId: string
): Promise<void> {
  const health = await readHealth(state.port);
  if (
    !health ||
    health.service !== RELAY_SERVICE_ID ||
    health.instanceNonce !== state.instanceNonce
  ) {
    throw new Error("Relay health did not match isolated runtime ownership.");
  }
  const headers = {
    authorization: `Bearer ${state.controlToken}`,
    "content-type": "application/json",
  };
  const presence = await fetch(
    `http://127.0.0.1:${state.port}/control/presence`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ clientId }),
      signal: AbortSignal.timeout(500),
    }
  );
  if (!presence.ok) {
    throw new Error(`Cleanup presence was rejected (${presence.status}).`);
  }
  const shutdown = await fetch(
    `http://127.0.0.1:${state.port}/control/shutdown`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ clientId, force: true }),
      signal: AbortSignal.timeout(500),
    }
  );
  if (!shutdown.ok) {
    throw new Error(`Cleanup shutdown was rejected (${shutdown.status}).`);
  }
}

export async function ensureManagedRelayStopped(
  runtimeDir: string,
  expectedPort: number
): Promise<void> {
  const store = createRelayRuntimeStore({ runtimeDir });
  const initialState = await store.readState();
  let gracefulError: unknown = null;

  if (initialState) {
    if (initialState.port !== expectedPort) {
      throw new Error("Isolated runtime state references an unexpected port.");
    }
    try {
      await requestForcedShutdown(initialState, "cleanup-test-client");
    } catch (error) {
      gracefulError = error;
    }
  }

  try {
    await waitForPortRelease(expectedPort, 3_000);
    await waitUntil(
      async () => (await store.readState()) === null,
      3_000,
      "Managed relay runtime state was not removed."
    );
    return;
  } catch (verificationError) {
    const current = await store.readState();
    if (!current || current.port !== expectedPort) {
      throw new AggregateError(
        [gracefulError, verificationError].filter(Boolean),
        "Could not verify ownership for relay cleanup."
      );
    }
    if (
      initialState &&
      (current.instanceNonce !== initialState.instanceNonce ||
        current.pid !== initialState.pid)
    ) {
      throw new AggregateError(
        [gracefulError, verificationError].filter(Boolean),
        "Relay ownership changed during test cleanup."
      );
    }
    const health = await readHealth(expectedPort);
    const portIsOccupied = await portAcceptsConnections(expectedPort);
    if (!portIsOccupied) {
      await store.removeStateIfOwned(current.instanceNonce);
      await waitUntil(
        async () => (await store.readState()) === null,
        1_000,
        "Owned stale relay state remained after listener shutdown."
      );
      return;
    }
    if (!health) {
      throw new AggregateError(
        [gracefulError, verificationError].filter(Boolean),
        "The isolated port is occupied without verifiable relay health."
      );
    }
    if (
      health.service !== RELAY_SERVICE_ID ||
      health.instanceNonce !== current.instanceNonce
    ) {
      throw new AggregateError(
        [gracefulError, verificationError],
        "The isolated port is owned by a different service."
      );
    }
    if (current.pid === process.pid) {
      throw new Error("Refusing to terminate the test runner during cleanup.");
    }
    if (processIsAlive(current.pid)) process.kill(current.pid);
    await waitUntil(
      () => !processIsAlive(current.pid),
      3_000,
      "Owned relay process did not terminate."
    );
    await waitForPortRelease(expectedPort, 3_000);
    await store.removeStateIfOwned(current.instanceNonce);
    await waitUntil(
      async () => (await store.readState()) === null,
      1_000,
      "Owned relay state remained after fallback cleanup."
    );
  }
}
