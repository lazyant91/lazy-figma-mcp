import {
  isValidChannelName,
  maskChannel,
  MAX_TRANSPORT_PAYLOAD_BYTES,
} from "./mcp_server/channel-security.js";
import {
  parseManagedEnvelope,
  type ManagedMcpJoin,
  type PluginRegistration,
} from "./relay-contract.js";

export { isValidChannelName, maskChannel };

export const DEFAULT_RELAY_HOST = "127.0.0.1";
export const DEFAULT_RELAY_PORT = 3055;
export const MAX_RELAY_PAYLOAD_BYTES = MAX_TRANSPORT_PAYLOAD_BYTES;
export const MAX_CHANNEL_CLIENTS = 2;
export const MAX_CHANNEL_LENGTH = 64;

export interface RelayConfig {
  hostname: string;
  port: number;
  maxPayloadLength: number;
}

export interface LegacyRelayEnvelope {
  type: "join" | "message" | "progress_update";
  channel: string;
  id?: string;
  message?: Record<string, unknown>;
}

export type RelayEnvelope =
  | LegacyRelayEnvelope
  | PluginRegistration
  | ManagedMcpJoin;

type RelayEnvironment = Record<string, string | undefined>;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function parsePort(value: string | undefined): number {
  if (!value) return DEFAULT_RELAY_PORT;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid relay port: ${value}`);
  }
  return port;
}

export function getRelayConfig(env: RelayEnvironment = process.env): RelayConfig {
  const hostname = env.FIGMA_MCP_HOST || DEFAULT_RELAY_HOST;
  if (!LOOPBACK_HOSTS.has(hostname) && env.FIGMA_MCP_ALLOW_REMOTE !== "1") {
    throw new Error(
      "Non-loopback relay binding requires FIGMA_MCP_ALLOW_REMOTE=1."
    );
  }

  return {
    hostname,
    port: parsePort(env.FIGMA_MCP_PORT || env.PORT),
    maxPayloadLength: MAX_RELAY_PAYLOAD_BYTES,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readText(raw: string | Buffer | ArrayBuffer | Uint8Array): string {
  if (typeof raw === "string") return raw;
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString("utf8");
  return Buffer.from(raw).toString("utf8");
}

function validateId(value: unknown, label: string): void {
  if (typeof value !== "string" || value.length < 1 || value.length > 128) {
    throw new Error(`${label} must be a string between 1 and 128 characters.`);
  }
}

export function parseRelayEnvelope(
  raw: string | Buffer | ArrayBuffer | Uint8Array
): RelayEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readText(raw));
  } catch {
    throw new Error("Relay message must be valid JSON.");
  }

  if (!isRecord(parsed)) {
    throw new Error("Relay message must be an object.");
  }

  const type = parsed.type;
  if (type === "register") {
    return parseManagedEnvelope(readText(raw)) as
      | PluginRegistration
      | ManagedMcpJoin;
  }
  if (type === "join" && parsed.role !== undefined) {
    if (parsed.role !== "mcp") {
      throw new Error("Unsupported managed relay role.");
    }
    return parseManagedEnvelope(readText(raw)) as ManagedMcpJoin;
  }
  if (type !== "join" && type !== "message" && type !== "progress_update") {
    throw new Error("Unsupported relay message type.");
  }

  if (!isValidChannelName(parsed.channel)) {
    throw new Error(
      "Channel must be 8-64 characters using letters, numbers, _ or -."
    );
  }

  if (parsed.id !== undefined) validateId(parsed.id, "Envelope id");

  if (type === "join") {
    return {
      type,
      channel: parsed.channel,
      id: parsed.id as string | undefined,
    };
  }

  if (!isRecord(parsed.message)) {
    throw new Error("Relay message type requires a message object.");
  }

  validateId(parsed.message.id, "Message id");

  if (type === "message") {
    if (parsed.message.command !== undefined) {
      validateId(parsed.message.command, "Command");
      if (
        parsed.message.params !== undefined &&
        !isRecord(parsed.message.params)
      ) {
        throw new Error("Command params must be an object.");
      }
    } else if (!("result" in parsed.message) && !("error" in parsed.message)) {
      throw new Error("Message must contain a command, result, or error.");
    }
  }

  return {
    type,
    channel: parsed.channel,
    id: parsed.id as string | undefined,
    message: parsed.message,
  };
}

export function summarizeRelayEnvelope(envelope: RelayEnvelope): string {
  const message = "message" in envelope ? envelope.message : undefined;
  const command =
    message && typeof message.command === "string" ? message.command : undefined;
  const id =
    message && typeof message.id === "string"
      ? message.id
      : "id" in envelope
        ? envelope.id
        : undefined;
  const resultKind = message
    ? "error" in message
      ? "error"
      : "result" in message
        ? "result"
        : command
          ? "command"
          : "message"
    : envelope.type;

  return [
    `type=${envelope.type}`,
    `channel=${maskChannel(envelope.channel)}`,
    id ? `id=${id}` : null,
    command ? `command=${command}` : null,
    `kind=${resultKind}`,
  ]
    .filter(Boolean)
    .join(" ");
}
