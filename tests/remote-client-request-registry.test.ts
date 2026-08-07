import { describe, expect, test } from "bun:test";
import { RemoteProtocolError } from "../src/remote-client/protocol";
import { RequestRegistry } from "../src/remote-client/request-registry";

describe("Remote request registry", () => {
  test("deduplicates equal payloads and rejects conflicting reuse of an id", () => {
    const registry = new RequestRegistry();
    const first = registry.register("a", {
      action: "call",
      tool: "create_frame",
      arguments: { y: 2, x: 1 },
    });
    expect(first.kind).toBe("new");

    const duplicate = registry.register("a", {
      tool: "create_frame",
      arguments: { x: 1, y: 2 },
      action: "call",
    });
    expect(duplicate.kind).toBe("duplicate");
    expect(duplicate.record.state).toBe("queued");

    const conflict = registry.register("a", {
      action: "call",
      tool: "create_frame",
      arguments: { x: 2, y: 2 },
    });
    expect(conflict.kind).toBe("conflict");
  });

  test("tracks legal state transitions and replays completed results", () => {
    const registry = new RequestRegistry();
    registry.register("a", { action: "call", tool: "create_frame", arguments: {} });
    registry.markRunning("a");
    registry.markSucceeded(
      "a",
      { nodeIds: ["1:2"] },
      { queueWaitMs: 1, mcpElapsedMs: 4, totalElapsedMs: 5 }
    );

    expect(registry.get("a")).toMatchObject({
      state: "succeeded",
      result: { nodeIds: ["1:2"] },
      timing: { queueWaitMs: 1, mcpElapsedMs: 4, totalElapsedMs: 5 },
    });

    const replay = registry.register("a", {
      arguments: {},
      tool: "create_frame",
      action: "call",
    });
    expect(replay.kind).toBe("duplicate");
    expect(replay.record.result).toEqual({ nodeIds: ["1:2"] });
    expect(() => registry.markRunning("a")).toThrow(RemoteProtocolError);
  });

  test("keeps a running duplicate running and supports failure and ambiguous completion", () => {
    const registry = new RequestRegistry();
    registry.register("run", { action: "call", tool: "create_text", arguments: {} });
    registry.markRunning("run");
    const duplicate = registry.register("run", {
      tool: "create_text",
      arguments: {},
      action: "call",
    });
    expect(duplicate.record.state).toBe("running");

    registry.register("failed", { action: "call", tool: "create_text", arguments: {} });
    registry.markFailed("failed", { code: "tool_error", message: "failed" });
    expect(registry.get("failed")?.state).toBe("failed");

    registry.register("unknown", { action: "call", tool: "create_frame", arguments: {} });
    registry.markCompletionUnknown("unknown", {
      code: "completion_unknown",
      message: "result not confirmed",
    });
    expect(registry.get("unknown")?.state).toBe("completion_unknown");
  });

  test("rejects unknown ids and non-JSON payload values", () => {
    const registry = new RequestRegistry();
    expect(() => registry.markRunning("missing")).toThrow(RemoteProtocolError);
    expect(() => registry.register("bad", { value: undefined })).toThrow(RemoteProtocolError);
  });
});
