import type { FigmaCommandProgress } from "./figma-connection.js";

type ProgressExtra = {
  _meta?: Record<string, unknown>;
  sendNotification(notification: {
    method: "notifications/progress";
    params: {
      progressToken: string | number;
      progress: number;
      total?: number;
      message?: string;
    };
  }): Promise<void>;
};

export async function sendMcpProgress(
  extra: ProgressExtra,
  progress: FigmaCommandProgress
): Promise<void> {
  const progressToken = extra._meta?.progressToken;
  if (typeof progressToken !== "string" && typeof progressToken !== "number") {
    return;
  }

  await extra.sendNotification({
    method: "notifications/progress",
    params: {
      progressToken,
      progress: progress.processedItems ?? progress.progress,
      ...(progress.totalItems !== undefined
        ? { total: progress.totalItems }
        : progress.total !== undefined
          ? { total: progress.total }
          : {}),
      ...(progress.message !== undefined ? { message: progress.message } : {}),
    },
  });
}
