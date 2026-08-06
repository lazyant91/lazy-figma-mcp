import { isValidChannelName } from "./mcp_server/channel-security.js";

export const RELAY_SERVICE_ID = "lazy-figma-mcp-relay";
export const MANAGED_RELAY_PROTOCOL_VERSION = 2 as const;

const MANAGED_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

export type PluginRegistration = {
  type: "register";
  role: "figma-plugin";
  protocolVersion: 2;
  instanceId: string;
  channel: string;
};

export type ManagedMcpJoin = {
  type: "join";
  role: "mcp";
  channel: string;
  leaseId: string;
  id?: string;
};

export type PresenceRequest = {
  type: "presence";
  clientId: string;
};

export type AcquireRequest = {
  clientId: string;
  requestedChannel?: string;
};

export type ReleaseRequest = {
  clientId: string;
  leaseId: string;
};

export type ShutdownRequest = {
  clientId: string;
  force: boolean;
};

export type ManagedEnvelope =
  | PluginRegistration
  | ManagedMcpJoin
  | PresenceRequest;

export type PrepareFigmaStatus =
  | "ready"
  | "plugin_not_connected"
  | "plugin_busy"
  | "plugin_conflict"
  | "relay_port_conflict"
  | "legacy_relay_detected"
  | "relay_unhealthy"
  | "protocol_mismatch"
  | "roundtrip_failed";

export interface RelayPublicStatus {
  running: boolean;
  protocolVersion: number | null;
  presenceCount: number;
  pluginConnected: boolean;
  pluginConflict: boolean;
  leaseActive: boolean;
}

type InternalRelayStatus = RelayPublicStatus & Record<string, unknown>;

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Managed relay message must be an object.");
  }
  return value as Record<string, unknown>;
}

export function parsePresenceRequest(value: unknown): PresenceRequest {
  const parsed = asRecord(value);
  return {
    type: "presence",
    clientId: requireManagedId(parsed.clientId, "clientId"),
  };
}

export function parseAcquireRequest(value: unknown): AcquireRequest {
  const parsed = asRecord(value);
  const requestedChannel =
    parsed.requestedChannel === undefined
      ? undefined
      : requireChannel(parsed.requestedChannel);
  return {
    clientId: requireManagedId(parsed.clientId, "clientId"),
    ...(requestedChannel ? { requestedChannel } : {}),
  };
}

export function parseReleaseRequest(value: unknown): ReleaseRequest {
  const parsed = asRecord(value);
  return {
    clientId: requireManagedId(parsed.clientId, "clientId"),
    leaseId: requireManagedId(parsed.leaseId, "leaseId"),
  };
}

export function parseShutdownRequest(value: unknown): ShutdownRequest {
  const parsed = asRecord(value);
  if (parsed.force !== undefined && typeof parsed.force !== "boolean") {
    throw new Error("force must be a boolean.");
  }
  return {
    clientId: requireManagedId(parsed.clientId, "clientId"),
    force: parsed.force === true,
  };
}

function readJson(raw: string | Buffer | ArrayBuffer | Uint8Array): unknown {
  const text =
    typeof raw === "string"
      ? raw
      : raw instanceof ArrayBuffer
        ? Buffer.from(raw).toString("utf8")
        : Buffer.from(raw).toString("utf8");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Managed relay message must be valid JSON.");
  }
}

export function isValidManagedId(value: unknown): value is string {
  return typeof value === "string" && MANAGED_ID_PATTERN.test(value);
}

function requireManagedId(
  value: unknown,
  field: "instanceId" | "leaseId" | "clientId" | "id"
): string {
  if (!isValidManagedId(value)) {
    throw new Error(`${field} must be 8-128 URL-safe characters.`);
  }
  return value;
}

function requireChannel(value: unknown): string {
  if (!isValidChannelName(value)) {
    throw new Error(
      "channel must be 8-64 characters using letters, numbers, _ or -."
    );
  }
  return value;
}

export function parseManagedEnvelope(
  raw: string | Buffer | ArrayBuffer | Uint8Array
): ManagedEnvelope {
  const parsed = asRecord(readJson(raw));

  if (parsed.type === "register") {
    if (parsed.role !== "figma-plugin") {
      throw new Error("role must be figma-plugin for registration.");
    }
    if (parsed.protocolVersion !== MANAGED_RELAY_PROTOCOL_VERSION) {
      throw new Error("protocolVersion must be 2.");
    }
    return {
      type: "register",
      role: "figma-plugin",
      protocolVersion: MANAGED_RELAY_PROTOCOL_VERSION,
      instanceId: requireManagedId(parsed.instanceId, "instanceId"),
      channel: requireChannel(parsed.channel),
    };
  }

  if (parsed.type === "join" && parsed.role === "mcp") {
    return {
      type: "join",
      role: "mcp",
      channel: requireChannel(parsed.channel),
      leaseId: requireManagedId(parsed.leaseId, "leaseId"),
      ...(parsed.id === undefined
        ? {}
        : { id: requireManagedId(parsed.id, "id") }),
    };
  }

  if (parsed.type === "presence") {
    return {
      type: "presence",
      clientId: requireManagedId(parsed.clientId, "clientId"),
    };
  }

  if (parsed.type === "join") {
    throw new Error("role must be mcp for a managed join.");
  }
  throw new Error("Unsupported managed relay message type.");
}

export function toPublicRelayStatus(
  status: InternalRelayStatus
): RelayPublicStatus {
  return {
    running: status.running,
    protocolVersion: status.protocolVersion,
    presenceCount: status.presenceCount,
    pluginConnected: status.pluginConnected,
    pluginConflict: status.pluginConflict,
    leaseActive: status.leaseActive,
  };
}
