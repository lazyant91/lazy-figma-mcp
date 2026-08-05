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
