import { describe, expect, test } from "bun:test";
import { createPluginHarness } from "./helpers/figma-plugin-harness";

describe("page context index", () => {
  test("indexes all page metadata without loading non-current pages", async () => {
    const cover = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [{ id: "1:2", name: "Hero", type: "FRAME" }],
      selection: [],
    };
    const buttons = {
      id: "2:1",
      name: "Buttons",
      type: "PAGE",
      children: [{ id: "2:2", name: "Filled", type: "COMPONENT" }],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [cover, buttons],
      currentPageId: cover.id,
    });

    const result = await harness.call<any>("get_document_info");

    expect(result.contextRevision).toBe(1);
    expect(result.pages).toEqual([
      { id: "1:1", name: "Cover", index: 0, isCurrent: true },
      { id: "2:1", name: "Buttons", index: 1, isCurrent: false },
    ]);
    expect(result.currentPage).toEqual({
      id: "1:1",
      name: "Cover",
      index: 0,
      childCount: 1,
    });
    expect(result.children).toEqual([
      { id: "1:2", name: "Hero", type: "FRAME" },
    ]);
    expect(harness.calls.loadedPageIds).toEqual([]);
    expect(harness.calls.pageChildrenReads).not.toContain("2:1");
  });

  test("reuses the index until refresh is requested", async () => {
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

    const first = await harness.call<any>("get_document_info");
    const second = await harness.call<any>("get_document_info");
    const refreshed = await harness.call<any>("get_document_info", {
      refresh: true,
    });

    expect(first.contextRevision).toBe(1);
    expect(second.contextRevision).toBe(1);
    expect(refreshed.contextRevision).toBe(2);
  });

  test("removes deleted page ids from loaded state during refresh", async () => {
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
      children: [],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [cover, buttons],
      currentPageId: cover.id,
    });

    await harness.call("get_document_info");
    await harness.evaluate<Promise<unknown>>('ensurePageLoaded("2:1")');
    harness.figma.root.children.splice(1, 1);
    await harness.call("get_document_info", { refresh: true });

    const loaded = harness.evaluate<string[]>(
      "Array.from(documentContext.loadedPageIds)"
    );
    expect(loaded).toEqual(["1:1"]);
  });

  test("loads only the requested page and reuses its loaded state", async () => {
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
      children: [{ id: "2:2", name: "Filled", type: "COMPONENT" }],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [cover, buttons],
      currentPageId: cover.id,
    });

    const first = await harness.call<any>("get_page_info", {
      pageId: buttons.id,
    });
    const second = await harness.call<any>("get_page_info", {
      pageId: buttons.id,
    });

    expect(first).toEqual({
      id: "2:1",
      name: "Buttons",
      index: 1,
      childCount: 1,
      children: [{ id: "2:2", name: "Filled", type: "COMPONENT" }],
      contextRevision: 1,
    });
    expect(second.children).toHaveLength(1);
    expect(harness.calls.loadedPageIds).toEqual(["2:1"]);
    expect(harness.figma.currentPage.id).toBe("1:1");
  });

  test("switch_page changes the current Figma page explicitly", async () => {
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
      children: [],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [cover, buttons],
      currentPageId: cover.id,
    });

    const result = await harness.call<any>("switch_page", {
      pageId: buttons.id,
    });

    expect(result).toEqual({
      success: true,
      pageId: "2:1",
      pageName: "Buttons",
      pageChanged: true,
    });
    expect(harness.calls.setCurrentPageIds).toEqual(["2:1"]);
    expect(harness.figma.currentPage.id).toBe("2:1");
  });

  test("refreshes once then reports PAGE_NOT_FOUND", async () => {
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
      harness.call("get_page_info", { pageId: "missing" })
    ).rejects.toThrow(
      "PAGE_NOT_FOUND: Page missing does not exist in the current document."
    );

    const revision = harness.evaluate<number>("documentContext.revision");
    expect(revision).toBe(2);
  });

  test("normalizes page names and preserves duplicate page ids", async () => {
    const first = {
      id: "1:1",
      name: " Buttons ",
      type: "PAGE",
      children: [],
      selection: [],
    };
    const second = {
      id: "2:1",
      name: "buttons",
      type: "PAGE",
      children: [],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [first, second],
      currentPageId: first.id,
    });

    await harness.call("get_document_info");

    const nameIndex = harness.evaluate<Array<[string, string[]]>>(
      "Array.from(documentContext.pageIdsByNormalizedName.entries())"
    );
    expect(nameIndex).toEqual([["buttons", ["1:1", "2:1"]]]);
  });
});
