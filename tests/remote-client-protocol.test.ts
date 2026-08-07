import { describe, expect, test } from "bun:test";
import {
  RemoteProtocolError,
  formatRemoteResponse,
  parseRemoteCommand,
  validateRequiredArguments,
} from "../src/remote-client/protocol";

describe("Remote Figma client protocol", () => {
  test("parses supported commands with an echoed request id", () => {
    expect(
      parseRemoteCommand(
        JSON.stringify({
          id: "call-1",
          action: "call",
          tool: "get_document_info",
          arguments: { refresh: true },
        })
      )
    ).toEqual({
      id: "call-1",
      action: "call",
      tool: "get_document_info",
      arguments: { refresh: true },
    });

    expect(
      parseRemoteCommand(
        JSON.stringify({
          id: 2,
          action: "export",
          nodeId: "1:2",
          format: "PNG",
          scale: 0.5,
        })
      )
    ).toMatchObject({ id: 2, action: "export", nodeId: "1:2" });
  });

  test("parses event mode, request status, and sequence commands without breaking legacy calls", () => {
    expect(
      parseRemoteCommand(
        '{"id":"x","action":"call","responseMode":"events","tool":"create_frame","arguments":{}}'
      )
    ).toMatchObject({ id: "x", action: "call", responseMode: "events" });

    expect(
      parseRemoteCommand(
        '{"id":"s","action":"request_status","requestId":"x"}'
      )
    ).toMatchObject({ id: "s", action: "request_status", requestId: "x" });

    expect(
      parseRemoteCommand(
        '{"id":"q","action":"sequence","steps":[{"id":"card","tool":"create_frame","arguments":{"x":0,"y":0,"width":10,"height":10}}]}'
      )
    ).toMatchObject({ id: "q", action: "sequence" });

    expect(
      parseRemoteCommand(
        '{"id":"legacy","action":"call","tool":"get_document_info","arguments":{}}'
      )
    ).toEqual({
      id: "legacy",
      action: "call",
      tool: "get_document_info",
      arguments: {},
    });
  });

  test("rejects duplicate sequence step ids", () => {
    expect(() =>
      parseRemoteCommand(
        '{"id":"q","action":"sequence","steps":[{"id":"dup","tool":"create_frame","arguments":{}},{"id":"dup","tool":"create_text","arguments":{}}]}'
      )
    ).toThrow(RemoteProtocolError);
  });

  test("rejects malformed JSON with a stable error code", () => {
    try {
      parseRemoteCommand("{not-json}");
      throw new Error("expected parse failure");
    } catch (error) {
      expect(error).toBeInstanceOf(RemoteProtocolError);
      expect((error as RemoteProtocolError).code).toBe("invalid_json");
    }
  });

  test("rejects unknown actions instead of guessing", () => {
    try {
      parseRemoteCommand(JSON.stringify({ id: 1, action: "create_screen" }));
      throw new Error("expected validation failure");
    } catch (error) {
      expect(error).toBeInstanceOf(RemoteProtocolError);
      expect((error as RemoteProtocolError).code).toBe("invalid_command");
    }
  });

  test("reports every missing required tool argument", () => {
    const tool = {
      name: "create_frame",
      inputSchema: {
        type: "object" as const,
        properties: {
          x: { type: "number" },
          y: { type: "number" },
          width: { type: "number" },
          height: { type: "number" },
        },
        required: ["x", "y", "width", "height"],
      },
    };

    expect(validateRequiredArguments(tool, { x: 0, width: 100 })).toEqual([
      "y",
      "height",
    ]);
    expect(
      validateRequiredArguments(tool, { x: 0, y: 0, width: 100, height: 50 })
    ).toEqual([]);
  });

  test("formats one machine-readable JSON line without leaking Error internals", () => {
    const line = formatRemoteResponse({
      id: "x",
      ok: false,
      error: { code: "invalid_command", message: "Unsupported command" },
    });

    expect(line.endsWith("\n")).toBe(true);
    expect(line.trim()).toBe(
      '{"id":"x","ok":false,"error":{"code":"invalid_command","message":"Unsupported command"}}'
    );
    expect(line).not.toContain("stack");
  });
});
