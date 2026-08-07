import { describe, expect, test } from "bun:test";
import { RemoteCommandBroker } from "../src/remote-client/broker";
import type { RemoteResponse } from "../src/remote-client/protocol";
import { RemoteSessionError } from "../src/remote-client/session";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function waitUntil(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("condition not reached");
    await Bun.sleep(1);
  }
}

function fakeSession(callImpl: (tool: string) => Promise<unknown>) {
  return {
    start: async () => ({ state: "active" }),
    prepare: async () => ({}),
    status: async () => ({ state: "active" }),
    tools: async () => [],
    describe: async () => [],
    call: callImpl,
    exportNode: async () => ({}),
    end: async () => ({ state: "ended", childClosed: true }),
  };
}

describe("Remote command broker", () => {
  test("reports request status while a slow call is running and keeps mutations serialized", async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    const calls: string[] = [];
    const responses: RemoteResponse[] = [];
    const session = fakeSession(async (tool) => {
      calls.push(tool);
      return calls.length === 1 ? first.promise : second.promise;
    });
    const broker = new RemoteCommandBroker({
      session: session as any,
      writeResponse: async (response) => responses.push(response),
    });

    await broker.accept({
      id: "slow",
      action: "call",
      responseMode: "events",
      tool: "create_frame",
      arguments: {},
    });
    await waitUntil(() => calls.length === 1);

    await broker.accept({ id: "check", action: "request_status", requestId: "slow" });
    expect(responses).toContainEqual(
      expect.objectContaining({
        id: "check",
        event: "status",
        result: expect.objectContaining({ requestId: "slow", state: "running" }),
      })
    );

    await broker.accept({
      id: "second",
      action: "call",
      responseMode: "events",
      tool: "create_text",
      arguments: {},
    });
    await Bun.sleep(5);
    expect(calls).toEqual(["create_frame"]);

    first.resolve({ nodeIds: ["1:2"] });
    await waitUntil(() => calls.length === 2);
    second.resolve({ nodeIds: ["1:3"] });
    await broker.drainAndClose();

    expect(responses).toContainEqual(
      expect.objectContaining({ id: "slow", event: "accepted", state: "queued" })
    );
    expect(responses).toContainEqual(
      expect.objectContaining({ id: "slow", event: "running", state: "running" })
    );
    expect(responses).toContainEqual(
      expect.objectContaining({
        id: "slow",
        event: "completed",
        state: "succeeded",
        ok: true,
        timing: expect.objectContaining({
          queueWaitMs: expect.any(Number),
          mcpElapsedMs: expect.any(Number),
          totalElapsedMs: expect.any(Number),
        }),
      })
    );
    expect(responses).toContainEqual(
      expect.objectContaining({ id: "second", event: "completed", state: "succeeded", ok: true })
    );
  });

  test("caches completion_unknown mutations without dispatching the same write again", async () => {
    const responses: RemoteResponse[] = [];
    let calls = 0;
    const broker = new RemoteCommandBroker({
      session: fakeSession(async () => {
        calls += 1;
        throw new RemoteSessionError(
          "completion_unknown",
          "Mutation result was not confirmed.",
          { tool: "create_frame" }
        );
      }) as any,
      writeResponse: async (response) => responses.push(response),
    });
    const command = {
      id: "unknown-write",
      action: "call" as const,
      responseMode: "events" as const,
      tool: "create_frame",
      arguments: {},
    };

    await broker.accept(command);
    await waitUntil(() =>
      responses.some(
        (response) =>
          response.id === "unknown-write" && response.event === "completed"
      )
    );
    await broker.accept({
      id: "unknown-status",
      action: "request_status",
      requestId: "unknown-write",
    });
    await broker.accept(command);
    await broker.drainAndClose();

    expect(calls).toBe(1);
    expect(responses).toContainEqual(
      expect.objectContaining({
        id: "unknown-write",
        event: "completed",
        state: "completion_unknown",
        ok: false,
        error: expect.objectContaining({ code: "completion_unknown" }),
      })
    );
    expect(responses).toContainEqual(
      expect.objectContaining({
        id: "unknown-status",
        event: "status",
        result: expect.objectContaining({
          requestId: "unknown-write",
          state: "completion_unknown",
        }),
      })
    );
  });

  test("reports sequence partial failure without starting later steps", async () => {
    const responses: RemoteResponse[] = [];
    const calls: string[] = [];
    const broker = new RemoteCommandBroker({
      session: fakeSession(async (tool) => {
        calls.push(tool);
        if (tool === "create_text") throw new Error("title failed");
        return { nodeIds: ["1:2"] };
      }) as any,
      writeResponse: async (response) => responses.push(response),
    });

    await broker.accept({
      id: "seq",
      action: "sequence",
      responseMode: "events",
      steps: [
        { id: "card", tool: "create_frame", arguments: {} },
        {
          id: "title",
          tool: "create_text",
          arguments: { parentId: { $ref: "card.nodeIds.0" } },
        },
        { id: "button", tool: "create_frame", arguments: {} },
      ],
    });
    await broker.drainAndClose();

    expect(calls).toEqual(["create_frame", "create_text"]);
    expect(responses).toContainEqual(
      expect.objectContaining({
        id: "seq",
        event: "completed",
        state: "failed",
        ok: false,
        error: expect.objectContaining({
          code: "sequence_partial_failure",
          details: expect.objectContaining({
            state: "partial_failure",
            failedStep: "title",
            unstartedSteps: ["button"],
          }),
        }),
      })
    );
  });

  test("preserves one final response for legacy final mode", async () => {
    const responses: RemoteResponse[] = [];
    const broker = new RemoteCommandBroker({
      session: fakeSession(async () => ({ nodeIds: ["1:2"] })) as any,
      writeResponse: async (response) => responses.push(response),
    });

    await broker.accept({
      id: "legacy",
      action: "call",
      tool: "create_frame",
      arguments: {},
    });
    await broker.drainAndClose();

    expect(responses.filter((response) => response.id === "legacy")).toEqual([
      expect.objectContaining({
        id: "legacy",
        ok: true,
        action: "call",
        result: { nodeIds: ["1:2"] },
      }),
    ]);
  });
});
