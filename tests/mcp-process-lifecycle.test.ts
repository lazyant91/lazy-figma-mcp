import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import net from "node:net";
import { ensureManagedRelayStopped } from "./managed-relay-cleanup";

const root = resolve(import.meta.dir, "..");

async function getFreePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not reserve an isolated relay port.");
  }
  await new Promise<void>((resolveClose, reject) =>
    server.close((error) => (error ? reject(error) : resolveClose()))
  );
  return address.port;
}

async function waitFor<T>(
  predicate: () => Promise<T | null>,
  timeoutMs: number
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await predicate();
    if (result !== null) return result;
    await Bun.sleep(50);
  }
  throw new Error("Condition did not become true before the timeout.");
}

test("MCP process removes its presence when stdio reaches EOF", async () => {
  const port = await getFreePort();
  const runtimeDir = await mkdtemp(join(tmpdir(), "lazy-figma-mcp-eof-"));
  const statePath = join(runtimeDir, "relay.json");
  const child = Bun.spawn(["bun", "run", "src/mcp_server/server.ts"], {
    cwd: root,
    env: {
      ...process.env,
      LAZY_FIGMA_RELAY_PORT: String(port),
      LAZY_FIGMA_RUNTIME_DIR: runtimeDir,
    },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    windowsHide: true,
  });

  let controlToken: string | null = null;
  try {
    const state = await waitFor(async () => {
      try {
        return JSON.parse(await readFile(statePath, "utf8")) as {
          controlToken: string;
        };
      } catch {
        return null;
      }
    }, 15_000);
    controlToken = state.controlToken;

    await waitFor(async () => {
      try {
        const response = await fetch(
          `http://127.0.0.1:${port}/control/status`,
          {
            headers: { authorization: `Bearer ${controlToken}` },
            signal: AbortSignal.timeout(250),
          }
        );
        const status = (await response.json()) as { presenceCount: number };
        return status.presenceCount === 1 ? true : null;
      } catch {
        return null;
      }
    }, 10_000);

    child.stdin.end();
    expect(await child.exited).toBe(0);

    const shutdownStarted = Date.now();
    await waitFor(async () => {
      try {
        await fetch(`http://127.0.0.1:${port}/healthz`, {
          signal: AbortSignal.timeout(200),
        });
        return null;
      } catch {
        return true;
      }
    }, 15_000);
    expect(Date.now() - shutdownStarted).toBeLessThan(15_000);
    await waitFor(
      async () => ((await Bun.file(statePath).exists()) ? null : true),
      1_000
    );
  } finally {
    const cleanupErrors: unknown[] = [];
    if (child.exitCode === null) {
      child.stdin.end();
      const exited = await Promise.race([
        child.exited.then(() => true),
        Bun.sleep(3_000).then(() => false),
      ]);
      if (!exited) {
        child.kill();
        try {
          await child.exited;
        } catch (error) {
          cleanupErrors.push(error);
        }
      }
    }
    let relayStopped = false;
    try {
      await ensureManagedRelayStopped(runtimeDir, port);
      relayStopped = true;
    } catch (error) {
      cleanupErrors.push(error);
    }
    if (relayStopped) {
      await rm(runtimeDir, { recursive: true, force: true });
    }
    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        cleanupErrors,
        "MCP process lifecycle cleanup failed."
      );
    }
  }
}, 40_000);
