export const REMOTE_OPERATION_META_KEY = "io.lazyfigma/operation-id";

export function normalizeRemoteOperationId(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

export function readRemoteOperationId(
  meta: Record<string, unknown> | undefined
): string | undefined {
  return normalizeRemoteOperationId(meta?.[REMOTE_OPERATION_META_KEY]);
}
