import { describe, expect, test } from "bun:test";
import {
  MANAGED_RELAY_PROTOCOL_VERSION,
  parseManagedEnvelope,
  toPublicRelayStatus,
} from "../src/relay-contract";

const channel = "channel_12345678";
const pluginInstanceId = "plugin-550e8400-e29b-41d4-a716-446655440000";
const leaseId = "lease_0123456789abcdef0123456789abcdef";

describe("managed relay protocol", () => {
  test("accepts a protocol-v2 Figma plugin registration", () => {
    expect(
      parseManagedEnvelope(
        JSON.stringify({
          type: "register",
          role: "figma-plugin",
          protocolVersion: MANAGED_RELAY_PROTOCOL_VERSION,
          instanceId: pluginInstanceId,
          channel,
        })
      )
    ).toEqual({
      type: "register",
      role: "figma-plugin",
      protocolVersion: 2,
      instanceId: pluginInstanceId,
      channel,
    });
  });

  test("accepts a managed MCP join with a lease", () => {
    expect(
      parseManagedEnvelope(
        JSON.stringify({
          type: "join",
          role: "mcp",
          channel,
          leaseId,
          id: "join-request-1",
        })
      )
    ).toEqual({
      type: "join",
      role: "mcp",
      channel,
      leaseId,
      id: "join-request-1",
    });
  });

  test("rejects a managed join without a lease", () => {
    expect(() =>
      parseManagedEnvelope(
        JSON.stringify({ type: "join", role: "mcp", channel })
      )
    ).toThrow("leaseId");
  });

  test("rejects unsupported roles and protocol versions", () => {
    expect(() =>
      parseManagedEnvelope(
        JSON.stringify({
          type: "register",
          role: "mcp",
          protocolVersion: 2,
          instanceId: pluginInstanceId,
          channel,
        })
      )
    ).toThrow("role");
    expect(() =>
      parseManagedEnvelope(
        JSON.stringify({
          type: "register",
          role: "figma-plugin",
          protocolVersion: 1,
          instanceId: pluginInstanceId,
          channel,
        })
      )
    ).toThrow("protocolVersion");
  });

  test("rejects malformed managed identifiers", () => {
    for (const [field, value] of [
      ["instanceId", "bad id"],
      ["leaseId", "short"],
      ["clientId", "not/a/client"],
    ] as const) {
      const parserInput =
        field === "instanceId"
          ? {
              type: "register",
              role: "figma-plugin",
              protocolVersion: 2,
              instanceId: value,
              channel,
            }
          : field === "leaseId"
            ? { type: "join", role: "mcp", channel, leaseId: value }
            : { type: "presence", clientId: value };
      expect(() => parseManagedEnvelope(JSON.stringify(parserInput))).toThrow(
        field
      );
    }
  });

  test("removes secrets from public relay status", () => {
    const publicStatus = toPublicRelayStatus({
      running: true,
      protocolVersion: 2,
      presenceCount: 1,
      pluginConnected: true,
      pluginConflict: false,
      leaseActive: true,
      controlToken: "do-not-leak",
      channel: "secret-channel",
      leaseId: "secret-lease",
      instanceNonce: "secret-nonce",
    });

    expect(publicStatus).toEqual({
      running: true,
      protocolVersion: 2,
      presenceCount: 1,
      pluginConnected: true,
      pluginConflict: false,
      leaseActive: true,
    });
    expect(JSON.stringify(publicStatus)).not.toMatch(
      /do-not-leak|secret-channel|secret-lease|secret-nonce/
    );
  });
});
