import { describe, expect, test } from "bun:test";
import { REMOTE_OPERATION_META_KEY } from "../src/remote-operation";
import { RemoteOperationContext } from "../src/mcp_server/remote-operation-context";

describe("MCP remote operation context", () => {
  test("keeps request metadata across awaits and clears it outside the tool callback", async () => {
    const context = new RemoteOperationContext();
    const wrapped = context.wrapToolCallback(async (_args: unknown, _extra: unknown) => {
      await Bun.sleep(1);
      return context.currentOperationId();
    });

    await expect(
      wrapped({}, { _meta: { [REMOTE_OPERATION_META_KEY]: "req-123" } })
    ).resolves.toBe("req-123");
    expect(context.currentOperationId()).toBeUndefined();
  });

  test("leaves operation identity undefined when metadata is absent", async () => {
    const context = new RemoteOperationContext();
    const wrapped = context.wrapToolCallback(async () => context.currentOperationId());
    await expect(wrapped({})).resolves.toBeUndefined();
  });
});
