import { describe, expect, test } from "bun:test";
import { sendMcpProgress } from "../src/mcp_server/mcp-progress";

describe("MCP Figma progress bridge", () => {
  test("sends standard MCP progress using processed item counts when available", async () => {
    const notifications: unknown[] = [];
    await sendMcpProgress(
      {
        _meta: { progressToken: "progress-1" },
        sendNotification: async (notification: unknown) => {
          notifications.push(notification);
        },
      },
      {
        progress: 50,
        total: 100,
        processedItems: 5,
        totalItems: 10,
        message: "half",
      }
    );

    expect(notifications).toEqual([
      {
        method: "notifications/progress",
        params: {
          progressToken: "progress-1",
          progress: 5,
          total: 10,
          message: "half",
        },
      },
    ]);
  });

  test("does nothing when the client did not request progress", async () => {
    let calls = 0;
    await sendMcpProgress(
      {
        _meta: {},
        sendNotification: async () => {
          calls += 1;
        },
      },
      { progress: 25 }
    );
    expect(calls).toBe(0);
  });
});
