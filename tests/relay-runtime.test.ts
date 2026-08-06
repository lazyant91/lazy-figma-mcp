import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createRelayRuntimeStore,
  getRelayRuntimePaths,
  type RelayRuntimeState,
} from "../src/relay-runtime";

const tempDirectories: string[] = [];

async function makeTempDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "lazy-figma-runtime-"));
  tempDirectories.push(directory);
  return directory;
}

const stateA: RelayRuntimeState = {
  protocolVersion: 2,
  pid: 1234,
  port: 3055,
  instanceNonce: "nonce_0123456789abcdef0123456789abcdef",
  controlToken:
    "token_0123456789abcdef0123456789abcdef0123456789abcdef",
  startedAt: "2026-08-06T00:00:00.000Z",
};

afterEach(async () => {
  for (const directory of tempDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

describe("relay per-user runtime state", () => {
  test("uses the Windows LOCALAPPDATA runtime directory by default", () => {
    expect(
      getRelayRuntimePaths(
        { LOCALAPPDATA: "C:\\Users\\tester\\AppData\\Local" },
        "win32"
      )
    ).toEqual({
      directory:
        "C:\\Users\\tester\\AppData\\Local\\LazyFigmaMCP\\runtime",
      stateFile:
        "C:\\Users\\tester\\AppData\\Local\\LazyFigmaMCP\\runtime\\relay.json",
      lockFile:
        "C:\\Users\\tester\\AppData\\Local\\LazyFigmaMCP\\runtime\\relay.lock",
      logFile:
        "C:\\Users\\tester\\AppData\\Local\\LazyFigmaMCP\\runtime\\relay.log",
    });
  });

  test("allows an explicit isolated runtime directory", () => {
    expect(
      getRelayRuntimePaths(
        { LAZY_FIGMA_RUNTIME_DIR: "D:\\isolated\\figma-runtime" },
        "win32"
      ).directory
    ).toBe("D:\\isolated\\figma-runtime");
  });

  test("publishes valid state and removes only the matching relay instance", async () => {
    const runtimeDir = await makeTempDirectory();
    const store = createRelayRuntimeStore({ runtimeDir });

    await store.writeState(stateA);
    expect(await store.readState()).toEqual(stateA);
    expect(
      await store.removeStateIfOwned(
        "nonce_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      )
    ).toBe(false);
    expect(await store.readState()).toEqual(stateA);
    expect(await store.removeStateIfOwned(stateA.instanceNonce)).toBe(true);
    expect(await store.readState()).toBeNull();
  });

  test("does not delete replacement state during owned cleanup", async () => {
    const runtimeDir = await makeTempDirectory();
    const replacement: RelayRuntimeState = {
      ...stateA,
      pid: 5678,
      instanceNonce: "nonce_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      controlToken:
        "token_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      startedAt: "2026-08-06T00:00:01.000Z",
    };
    const replacementStore = createRelayRuntimeStore({ runtimeDir });
    const store = createRelayRuntimeStore({
      runtimeDir,
      beforeStateRemoval: async () => {
        await replacementStore.writeState(replacement);
      },
    });
    await store.writeState(stateA);

    expect(await store.removeStateIfOwned(stateA.instanceNonce)).toBe(true);
    expect(await store.readState()).toEqual(replacement);
  });

  test("fails closed when relay state is malformed", async () => {
    const runtimeDir = await makeTempDirectory();
    const store = createRelayRuntimeStore({ runtimeDir });
    await store.ensureDirectory();
    await writeFile(store.paths.stateFile, '{"pid":"not-a-number"}', "utf8");

    await expect(store.readState()).rejects.toThrow("Invalid relay runtime state");
  });

  test("grants an exclusive startup lock to only one live contender", async () => {
    const runtimeDir = await makeTempDirectory();
    const store = createRelayRuntimeStore({
      runtimeDir,
      now: () => 1_000,
      isProcessAlive: () => true,
    });
    const first = await store.tryAcquireStartupLock({
      pid: 100,
      clientId: "client-a",
      nonce: "locknonce-a",
    });
    const second = await store.tryAcquireStartupLock({
      pid: 200,
      clientId: "client-b",
      nonce: "locknonce-b",
    });

    expect(first.acquired).toBe(true);
    expect(second.acquired).toBe(false);
    expect(JSON.parse(await readFile(store.paths.lockFile, "utf8"))).toEqual({
      pid: 100,
      clientId: "client-a",
      nonce: "locknonce-a",
      createdAt: 1_000,
    });

    if (first.acquired) await first.release();
    expect(
      (
        await store.tryAcquireStartupLock({
          pid: 200,
          clientId: "client-b",
          nonce: "locknonce-b",
        })
      ).acquired
    ).toBe(true);
  });

  test("reclaims a dead startup lock only after five seconds", async () => {
    const runtimeDir = await makeTempDirectory();
    let now = 0;
    const store = createRelayRuntimeStore({
      runtimeDir,
      now: () => now,
      isProcessAlive: () => false,
    });
    const staleOwner = await store.tryAcquireStartupLock({
      pid: 100,
      clientId: "client-a",
      nonce: "locknonce-a",
    });
    expect(staleOwner.acquired).toBe(true);

    now = 4_999;
    expect(
      (
        await store.tryAcquireStartupLock({
          pid: 200,
          clientId: "client-b",
          nonce: "locknonce-b",
        })
      ).acquired
    ).toBe(false);

    now = 5_001;
    const replacement = await store.tryAcquireStartupLock({
      pid: 200,
      clientId: "client-b",
      nonce: "locknonce-b",
    });
    expect(replacement.acquired).toBe(true);

    if (staleOwner.acquired) await staleOwner.release();
    expect(JSON.parse(await readFile(store.paths.lockFile, "utf8"))).toMatchObject({
      pid: 200,
      clientId: "client-b",
      nonce: "locknonce-b",
    });
  });

  test("never reclaims a malformed startup lock without a verifiable dead PID", async () => {
    const runtimeDir = await makeTempDirectory();
    const store = createRelayRuntimeStore({
      runtimeDir,
      now: () => Date.now() + 10_000,
      isProcessAlive: () => false,
    });
    await store.ensureDirectory();
    await writeFile(store.paths.lockFile, '{"pid":"unknown"}', "utf8");

    const result = await store.tryAcquireStartupLock({
      pid: 200,
      clientId: "client-b",
      nonce: "locknonce-b",
    });

    expect(result).toEqual({ acquired: false, owner: null });
    expect(await readFile(store.paths.lockFile, "utf8")).toBe(
      '{"pid":"unknown"}'
    );
  });

  test("does not expose a partial lock when publication is interrupted", async () => {
    const runtimeDir = await makeTempDirectory();
    const store = createRelayRuntimeStore({
      runtimeDir,
      beforeStartupLockPublish: () => {
        throw new Error("simulated crash before lock publication");
      },
    });

    await expect(
      store.tryAcquireStartupLock({
        pid: 100,
        clientId: "client-a",
        nonce: "locknonce-a",
      })
    ).rejects.toThrow("simulated crash before lock publication");
    await expect(readFile(store.paths.lockFile, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});
