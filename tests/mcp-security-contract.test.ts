import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  channelShape,
  summarizeMcpMessage,
} from "../src/talk_to_figma_mcp/security-contract";

describe("MCP security contract", () => {
  test("uses the same bounded channel format as the relay", () => {
    expect(z.object(channelShape).parse({ channel: "channel123456789" })).toEqual({
      channel: "channel123456789",
    });
    expect(() => z.object(channelShape).parse({ channel: "short" })).toThrow();
    expect(() =>
      z.object(channelShape).parse({ channel: "bad channel" })
    ).toThrow();
  });

  test("summarizes messages without serializing payloads", () => {
    const summary = summarizeMcpMessage({
      type: "broadcast",
      channel: "supersecretchannel",
      message: {
        id: "req-1",
        command: "set_image_fill",
        params: { imageBase64: "PRIVATE_IMAGE_BYTES" },
      },
    });
    expect(summary).toContain("set_image_fill");
    expect(summary).toContain("req-1");
    expect(summary).not.toContain("supersecretchannel");
    expect(summary).not.toContain("PRIVATE_IMAGE_BYTES");
  });
});
