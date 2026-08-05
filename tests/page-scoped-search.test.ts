import { describe, expect, test } from "bun:test";
import { createPluginHarness } from "./helpers/figma-plugin-harness";

describe("page scoped search", () => {
  test("get_local_components searches only pageId when provided", async () => {
    const cover = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [
        {
          id: "1:2",
          name: "Cover component",
          type: "COMPONENT",
          key: "cover",
        },
      ],
      selection: [],
    };
    const buttons = {
      id: "2:1",
      name: "Buttons",
      type: "PAGE",
      children: [
        {
          id: "2:2",
          name: "Filled button",
          type: "COMPONENT",
          key: "filled",
        },
      ],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [cover, buttons],
      currentPageId: cover.id,
    });

    const result = await harness.call<any>("get_local_components", {
      pageId: buttons.id,
    });

    expect(result.count).toBe(1);
    expect(result.components).toEqual([
      {
        id: "2:2",
        name: "Filled button",
        key: "filled",
        pageId: "2:1",
        pageName: "Buttons",
      },
    ]);
    expect(harness.calls.loadedPageIds).toEqual(["2:1"]);
  });

  test("rejects simultaneous pageId and pageIds", async () => {
    const cover = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [cover],
      currentPageId: cover.id,
    });

    await expect(
      harness.call("get_local_components", {
        pageId: "1:1",
        pageIds: ["1:1"],
      })
    ).rejects.toThrow("pageId and pageIds cannot be used together");
  });

  test("scan_nodes_by_types accepts a page root without nodeId", async () => {
    const cover = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [],
      selection: [],
    };
    const buttons = {
      id: "2:1",
      name: "Buttons",
      type: "PAGE",
      children: [
        {
          id: "2:2",
          name: "Filled",
          type: "COMPONENT",
          visible: true,
          x: 0,
          y: 0,
          width: 100,
          height: 40,
        },
      ],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [cover, buttons],
      currentPageId: cover.id,
    });

    const result = await harness.call<any>("scan_nodes_by_types", {
      pageId: buttons.id,
      types: ["COMPONENT"],
    });

    expect(result.count).toBe(1);
    expect(result.matchingNodes[0].id).toBe("2:2");
    expect(result.rootIds).toEqual(["2:1"]);
    expect(harness.figma.currentPage.id).toBe("1:1");
  });

  test("keeps all-page component scan when no scope is provided", async () => {
    const pageA = {
      id: "1:1",
      name: "A",
      type: "PAGE",
      children: [{ id: "1:2", name: "A1", type: "COMPONENT" }],
      selection: [],
    };
    const pageB = {
      id: "2:1",
      name: "B",
      type: "PAGE",
      children: [{ id: "2:2", name: "B1", type: "COMPONENT" }],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [pageA, pageB],
      currentPageId: pageA.id,
    });

    const result = await harness.call<any>("get_local_components");

    expect(result.count).toBe(2);
    expect(result.components.map((component: any) => component.pageId)).toEqual([
      "1:1",
      "2:1",
    ]);
  });

  test("scan_text_nodes accepts selected page roots", async () => {
    const cover = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [],
      selection: [],
    };
    const content = {
      id: "2:1",
      name: "Content",
      type: "PAGE",
      children: [],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [cover, content],
      currentPageId: cover.id,
    });

    const result = await harness.call<any>("scan_text_nodes", {
      pageId: content.id,
      useChunking: false,
    });

    expect(result.count).toBe(0);
    expect(result.rootIds).toEqual(["2:1"]);
    expect(harness.calls.loadedPageIds).toEqual(["2:1"]);
    expect(harness.figma.currentPage.id).toBe("1:1");
  });
});
