import { describe, expect, test } from "bun:test";
import {
  getRelayConfig,
  isValidChannelName,
  parseRelayEnvelope,
  summarizeRelayEnvelope,
} from "../src/socket-security";

describe("relay security contract", () => {
  test("binds to loopback by default", () => {
    expect(getRelayConfig({})).toMatchObject({
      hostname: "127.0.0.1",
      port: 3055,
    });
  });

  test("requires explicit opt-in for non-loopback binding", () => {
    expect(() => getRelayConfig({ FIGMA_MCP_HOST: "0.0.0.0" })).toThrow(
      "FIGMA_MCP_ALLOW_REMOTE=1"
    );
    expect(
      getRelayConfig({
        FIGMA_MCP_HOST: "0.0.0.0",
        FIGMA_MCP_ALLOW_REMOTE: "1",
      }).hostname
    ).toBe("0.0.0.0");
  });

  test("validates channel names", () => {
    expect(isValidChannelName("abc12345")).toBe(true);
    expect(isValidChannelName("short")).toBe(false);
    expect(isValidChannelName("bad channel")).toBe(false);
    expect(isValidChannelName("a".repeat(65))).toBe(false);
  });

  test("parses valid relay envelopes and rejects malformed ones", () => {
    const parsed = parseRelayEnvelope(
      JSON.stringify({
        type: "message",
        channel: "abc12345",
        message: {
          id: "req-1",
          command: "get_document_info",
          params: {},
        },
      })
    );
    expect(parsed.type).toBe("message");
    expect(() =>
      parseRelayEnvelope(
        JSON.stringify({ type: "message", channel: "abc12345" })
      )
    ).toThrow("message object");
  });

  test("accepts the plugin progress-update envelope", () => {
    const parsed = parseRelayEnvelope(
      JSON.stringify({
        id: "req-progress",
        type: "progress_update",
        channel: "abc12345",
        message: {
          id: "req-progress",
          type: "progress_update",
          data: {
            commandType: "scan_text_nodes",
            progress: 50,
          },
        },
      })
    );
    expect(parsed.type).toBe("progress_update");
  });

  test("parses managed plugin registrations through the relay boundary", () => {
    const parsed = parseRelayEnvelope(
      JSON.stringify({
        type: "register",
        role: "figma-plugin",
        protocolVersion: 2,
        instanceId: "plugin-550e8400-e29b-41d4-a716-446655440000",
        channel: "channel_12345678",
      })
    );

    expect(parsed).toMatchObject({
      type: "register",
      role: "figma-plugin",
      protocolVersion: 2,
    });
  });

  test("rejects explicit roles that are not valid managed joins", () => {
    expect(() =>
      parseRelayEnvelope(
        JSON.stringify({
          type: "join",
          role: "figma-plugin",
          channel: "channel_12345678",
        })
      )
    ).toThrow(/role/i);
  });

  test("summaries redact channel secrets and message payloads", () => {
    const envelope = parseRelayEnvelope(
      JSON.stringify({
        type: "message",
        channel: "supersecretchannel",
        message: {
          id: "req-2",
          command: "set_image_fill",
          params: { imageBase64: "PRIVATE_IMAGE_BYTES" },
        },
      })
    );
    const summary = summarizeRelayEnvelope(envelope);
    expect(summary).toContain("set_image_fill");
    expect(summary).not.toContain("supersecretchannel");
    expect(summary).not.toContain("PRIVATE_IMAGE_BYTES");
  });
});
