export const MAX_TRANSPORT_PAYLOAD_BYTES = 14 * 1024 * 1024;

const CHANNEL_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export function isValidChannelName(value: unknown): value is string {
  return typeof value === "string" && CHANNEL_PATTERN.test(value);
}

export function maskChannel(channel: string): string {
  if (channel.length <= 6) return "***";
  return `${channel.slice(0, 4)}…${channel.slice(-2)}`;
}
