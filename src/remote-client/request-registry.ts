import { createHash } from "node:crypto";
import { RemoteProtocolError, type RemoteErrorPayload, type RemoteResponseTiming } from "./protocol";

export type RequestState =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "completion_unknown";

export interface RequestRecord {
  id: string | number;
  fingerprint: string;
  payload: unknown;
  state: RequestState;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  result?: unknown;
  error?: RemoteErrorPayload;
  timing?: RemoteResponseTiming;
}

export type RegisterResult =
  | { kind: "new"; record: RequestRecord }
  | { kind: "duplicate"; record: RequestRecord }
  | { kind: "conflict"; record: RequestRecord };

function canonicalizeJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new RemoteProtocolError(
        "invalid_request_payload",
        "Request payload must contain only finite JSON values."
      );
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new RemoteProtocolError(
        "invalid_request_payload",
        "Request payload must contain only plain JSON objects."
      );
    }
    const object = value as Record<string, unknown>;
    const keys = Object.keys(object).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalizeJson(object[key])}`)
      .join(",")}}`;
  }
  throw new RemoteProtocolError(
    "invalid_request_payload",
    "Request payload must contain only JSON values."
  );
}

export function fingerprintRequestPayload(payload: unknown): string {
  return createHash("sha256").update(canonicalizeJson(payload)).digest("hex");
}

const terminalStates = new Set<RequestState>([
  "succeeded",
  "failed",
  "completion_unknown",
]);

export class RequestRegistry {
  private readonly records = new Map<string | number, RequestRecord>();

  register(id: string | number, payload: unknown): RegisterResult {
    const fingerprint = fingerprintRequestPayload(payload);
    const existing = this.records.get(id);
    if (existing) {
      return {
        kind: existing.fingerprint === fingerprint ? "duplicate" : "conflict",
        record: existing,
      };
    }

    const record: RequestRecord = {
      id,
      fingerprint,
      payload,
      state: "queued",
      createdAt: Date.now(),
    };
    this.records.set(id, record);
    return { kind: "new", record };
  }

  get(id: string | number): RequestRecord | undefined {
    return this.records.get(id);
  }

  markRunning(id: string | number): RequestRecord {
    const record = this.require(id);
    if (record.state !== "queued") {
      throw new RemoteProtocolError(
        "invalid_request_state",
        `Request ${String(id)} cannot enter running from ${record.state}.`
      );
    }
    record.state = "running";
    record.startedAt = Date.now();
    return record;
  }

  markSucceeded(
    id: string | number,
    result: unknown,
    timing?: RemoteResponseTiming
  ): RequestRecord {
    const record = this.requireMutable(id);
    record.state = "succeeded";
    record.result = result;
    record.timing = timing;
    record.completedAt = Date.now();
    return record;
  }

  markFailed(
    id: string | number,
    error: RemoteErrorPayload,
    timing?: RemoteResponseTiming
  ): RequestRecord {
    const record = this.requireMutable(id);
    record.state = "failed";
    record.error = error;
    record.timing = timing;
    record.completedAt = Date.now();
    return record;
  }

  markCompletionUnknown(
    id: string | number,
    error: RemoteErrorPayload,
    timing?: RemoteResponseTiming
  ): RequestRecord {
    const record = this.requireMutable(id);
    record.state = "completion_unknown";
    record.error = error;
    record.timing = timing;
    record.completedAt = Date.now();
    return record;
  }

  private require(id: string | number): RequestRecord {
    const record = this.records.get(id);
    if (!record) {
      throw new RemoteProtocolError(
        "unknown_request",
        `Unknown request id: ${String(id)}`
      );
    }
    return record;
  }

  private requireMutable(id: string | number): RequestRecord {
    const record = this.require(id);
    if (terminalStates.has(record.state)) {
      throw new RemoteProtocolError(
        "invalid_request_state",
        `Request ${String(id)} is already terminal: ${record.state}.`
      );
    }
    return record;
  }
}
