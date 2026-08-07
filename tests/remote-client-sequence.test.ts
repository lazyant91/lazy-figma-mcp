import { describe, expect, test } from "bun:test";
import {
  executeSequence,
  resolveStepReferences,
} from "../src/remote-client/sequence";

describe("Remote sequence execution", () => {
  test("resolves only prior-step object keys and numeric array indexes", () => {
    const results = new Map<string, unknown>([["card", { nodeIds: ["1:3"] }]]);
    expect(
      resolveStepReferences({ parentId: { $ref: "card.nodeIds.0" } }, results)
    ).toEqual({ parentId: "1:3" });
    expect(() =>
      resolveStepReferences(
        { parentId: { $ref: "future.nodeIds.0" } },
        results
      )
    ).toThrow(/invalid_step_reference/);
    expect(() =>
      resolveStepReferences({ x: { $ref: "card.__proto__.x" } }, results)
    ).toThrow(/invalid_step_reference/);
    expect(() =>
      resolveStepReferences({ x: { $ref: "card.nodeIds.nope" } }, results)
    ).toThrow(/invalid_step_reference/);
  });

  test("stops after a failed step and preserves completed results", async () => {
    const calls: string[] = [];
    const result = await executeSequence(
      {
        id: "login",
        action: "sequence",
        steps: [
          { id: "card", tool: "create_frame", arguments: {} },
          {
            id: "title",
            tool: "create_text",
            arguments: { parentId: { $ref: "card.nodeIds.0" } },
          },
          { id: "button", tool: "create_frame", arguments: {} },
        ],
      },
      async (tool, args, operationId) => {
        calls.push(`${operationId}:${tool}:${String(args.parentId ?? "")}`);
        if (tool === "create_text") throw new Error("title failed");
        return { nodeIds: ["1:3"] };
      }
    );

    expect(result).toMatchObject({
      state: "partial_failure",
      completedSteps: [{ id: "card", result: { nodeIds: ["1:3"] } }],
      failedStep: "title",
      unstartedSteps: ["button"],
    });
    expect(calls).toEqual([
      "login/card:create_frame:",
      "login/title:create_text:1:3",
    ]);
  });

  test("reuses cached completed step identities without repeating their calls", async () => {
    const completed = new Map<string, unknown>();
    let cardCalls = 0;
    const command = {
      id: "seq",
      action: "sequence" as const,
      steps: [
        { id: "card", tool: "create_frame", arguments: {} },
        { id: "title", tool: "create_text", arguments: {} },
      ],
    };

    const first = await executeSequence(
      command,
      async (tool) => {
        if (tool === "create_frame") {
          cardCalls += 1;
          return { nodeIds: ["1:2"] };
        }
        throw new Error("temporary");
      },
      completed
    );
    expect(first.state).toBe("partial_failure");

    const second = await executeSequence(
      command,
      async (tool) => {
        if (tool === "create_frame") cardCalls += 1;
        return { nodeIds: [tool === "create_text" ? "1:3" : "1:2"] };
      },
      completed
    );
    expect(second.state).toBe("succeeded");
    expect(cardCalls).toBe(1);
  });
});
