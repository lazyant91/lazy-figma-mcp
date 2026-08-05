import { z } from "zod";
import {
  isValidChannelName,
  maskChannel,
  MAX_TRANSPORT_PAYLOAD_BYTES,
} from "./channel-security.js";

export const MCP_WEBSOCKET_MAX_PAYLOAD_BYTES =
  MAX_TRANSPORT_PAYLOAD_BYTES;

export const channelField = z.string().refine(isValidChannelName, {
  message:
    "Channel must be 8-64 characters using letters, numbers, _ or -.",
});

export const channelShape = {
  channel: channelField,
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function summarizeMcpMessage(value: unknown): string {
  const envelope = asRecord(value);
  if (!envelope) return "type=unknown";

  const message = asRecord(envelope.message);
  const type = typeof envelope.type === "string" ? envelope.type : "unknown";
  const channel =
    typeof envelope.channel === "string"
      ? maskChannel(envelope.channel)
      : undefined;
  const id =
    message && typeof message.id === "string"
      ? message.id
      : typeof envelope.id === "string"
        ? envelope.id
        : undefined;
  const command =
    message && typeof message.command === "string"
      ? message.command
      : undefined;
  const kind = message
    ? "error" in message
      ? "error"
      : "result" in message
        ? "result"
        : command
          ? "command"
          : "message"
    : "system";

  return [
    `type=${type}`,
    channel ? `channel=${channel}` : null,
    id ? `id=${id}` : null,
    command ? `command=${command}` : null,
    `kind=${kind}`,
  ]
    .filter(Boolean)
    .join(" ");
}
