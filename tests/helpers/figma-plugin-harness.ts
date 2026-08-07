import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";

export type MockNode = {
  id: string;
  name: string;
  type: string;
  visible?: boolean;
  parent?: MockNode | null;
  children?: MockNode[];
  selection?: MockNode[];
  loadAsync?: () => Promise<void>;
  appendChild?: (node: MockNode) => void;
  findAllWithCriteria?: (criteria: { types: string[] }) => MockNode[];
  [key: string]: any;
};

export type HarnessOptions = {
  pages: MockNode[];
  currentPageId: string;
  extraNodes?: MockNode[];
};

export type PluginHarness = {
  figma: any;
  calls: {
    loadedPageIds: string[];
    pageChildrenReads: string[];
    setCurrentPageIds: string[];
    viewportNodeIds: string[][];
    uiMessages: unknown[];
  };
  call<T = unknown>(command: string, params?: Record<string, unknown>): Promise<T>;
  runPlugin(command?: string): void;
  evaluate<T = unknown>(expression: string): T;
};

function attachTree(node: MockNode, parent: MockNode | null = null): void {
  node.parent = parent;
  for (const child of node.children || []) attachTree(child, node);
}

function collectNodes(node: MockNode, result: Map<string, MockNode>): void {
  result.set(node.id, node);
  for (const child of node.children || []) collectNodes(child, result);
}

export function createPluginHarness(options: HarnessOptions): PluginHarness {
  const calls = {
    loadedPageIds: [] as string[],
    pageChildrenReads: [] as string[],
    setCurrentPageIds: [] as string[],
    viewportNodeIds: [] as string[][],
    uiMessages: [] as unknown[],
  };
  const nodes = new Map<string, MockNode>();
  const eventHandlers = new Map<string, (event: any) => void>();

  for (const page of options.pages) {
    attachTree(page);
    collectNodes(page, nodes);
    const pageChildren = [...(page.children || [])];

    if (!page.selection) page.selection = [];
    if (!page.loadAsync) {
      page.loadAsync = async () => {
        calls.loadedPageIds.push(page.id);
      };
    }
    if (!page.appendChild) {
      page.appendChild = (node: MockNode) => {
        pageChildren.push(node);
        node.parent = page;
        nodes.set(node.id, node);
      };
    }
    if (!page.findAllWithCriteria) {
      page.findAllWithCriteria = ({ types }) => {
        const found: MockNode[] = [];
        const visit = (node: MockNode) => {
          if (types.includes(node.type)) found.push(node);
          for (const child of node.children || []) visit(child);
        };
        for (const child of pageChildren) visit(child);
        return found;
      };
    }

    Object.defineProperty(page, "children", {
      configurable: true,
      get() {
        calls.pageChildrenReads.push(page.id);
        return pageChildren;
      },
      set(value: MockNode[]) {
        pageChildren.splice(0, pageChildren.length, ...(value || []));
      },
    });
  }

  for (const node of options.extraNodes || []) {
    attachTree(node, node.parent || null);
    collectNodes(node, nodes);
  }

  let currentPage = options.pages.find((page) => page.id === options.currentPageId);
  if (!currentPage) throw new Error(`Unknown current page: ${options.currentPageId}`);

  let generatedId = 0;
  function createGeneratedNode(type: string): MockNode {
    generatedId += 1;
    const children: MockNode[] = [];
    const node: MockNode = {
      id: `generated:${generatedId}`,
      name: type,
      type,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      visible: true,
      fills: [],
      strokes: [],
      strokeWeight: 0,
      layoutMode: "NONE",
      layoutWrap: "NO_WRAP",
      children,
      resize(width: number, height: number) {
        node.width = width;
        node.height = height;
      },
      resizeWithoutConstraints(width: number, height: number) {
        node.width = width;
        node.height = height;
      },
      appendChild(child: MockNode) {
        children.push(child);
        child.parent = node;
        nodes.set(child.id, child);
      },
    };
    if (type === "FRAME" || type === "RECTANGLE") {
      node.cornerRadius = 0;
    }
    nodes.set(node.id, node);
    return node;
  }

  const figma: any = {
    root: { children: options.pages },
    get currentPage() {
      return currentPage;
    },
    ui: {
      postMessage(message: unknown) {
        calls.uiMessages.push(message);
      },
      onmessage: null,
    },
    clientStorage: {
      async getAsync() {
        return null;
      },
      async setAsync() {},
    },
    viewport: {
      scrollAndZoomIntoView(targets: MockNode[]) {
        calls.viewportNodeIds.push(targets.map((node) => node.id));
      },
    },
    mixed: Symbol("mixed"),
    showUI() {},
    on(event: string, handler: (event: any) => void) {
      eventHandlers.set(event, handler);
    },
    notify() {},
    closePlugin() {},
    async getNodeByIdAsync(id: string) {
      return nodes.get(id) || null;
    },
    async setCurrentPageAsync(page: MockNode) {
      currentPage = page;
      calls.setCurrentPageIds.push(page.id);
    },
    createRectangle() {
      return createGeneratedNode("RECTANGLE");
    },
    createFrame() {
      return createGeneratedNode("FRAME");
    },
    createSection() {
      return createGeneratedNode("SECTION");
    },
    createText() {
      const node = createGeneratedNode("TEXT");
      node.fontName = { family: "Inter", style: "Regular" };
      node.fontSize = 14;
      node.characters = "";
      return node;
    },
    async loadFontAsync() {},
  };

  const context = vm.createContext({
    figma,
    __html__: "",
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    setTimeout,
    clearTimeout,
    Promise,
    Map,
    Set,
    Date,
    Math,
    JSON,
    Uint8Array,
  });
  const code = readFileSync(
    resolve(process.cwd(), "src/plugin/code.js"),
    "utf8"
  );
  vm.runInContext(code, context, { filename: "code.js" });

  return {
    figma,
    calls,
    async call<T>(command: string, params: Record<string, unknown> = {}) {
      (context as any).__command = command;
      (context as any).__params = params;
      return (await vm.runInContext(
        "handleCommand(__command, __params)",
        context
      )) as T;
    },
    runPlugin(command = "") {
      eventHandlers.get("run")?.({ command });
    },
    evaluate<T>(expression: string) {
      return vm.runInContext(expression, context) as T;
    },
  };
}
