import { describe, expect, test } from "bun:test";
import { createPluginHarness } from "./helpers/figma-plugin-harness";

describe("page-aware focus and selection", () => {
  test("focuses a node on another page after switching once", async () => {
    const cover = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [],
      selection: [],
    };
    const button = {
      id: "2:2",
      name: "Button",
      type: "FRAME",
      visible: true,
    };
    const workspace = {
      id: "2:1",
      name: "Workspace",
      type: "PAGE",
      children: [button],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [cover, workspace],
      currentPageId: cover.id,
    });

    const result = await harness.call<any>("set_focus", {
      nodeId: button.id,
    });

    expect(result.pageChanged).toBe(true);
    expect(result.pageId).toBe(workspace.id);
    expect(result.pageName).toBe("Workspace");
    expect(harness.calls.setCurrentPageIds).toEqual([workspace.id]);
    expect(harness.figma.currentPage.selection).toEqual([button]);
    expect(harness.calls.viewportNodeIds).toEqual([[button.id]]);
  });

  test("focuses a current-page node without switching", async () => {
    const frame = {
      id: "1:2",
      name: "Frame",
      type: "FRAME",
      visible: true,
    };
    const cover = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [frame],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [cover],
      currentPageId: cover.id,
    });

    const result = await harness.call<any>("set_focus", {
      nodeId: frame.id,
    });

    expect(result.pageChanged).toBe(false);
    expect(harness.calls.setCurrentPageIds).toEqual([]);
    expect(harness.figma.currentPage.selection).toEqual([frame]);
  });

  test("selects nodes from one other page after switching", async () => {
    const first = { id: "2:2", name: "First", type: "FRAME", visible: true };
    const second = { id: "2:3", name: "Second", type: "FRAME", visible: true };
    const cover = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [],
      selection: [],
    };
    const workspace = {
      id: "2:1",
      name: "Workspace",
      type: "PAGE",
      children: [first, second],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [cover, workspace],
      currentPageId: cover.id,
    });

    const result = await harness.call<any>("set_selections", {
      nodeIds: [first.id, second.id],
    });

    expect(result.pageChanged).toBe(true);
    expect(result.pageId).toBe(workspace.id);
    expect(result.count).toBe(2);
    expect(harness.figma.currentPage.selection).toEqual([first, second]);
    expect(harness.calls.viewportNodeIds).toEqual([[first.id, second.id]]);
  });

  test("rejects mixed-page selections without partially changing selection", async () => {
    const coverNode = {
      id: "1:2",
      name: "Cover frame",
      type: "FRAME",
      visible: true,
    };
    const workspaceNode = {
      id: "2:2",
      name: "Workspace frame",
      type: "FRAME",
      visible: true,
    };
    const cover = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [coverNode],
      selection: [coverNode],
    };
    const workspace = {
      id: "2:1",
      name: "Workspace",
      type: "PAGE",
      children: [workspaceNode],
      selection: [],
    };
    const harness = createPluginHarness({
      pages: [cover, workspace],
      currentPageId: cover.id,
    });

    await expect(
      harness.call("set_selections", {
        nodeIds: [coverNode.id, workspaceNode.id],
      })
    ).rejects.toThrow("CROSS_PAGE_SELECTION_NOT_SUPPORTED");

    expect(harness.figma.currentPage.id).toBe(cover.id);
    expect(harness.figma.currentPage.selection).toEqual([coverNode]);
    expect(harness.calls.setCurrentPageIds).toEqual([]);
    expect(harness.calls.viewportNodeIds).toEqual([]);
  });
});
