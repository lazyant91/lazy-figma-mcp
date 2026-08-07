import { describe, expect, test } from "bun:test";
import {
  REMOTE_OPERATION_META_KEY,
  readRemoteOperationId,
} from "../src/remote-operation";
import { buildMcpToolRequest } from "../src/remote-client/session";

describe("Remote Figma operation identity", () => {
  test("reads only non-empty string or finite numeric operation ids", () => {
    expect(REMOTE_OPERATION_META_KEY).toBe("io.lazyfigma/operation-id");
    expect(readRemoteOperationId({ [REMOTE_OPERATION_META_KEY]: " req-123 " })).toBe(
      "req-123"
    );
    expect(readRemoteOperationId({ [REMOTE_OPERATION_META_KEY]: 42 })).toBe("42");
    expect(readRemoteOperationId({ [REMOTE_OPERATION_META_KEY]: "   " })).toBeUndefined();
    expect(readRemoteOperationId({ [REMOTE_OPERATION_META_KEY]: Number.NaN })).toBeUndefined();
    expect(readRemoteOperationId(undefined)).toBeUndefined();
  });

  test("builds MCP tool requests with operation identity in request metadata", () => {
    expect(buildMcpToolRequest("create_frame", { x: 1 }, "req-123")).toEqual({
      name: "create_frame",
      arguments: { x: 1 },
      _meta: { [REMOTE_OPERATION_META_KEY]: "req-123" },
    });
    expect(buildMcpToolRequest("get_document_info", {}, undefined)).toEqual({
      name: "get_document_info",
      arguments: {},
    });
  });
});
