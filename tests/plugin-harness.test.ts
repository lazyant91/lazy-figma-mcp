import { describe, expect, test } from "bun:test";
import { createPluginHarness } from "./helpers/figma-plugin-harness";

describe("Figma plugin VM harness", () => {
  test("requests one automatic connection when the plugin runs", () => {
    const page = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [page],
      currentPageId: page.id,
    });

    harness.runPlugin();
    expect(harness.calls.uiMessages).toEqual([{ type: "auto-connect" }]);
  });

  test("preserves the originating command id for reaction progress", async () => {
    const target = {
      id: "10:2",
      name: "Prototype Target",
      type: "FRAME",
      visible: true,
      reactions: [],
      children: [],
    };
    const page = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [target],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [page],
      currentPageId: page.id,
    });

    await harness.call("get_reactions", {
      nodeIds: [target.id],
      commandId: "req-a",
    });

    const progress = harness.calls.uiMessages.filter(
      (message: any) => message?.type === "command_progress"
    ) as any[];
    expect(progress.length).toBeGreaterThan(1);
    expect(progress.every((message) => message.commandId === "req-a")).toBe(true);
  });

  test("normalizes fractional and percent progress to the same 0-100 contract", async () => {
    const page = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [page],
      currentPageId: page.id,
    });

    await harness.evaluate<Promise<unknown>>(
      'sendProgressUpdate("fraction","test","in_progress",0.5,2,1,"half")'
    );
    await harness.evaluate<Promise<unknown>>(
      'sendProgressUpdate("percent","test","in_progress",50,2,1,"half")'
    );

    const updates = harness.calls.uiMessages.filter(
      (message: any) => message?.type === "command_progress"
    ) as any[];
    expect(updates.map((message) => message.progressPercent)).toEqual([50, 50]);
    expect(updates.every((message) => message.processedItems === 1)).toBe(true);
    expect(updates.every((message) => message.totalItems === 2)).toBe(true);
  });

  test("deduplicates duplicate execute-command ids while replaying the same result", async () => {
    const page = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [] as any[],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [page],
      currentPageId: page.id,
    });
    const message = {
      type: "execute-command",
      id: "dup-create",
      command: "create_frame",
      params: { x: 0, y: 0, width: 100, height: 50, commandId: "dup-create" },
    };

    const first = harness.figma.ui.onmessage(message);
    const second = harness.figma.ui.onmessage(message);
    await Promise.all([first, second]);

    expect(page.children).toHaveLength(1);
    const results = harness.calls.uiMessages.filter(
      (item: any) => item?.type === "command-result" && item.id === "dup-create"
    ) as any[];
    expect(results).toHaveLength(2);
    expect(results[0].result.id).toBe(results[1].result.id);
  });

  test("executes get_selection against the real plugin dispatcher", async () => {
    const selected = {
      id: "10:1",
      name: "Selected",
      type: "FRAME",
      visible: true,
    };
    const page = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [selected],
      selection: [selected],
    };
    const harness = createPluginHarness({
      pages: [page],
      currentPageId: page.id,
    });

    const result = await harness.call<any>("get_selection");

    expect(result.selectionCount).toBe(1);
    expect(result.selection[0]).toEqual({
      id: "10:1",
      name: "Selected",
      type: "FRAME",
      visible: true,
    });
  });
});
