import { describe, expect, test } from "bun:test";
import { createPluginHarness } from "./helpers/figma-plugin-harness";

function createBasePages() {
  const cover = {
    id: "1:1",
    name: "Cover",
    type: "PAGE",
    children: [] as any[],
    selection: [],
  };
  const workspace = {
    id: "2:1",
    name: "Workspace",
    type: "PAGE",
    children: [] as any[],
    selection: [],
  };
  return { cover, workspace };
}

describe("page targeted creation", () => {
  test("applies optional corner radius during frame and rectangle creation", async () => {
    const { cover, workspace } = createBasePages();
    const harness = createPluginHarness({
      pages: [cover, workspace],
      currentPageId: cover.id,
    });

    const frame = await harness.call<any>("create_frame", {
      x: 0,
      y: 0,
      width: 100,
      height: 50,
      cornerRadius: 12,
    });
    const rectangle = await harness.call<any>("create_rectangle", {
      x: 0,
      y: 60,
      width: 100,
      height: 50,
      cornerRadius: 0,
    });
    const legacy = await harness.call<any>("create_frame", {
      x: 0,
      y: 120,
      width: 100,
      height: 50,
    });

    expect(frame.cornerRadius).toBe(12);
    expect(rectangle.cornerRadius).toBe(0);
    expect(legacy).toMatchObject({ width: 100, height: 50, parentId: cover.id });
    expect(legacy.cornerRadius).toBeUndefined();
  });

  test("creates a frame on pageId without switching the current page", async () => {
    const { cover, workspace } = createBasePages();
    const harness = createPluginHarness({
      pages: [cover, workspace],
      currentPageId: cover.id,
    });

    const result = await harness.call<any>("create_frame", {
      pageId: workspace.id,
      x: 10,
      y: 20,
      width: 300,
      height: 200,
      name: "Generated screen",
    });

    expect(result.parentId).toBe("2:1");
    expect(workspace.children?.map((node: any) => node.id)).toContain(result.id);
    expect(cover.children).toHaveLength(0);
    expect(harness.figma.currentPage.id).toBe("1:1");
    expect(harness.calls.setCurrentPageIds).toEqual([]);
    expect(harness.calls.loadedPageIds).toEqual(["2:1"]);
  });

  test("rejects parentId and pageId that belong to different pages", async () => {
    const parent = {
      id: "1:2",
      name: "Parent",
      type: "FRAME",
      children: [] as any[],
      appendChild(node: any) {
        this.children.push(node);
        node.parent = this;
      },
    };
    const { cover, workspace } = createBasePages();
    cover.children.push(parent);
    const harness = createPluginHarness({
      pages: [cover, workspace],
      currentPageId: cover.id,
    });

    await expect(
      harness.call("create_rectangle", {
        parentId: parent.id,
        pageId: workspace.id,
        x: 0,
        y: 0,
        width: 100,
        height: 100,
      })
    ).rejects.toThrow("PARENT_PAGE_MISMATCH");
  });

  test("preserves page error codes for component instance creation", async () => {
    const parent = {
      id: "1:2",
      name: "Parent",
      type: "FRAME",
      children: [] as any[],
      appendChild(node: any) {
        this.children.push(node);
        node.parent = this;
      },
    };
    const component: any = {
      id: "1:9",
      name: "Button",
      type: "COMPONENT",
      createInstance() {
        return {
          id: "instance:error",
          name: "Button",
          type: "INSTANCE",
          x: 0,
          y: 0,
          width: 100,
          height: 40,
          async getMainComponentAsync() {
            return component;
          },
        };
      },
    };
    const { cover, workspace } = createBasePages();
    cover.children.push(parent, component);
    const harness = createPluginHarness({
      pages: [cover, workspace],
      currentPageId: cover.id,
    });

    try {
      await harness.call("create_component_instance", {
        componentId: component.id,
        parentId: parent.id,
        pageId: workspace.id,
        x: 0,
        y: 0,
      });
      throw new Error("Expected create_component_instance to fail");
    } catch (error) {
      expect((error as Error).message.startsWith("PARENT_PAGE_MISMATCH:")).toBe(
        true
      );
    }
  });

  test("uses parentId when parent and pageId identify the same page", async () => {
    const parent = {
      id: "2:2",
      name: "Container",
      type: "FRAME",
      children: [] as any[],
      appendChild(node: any) {
        this.children.push(node);
        node.parent = this;
      },
    };
    const { cover, workspace } = createBasePages();
    workspace.children.push(parent);
    const harness = createPluginHarness({
      pages: [cover, workspace],
      currentPageId: cover.id,
    });

    const result = await harness.call<any>("create_rectangle", {
      parentId: parent.id,
      pageId: workspace.id,
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });

    expect(result.parentId).toBe(parent.id);
    expect(parent.children.map((node: any) => node.id)).toContain(result.id);
    expect(harness.figma.currentPage.id).toBe(cover.id);
  });

  test("keeps current-page behavior when no parentId or pageId is supplied", async () => {
    const { cover, workspace } = createBasePages();
    const harness = createPluginHarness({
      pages: [cover, workspace],
      currentPageId: cover.id,
    });

    const result = await harness.call<any>("create_rectangle", {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });

    expect(result.parentId).toBe("1:1");
    expect(cover.children?.map((node: any) => node.id)).toContain(result.id);
    expect(harness.calls.loadedPageIds).toEqual([]);
  });

  test("supports pageId for all page-targeted creation commands", async () => {
    const component: any = {
      id: "1:9",
      name: "Button",
      type: "COMPONENT",
      createInstance() {
        return {
          id: "instance:1",
          name: "Button",
          type: "INSTANCE",
          x: 0,
          y: 0,
          width: 100,
          height: 40,
          async getMainComponentAsync() {
            return component;
          },
        };
      },
    };
    const { cover, workspace } = createBasePages();
    cover.children.push(component);
    const harness = createPluginHarness({
      pages: [cover, workspace],
      currentPageId: cover.id,
    });

    const calls = [
      harness.call<any>("create_rectangle", {
        pageId: workspace.id,
        x: 0,
        y: 0,
        width: 10,
        height: 10,
      }),
      harness.call<any>("create_frame", {
        pageId: workspace.id,
        x: 0,
        y: 0,
        width: 10,
        height: 10,
      }),
      harness.call<any>("create_text", {
        pageId: workspace.id,
        x: 0,
        y: 0,
        text: "Text",
      }),
      harness.call<any>("create_section", {
        pageId: workspace.id,
        x: 0,
        y: 0,
        width: 10,
        height: 10,
      }),
      harness.call<any>("create_component_instance", {
        componentId: component.id,
        pageId: workspace.id,
        x: 0,
        y: 0,
      }),
    ];

    const results = await Promise.all(calls);

    expect(results.map((result) => result.parentId)).toEqual([
      "2:1",
      "2:1",
      "2:1",
      "2:1",
      "2:1",
    ]);
    expect(harness.figma.currentPage.id).toBe("1:1");
    expect(harness.calls.setCurrentPageIds).toEqual([]);
  });
});
