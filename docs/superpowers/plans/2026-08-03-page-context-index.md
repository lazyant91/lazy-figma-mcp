# Page Context Index Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Figma 파일의 전체 페이지 ID와 메타데이터를 한 번 인덱싱하고, 이후 필요한 페이지만 지연 로드해 조회·검색·생성·포커스 작업에 재사용한다.

**Architecture:** Figma 플러그인 `code.js`에 세션 한정 페이지 컨텍스트와 공통 페이지 해석 헬퍼를 추가한다. MCP 서버는 기존 도구의 호환성을 유지하면서 페이지 인덱스, 페이지별 조회, 선택적 페이지 범위, 대상 페이지 생성과 명시적 화면 전환을 노출한다. 플러그인 런타임은 번들 구조를 바꾸지 않고 `bun:test`의 `vm` 기반 Figma 모킹으로 실제 `code.js` 명령을 검증한다.

**Tech Stack:** JavaScript Figma Plugin API, TypeScript, Bun 1.x test runner, Node `vm`, Zod 3.22.4, MCP SDK 1.13.1, tsup 8.4.0.

## Global Constraints

- 작업 저장소는 `lazyant91/lazy-figma-mcp`, 로컬 작업공간은 `Z:\workspace\lazy-figma-mcp`이다.
- 구현은 저장소 내부 격리 worktree `Z:\workspace\lazy-figma-mcp\.worktrees\feat-page-context-index`에서 수행한다.
- 원래 작업공간의 `feature/page-context-index` 브랜치와 커밋 `9fd4002e94eb28584f6c556370391ed0092ff7ff`는 다른 작업으로 간주해 수정·전환·병합하지 않는다.
- 구현 브랜치는 `feat/page-context-index`를 유지하고 기본 브랜치에 직접 커밋하지 않는다.
- 시작 기준 SHA는 `ddd90f3a6d454ea0b2fc29f1b084f50fd062b880`이며 승인된 설계 커밋 `eafb24b51fff84a35a0fe024e42fe7d175801a30`과 `docs/superpowers/specs/2026-08-03-page-context-index-design.md`를 기준으로 구현한다.
- `src/cursor_mcp_plugin/manifest.json`의 `documentAccess: "dynamic-page"`를 유지한다.
- 플러그인 `code.js` 직접 실행 구조와 `main: "code.js"`를 유지하며 새 번들러나 플러그인 빌드 파이프라인을 도입하지 않는다.
- 초기 페이지 인덱스는 ID, 이름, 순서, 현재 페이지 여부만 수집하고 다른 페이지의 `children`을 읽거나 `loadAsync()`를 호출하지 않는다.
- 페이지 내부 탐색은 요청된 페이지에서만 수행하고, 기본 조회·검색·생성은 Figma Desktop의 현재 화면을 전환하지 않는다.
- `switch_page`, 다른 페이지 노드 `set_focus`, 같은 다른 페이지의 `set_selections`에서만 명시적으로 화면 전환을 허용한다.
- 기존 무인자 `get_document_info`, 무인자 `get_local_components`, 페이지 미지정 생성 호출의 기존 동작을 유지한다.
- 모든 페이지를 선제 탐색하거나 페이지 컨텍스트를 `clientStorage`에 영구 저장하지 않는다.
- 모든 도구에 일괄적으로 `pageId`를 추가하지 않고 명세에서 정한 페이지 문맥 도구만 변경한다.
- 보안 취약점 검증과 보안 강화는 2차 목표로 남기고 이번 계획에 섞지 않는다.
- 사용자의 별도 승인 없이 Subagent, 병렬 에이전트, 로컬 에이전트 CLI를 사용하지 않는다. 기본 실행 방식은 현재 세션의 inline execution이다.
- GitHub Actions를 추가하지 않는다.
- 각 기능 변경은 실패 테스트 확인, 최소 구현, 통과 확인, 커밋 순서로 진행한다.

---

## File Structure

- Create: `tests/helpers/figma-plugin-harness.ts`
  - 실제 `src/cursor_mcp_plugin/code.js`를 Node `vm` 컨텍스트에서 실행한다.
  - 모킹된 `figma`, 페이지, 노드, 생성 API와 호출 기록을 제공한다.
  - 테스트가 `handleCommand()`를 호출해 실제 디스패처와 구현을 검증하게 한다.
- Create: `tests/page-context.test.ts`
  - 페이지 인덱스, 지연 로드, 갱신, 페이지 정보, 페이지 전환을 검증한다.
- Create: `tests/page-scoped-search.test.ts`
  - 페이지 범위 컴포넌트·텍스트·노드 타입 검색과 범위 충돌을 검증한다.
- Create: `tests/page-targeted-creation.test.ts`
  - `pageId`, `parentId`, 현재 페이지 우선순위와 불일치 오류를 검증한다.
- Create: `tests/page-focus-selection.test.ts`
  - 다른 페이지 포커스, 단일 페이지 선택, 교차 페이지 선택 거부를 검증한다.
- Create: `src/talk_to_figma_mcp/page-contract.ts`
  - MCP 도구에서 재사용하는 Zod raw shape와 페이지 범위 입력 검증을 제공한다.
- Create: `tests/server-page-contract.test.ts`
  - 서버 측 페이지 입력 스키마와 충돌 검증을 단위 테스트한다.
- Modify: `package.json`
  - `test` 스크립트를 추가한다.
- Modify: `src/cursor_mcp_plugin/code.js`
  - 페이지 컨텍스트, 공통 페이지 해석, 페이지 도구, 범위 검색, 대상 생성, 포커스·선택을 구현한다.
- Modify: `src/talk_to_figma_mcp/server.ts`
  - MCP 도구, 스키마, 명령 타입, 파라미터 타입, 설명과 결과 메시지를 확장한다.
- Modify: `README.md`
  - 권장 페이지 인덱스 흐름과 화면 전환 정책을 문서화한다.

---

### Task 1: Bun 플러그인 테스트 하네스 구축

**Files:**
- Create: `tests/helpers/figma-plugin-harness.ts`
- Create: `tests/plugin-harness.test.ts`
- Modify: `package.json:12-22`

**Interfaces:**
- Consumes: `src/cursor_mcp_plugin/code.js`의 전역 함수 선언과 `handleCommand(command, params)`.
- Produces: `createPluginHarness(options)`와 `PluginHarness.call(command, params)`.

- [ ] **Step 1: `package.json`에 테스트 스크립트를 추가한다**

```json
{
  "scripts": {
    "start": "bun run dist/server.js",
    "socket": "bun run src/socket.ts",
    "setup": "./scripts/setup.sh",
    "build": "tsup",
    "build:watch": "tsup --watch",
    "dev": "bun run build:watch",
    "test": "bun test",
    "pub:release": "bun run build && npm publish"
  }
}
```

- [ ] **Step 2: 실제 플러그인 파일을 실행하는 VM 하네스를 작성한다**

`tests/helpers/figma-plugin-harness.ts`에 다음 공개 타입과 함수를 작성한다.

```typescript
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
  [key: string]: unknown;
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
  };
  call<T = unknown>(command: string, params?: Record<string, unknown>): Promise<T>;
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
  };
  const nodes = new Map<string, MockNode>();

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

  const figma: any = {
    root: { children: options.pages },
    get currentPage() {
      return currentPage;
    },
    ui: { postMessage() {}, onmessage: null },
    clientStorage: {
      async getAsync() { return null; },
      async setAsync() {},
    },
    viewport: {
      scrollAndZoomIntoView(targets: MockNode[]) {
        calls.viewportNodeIds.push(targets.map((node) => node.id));
      },
    },
    mixed: Symbol("mixed"),
    showUI() {},
    on() {},
    notify() {},
    closePlugin() {},
    async getNodeByIdAsync(id: string) { return nodes.get(id) || null; },
    async setCurrentPageAsync(page: MockNode) {
      currentPage = page;
      calls.setCurrentPageIds.push(page.id);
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
    resolve(process.cwd(), "src/cursor_mcp_plugin/code.js"),
    "utf8"
  );
  vm.runInContext(code, context, { filename: "code.js" });

  return {
    figma,
    calls,
    async call<T>(command: string, params: Record<string, unknown> = {}) {
      context.__command = command;
      context.__params = params;
      return await vm.runInContext("handleCommand(__command, __params)", context) as T;
    },
    evaluate<T>(expression: string) {
      return vm.runInContext(expression, context) as T;
    },
  };
}
```

- [ ] **Step 3: 하네스가 현재 플러그인 명령을 실행하는 기준 테스트를 작성한다**

`tests/plugin-harness.test.ts`:

```typescript
import { describe, expect, test } from "bun:test";
import { createPluginHarness } from "./helpers/figma-plugin-harness";

describe("Figma plugin VM harness", () => {
  test("executes get_selection against the real plugin dispatcher", async () => {
    const selected = { id: "10:1", name: "Selected", type: "FRAME", visible: true };
    const page = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [selected],
      selection: [selected],
    };
    const harness = createPluginHarness({ pages: [page], currentPageId: page.id });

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
```

- [ ] **Step 4: 하네스 테스트를 실행해 통과를 확인한다**

Run: `bun test tests/plugin-harness.test.ts`

Expected: `1 pass`, `0 fail`.

- [ ] **Step 5: 전체 빌드를 실행해 테스트 하네스 추가가 제품 빌드에 영향을 주지 않는지 확인한다**

Run: `bun run build`

Expected: exit code `0`; `dist/server.js`와 선언 파일 생성.

- [ ] **Step 6: 테스트 하네스를 커밋한다**

```bash
git add package.json tests/helpers/figma-plugin-harness.ts tests/plugin-harness.test.ts
git commit -m "test: add Figma plugin command harness"
```

---

### Task 2: 페이지 컨텍스트 인덱스와 `get_document_info` 확장

**Files:**
- Modify: `src/cursor_mcp_plugin/code.js:4-10, 130-300`
- Create: `tests/page-context.test.ts`

**Interfaces:**
- Consumes: Task 1의 `createPluginHarness()`.
- Produces: `documentContext`, `normalizePageName()`, `refreshDocumentContext()`, `ensureDocumentContext()`, `resolvePage()`, `ensurePageLoaded()`, `getPageForNode()`, 확장된 `getDocumentInfo(params)`.

- [ ] **Step 1: 전체 페이지 메타데이터만 반환하고 비현재 페이지를 로드하지 않는 실패 테스트를 작성한다**

`tests/page-context.test.ts` 첫 테스트:

```typescript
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
});
```

- [ ] **Step 2: 테스트를 실행해 현재 구현이 실패하는지 확인한다**

Run: `bun test tests/page-context.test.ts`

Expected: FAIL because `pages` contains only the current page and `contextRevision` is absent.

- [ ] **Step 3: 플러그인 상태 옆에 세션 페이지 컨텍스트를 추가한다**

`src/cursor_mcp_plugin/code.js`의 `state` 다음에 추가한다.

```javascript
const documentContext = {
  revision: 0,
  initializedAt: null,
  currentPageIdAtRefresh: null,
  pagesById: new Map(),
  pageIdsByNormalizedName: new Map(),
  loadedPageIds: new Set(),
};

function normalizePageName(name) {
  return String(name || "").trim().toLowerCase();
}

function pageMetadata(page, index) {
  return { id: page.id, name: page.name, index: index };
}

function refreshDocumentContext() {
  const pagesById = new Map();
  const pageIdsByNormalizedName = new Map();
  const existingPageIds = new Set();

  figma.root.children.forEach((page, index) => {
    const metadata = pageMetadata(page, index);
    pagesById.set(page.id, metadata);
    existingPageIds.add(page.id);
    const normalizedName = normalizePageName(page.name);
    const ids = pageIdsByNormalizedName.get(normalizedName) || [];
    ids.push(page.id);
    pageIdsByNormalizedName.set(normalizedName, ids);
  });

  documentContext.pagesById = pagesById;
  documentContext.pageIdsByNormalizedName = pageIdsByNormalizedName;
  documentContext.loadedPageIds = new Set(
    Array.from(documentContext.loadedPageIds).filter((id) => existingPageIds.has(id))
  );
  documentContext.loadedPageIds.add(figma.currentPage.id);
  documentContext.currentPageIdAtRefresh = figma.currentPage.id;
  documentContext.initializedAt = Date.now();
  documentContext.revision += 1;
  return documentContext;
}

function ensureDocumentContext(refresh = false) {
  if (refresh || documentContext.revision === 0) {
    return refreshDocumentContext();
  }
  return documentContext;
}

function findPageNodeById(pageId) {
  return figma.root.children.find((page) => page.id === pageId) || null;
}

async function resolvePage(pageId) {
  if (!pageId) throw new Error("PAGE_NOT_FOUND: A pageId is required.");
  ensureDocumentContext(false);

  let page = documentContext.pagesById.has(pageId)
    ? findPageNodeById(pageId)
    : null;
  if (!page) {
    refreshDocumentContext();
    page = documentContext.pagesById.has(pageId)
      ? findPageNodeById(pageId)
      : null;
  }
  if (!page) {
    throw new Error(`PAGE_NOT_FOUND: Page ${pageId} does not exist in the current document.`);
  }
  return page;
}

async function ensurePageLoaded(pageId) {
  const page = await resolvePage(pageId);
  if (!documentContext.loadedPageIds.has(pageId)) {
    try {
      await page.loadAsync();
      documentContext.loadedPageIds.add(pageId);
    } catch (error) {
      throw new Error(`PAGE_LOAD_FAILED: Could not load page ${pageId}: ${error.message}`);
    }
  }
  return page;
}

function getPageForNode(node) {
  let current = node;
  while (current) {
    if (current.type === "PAGE") return current;
    current = current.parent || null;
  }
  return null;
}
```

- [ ] **Step 4: 디스패처가 `get_document_info` 파라미터를 전달하도록 변경한다**

```javascript
case "get_document_info":
  return await getDocumentInfo(params);
```

- [ ] **Step 5: `getDocumentInfo(params)`를 페이지 인덱스 기반으로 교체한다**

```javascript
async function getDocumentInfo(params) {
  const context = ensureDocumentContext(Boolean(params && params.refresh));
  const page = figma.currentPage;
  const currentMetadata = context.pagesById.get(page.id);
  return {
    name: page.name,
    id: page.id,
    type: page.type,
    children: page.children.map((node) => ({
      id: node.id,
      name: node.name,
      type: node.type,
    })),
    contextRevision: context.revision,
    currentPage: {
      id: page.id,
      name: page.name,
      index: currentMetadata ? currentMetadata.index : -1,
      childCount: page.children.length,
    },
    pages: figma.root.children.map((candidate, index) => ({
      id: candidate.id,
      name: candidate.name,
      index,
      isCurrent: candidate.id === page.id,
    })),
  };
}
```

- [ ] **Step 6: 인덱스 재사용과 명시적 갱신 테스트를 추가한다**

```typescript
test("reuses the index until refresh is requested", async () => {
  const cover = { id: "1:1", name: "Cover", type: "PAGE", children: [], selection: [] };
  const harness = createPluginHarness({ pages: [cover], currentPageId: cover.id });

  const first = await harness.call<any>("get_document_info");
  const second = await harness.call<any>("get_document_info");
  const refreshed = await harness.call<any>("get_document_info", { refresh: true });

  expect(first.contextRevision).toBe(1);
  expect(second.contextRevision).toBe(1);
  expect(refreshed.contextRevision).toBe(2);
});

test("removes deleted page ids from loaded state during refresh", async () => {
  const cover = { id: "1:1", name: "Cover", type: "PAGE", children: [], selection: [] };
  const buttons = { id: "2:1", name: "Buttons", type: "PAGE", children: [], selection: [] };
  const harness = createPluginHarness({ pages: [cover, buttons], currentPageId: cover.id });

  await harness.call("get_document_info");
  await harness.evaluate<Promise<unknown>>('ensurePageLoaded("2:1")');
  harness.figma.root.children.splice(1, 1);
  await harness.call("get_document_info", { refresh: true });

  const loaded = harness.evaluate<string[]>("Array.from(documentContext.loadedPageIds)");
  expect(loaded).toEqual(["1:1"]);
});
```

- [ ] **Step 7: 정규화된 중복 페이지 이름이 모든 ID를 보존하는 테스트를 추가한다**

```typescript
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
```

- [ ] **Step 8: 페이지 컨텍스트 테스트를 실행한다**

Run: `bun test tests/page-context.test.ts`

Expected: all tests PASS, duplicate normalized names retain both IDs, and non-current page load count remains zero during initial document info.

- [ ] **Step 9: 페이지 컨텍스트 코어를 커밋한다**

```bash
git add src/cursor_mcp_plugin/code.js tests/page-context.test.ts
git commit -m "feat: index Figma page metadata"
```

---

### Task 3: `get_page_info`와 `switch_page` 플러그인 명령 추가

**Files:**
- Modify: `src/cursor_mcp_plugin/code.js:130-320`
- Modify: `tests/page-context.test.ts`

**Interfaces:**
- Consumes: Task 2의 `ensurePageLoaded(pageId)`와 `documentContext`.
- Produces: `getPageInfo(params)`, `switchPage(params)`, 디스패처 명령 `get_page_info`, `switch_page`.

- [ ] **Step 1: 특정 페이지만 한 번 로드하는 실패 테스트를 작성한다**

```typescript
test("loads only the requested page and reuses its loaded state", async () => {
  const cover = { id: "1:1", name: "Cover", type: "PAGE", children: [], selection: [] };
  const buttons = {
    id: "2:1",
    name: "Buttons",
    type: "PAGE",
    children: [{ id: "2:2", name: "Filled", type: "COMPONENT" }],
    selection: [],
  };
  const harness = createPluginHarness({ pages: [cover, buttons], currentPageId: cover.id });

  const first = await harness.call<any>("get_page_info", { pageId: buttons.id });
  const second = await harness.call<any>("get_page_info", { pageId: buttons.id });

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
```

- [ ] **Step 2: 실제 화면 전환 실패 테스트를 작성한다**

```typescript
test("switch_page changes the current Figma page explicitly", async () => {
  const cover = { id: "1:1", name: "Cover", type: "PAGE", children: [], selection: [] };
  const buttons = { id: "2:1", name: "Buttons", type: "PAGE", children: [], selection: [] };
  const harness = createPluginHarness({ pages: [cover, buttons], currentPageId: cover.id });

  const result = await harness.call<any>("switch_page", { pageId: buttons.id });

  expect(result).toEqual({
    success: true,
    pageId: "2:1",
    pageName: "Buttons",
    pageChanged: true,
  });
  expect(harness.calls.setCurrentPageIds).toEqual(["2:1"]);
  expect(harness.figma.currentPage.id).toBe("2:1");
});
```

- [ ] **Step 3: 테스트를 실행해 새 명령이 없어서 실패하는지 확인한다**

Run: `bun test tests/page-context.test.ts`

Expected: FAIL with `Unknown command: get_page_info` or `Unknown command: switch_page`.

- [ ] **Step 4: 디스패처에 새 명령을 추가한다**

```javascript
case "get_page_info":
  return await getPageInfo(params);
case "switch_page":
  return await switchPage(params);
```

- [ ] **Step 5: 페이지 정보와 전환 구현을 추가한다**

```javascript
async function getPageInfo(params) {
  const pageId = params && params.pageId;
  const page = await ensurePageLoaded(pageId);
  const metadata = documentContext.pagesById.get(page.id);
  return {
    id: page.id,
    name: page.name,
    index: metadata ? metadata.index : -1,
    childCount: page.children.length,
    children: page.children.map((node) => ({
      id: node.id,
      name: node.name,
      type: node.type,
    })),
    contextRevision: documentContext.revision,
  };
}

async function switchPage(params) {
  const pageId = params && params.pageId;
  const page = await ensurePageLoaded(pageId);
  const pageChanged = figma.currentPage.id !== page.id;
  if (pageChanged) await figma.setCurrentPageAsync(page);
  documentContext.currentPageIdAtRefresh = figma.currentPage.id;
  documentContext.loadedPageIds.add(figma.currentPage.id);
  return {
    success: true,
    pageId: page.id,
    pageName: page.name,
    pageChanged,
  };
}
```

- [ ] **Step 6: 존재하지 않는 페이지가 한 번 갱신 후 안정적인 오류를 내는 테스트를 추가한다**

```typescript
test("refreshes once then reports PAGE_NOT_FOUND", async () => {
  const cover = { id: "1:1", name: "Cover", type: "PAGE", children: [], selection: [] };
  const harness = createPluginHarness({ pages: [cover], currentPageId: cover.id });

  await expect(
    harness.call("get_page_info", { pageId: "missing" })
  ).rejects.toThrow("PAGE_NOT_FOUND: Page missing does not exist in the current document.");

  const revision = harness.evaluate<number>("documentContext.revision");
  expect(revision).toBe(2);
});
```

- [ ] **Step 7: 페이지 도구 테스트를 실행한다**

Run: `bun test tests/page-context.test.ts`

Expected: all tests PASS.

- [ ] **Step 8: 페이지 도구를 커밋한다**

```bash
git add src/cursor_mcp_plugin/code.js tests/page-context.test.ts
git commit -m "feat: add page info and page switching commands"
```

---

### Task 4: 페이지 범위 검색 구현

**Files:**
- Modify: `src/cursor_mcp_plugin/code.js:1375-1445, 1980-2260, 2700-2810`
- Create: `tests/page-scoped-search.test.ts`

**Interfaces:**
- Consumes: `ensurePageLoaded(pageId)`.
- Produces: `validateExclusivePageScope(params)`, `resolvePageScope(params, fallbackMode)`, 페이지 범위 `getLocalComponents`, `scanTextNodes`, `scanNodesByTypes`.

- [ ] **Step 1: 컴포넌트 검색이 지정된 페이지만 로드하는 실패 테스트를 작성한다**

```typescript
import { describe, expect, test } from "bun:test";
import { createPluginHarness } from "./helpers/figma-plugin-harness";

describe("page scoped search", () => {
  test("get_local_components searches only pageId when provided", async () => {
    const cover = {
      id: "1:1",
      name: "Cover",
      type: "PAGE",
      children: [{ id: "1:2", name: "Cover component", type: "COMPONENT", key: "cover" }],
      selection: [],
    };
    const buttons = {
      id: "2:1",
      name: "Buttons",
      type: "PAGE",
      children: [{ id: "2:2", name: "Filled button", type: "COMPONENT", key: "filled" }],
      selection: [],
    };
    const harness = createPluginHarness({ pages: [cover, buttons], currentPageId: cover.id });

    const result = await harness.call<any>("get_local_components", { pageId: buttons.id });

    expect(result.count).toBe(1);
    expect(result.components).toEqual([
      { id: "2:2", name: "Filled button", key: "filled", pageId: "2:1", pageName: "Buttons" },
    ]);
    expect(harness.calls.loadedPageIds).toEqual(["2:1"]);
  });
});
```

- [ ] **Step 2: `pageId`와 `pageIds` 충돌 실패 테스트를 작성한다**

```typescript
test("rejects simultaneous pageId and pageIds", async () => {
  const cover = { id: "1:1", name: "Cover", type: "PAGE", children: [], selection: [] };
  const harness = createPluginHarness({ pages: [cover], currentPageId: cover.id });

  await expect(
    harness.call("get_local_components", { pageId: "1:1", pageIds: ["1:1"] })
  ).rejects.toThrow("pageId and pageIds cannot be used together");
});
```

- [ ] **Step 3: 텍스트와 타입 검색이 페이지 루트를 받을 수 있는 실패 테스트를 작성한다**

```typescript
test("scan_nodes_by_types accepts a page root without nodeId", async () => {
  const cover = { id: "1:1", name: "Cover", type: "PAGE", children: [], selection: [] };
  const buttons = {
    id: "2:1",
    name: "Buttons",
    type: "PAGE",
    children: [{ id: "2:2", name: "Filled", type: "COMPONENT", visible: true, x: 0, y: 0, width: 100, height: 40 }],
    selection: [],
  };
  const harness = createPluginHarness({ pages: [cover, buttons], currentPageId: cover.id });

  const result = await harness.call<any>("scan_nodes_by_types", {
    pageId: buttons.id,
    types: ["COMPONENT"],
  });

  expect(result.count).toBe(1);
  expect(result.matchingNodes[0].id).toBe("2:2");
  expect(harness.figma.currentPage.id).toBe("1:1");
});
```

- [ ] **Step 4: 테스트를 실행해 기존 전체 검색·필수 nodeId 동작 때문에 실패하는지 확인한다**

Run: `bun test tests/page-scoped-search.test.ts`

Expected: FAIL because `get_local_components` scans every page and `scan_nodes_by_types` requires `nodeId`.

- [ ] **Step 5: 페이지 범위 공통 헬퍼를 추가한다**

```javascript
function validateExclusivePageScope(params) {
  const hasPageId = Boolean(params && params.pageId);
  const hasPageIds = Boolean(params && Array.isArray(params.pageIds));
  if (hasPageId && hasPageIds) {
    throw new Error("pageId and pageIds cannot be used together");
  }
}

async function resolvePageScope(params, fallbackMode) {
  validateExclusivePageScope(params || {});
  if (params && params.pageId) {
    return [await ensurePageLoaded(params.pageId)];
  }
  if (params && Array.isArray(params.pageIds)) {
    const uniqueIds = Array.from(new Set(params.pageIds));
    const pages = [];
    for (const pageId of uniqueIds) pages.push(await ensurePageLoaded(pageId));
    return pages;
  }
  if (fallbackMode === "all") {
    const pages = [];
    for (const page of figma.root.children) pages.push(await ensurePageLoaded(page.id));
    return pages;
  }
  return [figma.currentPage];
}

async function resolveScanRoots(params) {
  validateExclusivePageScope(params || {});
  const hasPageScope = Boolean(params && (params.pageId || Array.isArray(params.pageIds)));
  if (params && params.nodeId && hasPageScope) {
    throw new Error("nodeId cannot be combined with pageId or pageIds");
  }
  if (params && params.nodeId) {
    const node = await figma.getNodeByIdAsync(params.nodeId);
    if (!node) throw new Error(`Node with ID ${params.nodeId} not found`);
    return [node];
  }
  if (hasPageScope) return await resolvePageScope(params, "current");
  throw new Error("Provide nodeId, pageId, or pageIds");
}
```

- [ ] **Step 6: `getLocalComponents(params)`를 선택적 페이지 범위로 변경한다**

핵심 루프는 다음 형식을 사용한다.

```javascript
async function getLocalComponents(params) {
  const commandId = (params && params.commandId) || generateCommandId();
  const pages = await resolvePageScope(params || {}, "all");
  const totalPages = pages.length;
  const allComponents = [];

  for (var i = 0; i < totalPages; i++) {
    var page = pages[i];
    var pageComponents = page.findAllWithCriteria({ types: ["COMPONENT"] });
    for (var j = 0; j < pageComponents.length; j++) {
      var component = pageComponents[j];
      allComponents.push({
        id: component.id,
        name: component.name,
        key: "key" in component ? component.key : null,
        pageId: page.id,
        pageName: page.name,
      });
    }
    await sendProgressUpdate(
      commandId,
      "get_local_components",
      "in_progress",
      Math.round(((i + 1) / totalPages) * 100),
      totalPages,
      i + 1,
      "Scanned " + page.name + ": " + pageComponents.length + " components",
      null
    );
  }

  return { count: allComponents.length, components: allComponents };
}
```

시작·완료 progress update는 기존 형식을 유지하고 `totalPages`와 범위에 맞는 메시지만 갱신한다.

- [ ] **Step 7: `scanTextNodes(params)`가 `resolveScanRoots()`의 여러 루트를 순차 수집하도록 변경한다**

기존 `nodeId` 단일 조회를 다음 형식으로 교체한다.

```javascript
const roots = await resolveScanRoots(params || {});
const rootLabel = roots.map((root) => root.name || root.id).join(", ");
const nodesToProcess = [];
for (const root of roots) {
  await collectNodesToProcess(root, [], 0, nodesToProcess);
}
```

비청크 경로도 각 root에 대해 `findTextNodes(root, [], 0, textNodes)`를 호출한다. 응답에 `rootIds: roots.map((root) => root.id)`를 포함한다.

- [ ] **Step 8: `scanNodesByTypes(params)`가 여러 루트를 검색하도록 변경한다**

```javascript
const roots = await resolveScanRoots(params || {});
const matchingNodes = [];
for (const root of roots) {
  await findNodesByTypes(root, types, matchingNodes);
}
```

응답에 `rootIds`를 포함하고 기존 `matchingNodes`, `count`, `searchedTypes` 필드는 유지한다.

- [ ] **Step 9: 페이지 범위 검색 테스트를 실행한다**

Run: `bun test tests/page-scoped-search.test.ts`

Expected: all tests PASS.

- [ ] **Step 10: 기존 무인자 전체 컴포넌트 검색 회귀 테스트를 추가하고 실행한다**

```typescript
test("keeps all-page component scan when no scope is provided", async () => {
  const pageA = { id: "1:1", name: "A", type: "PAGE", children: [{ id: "1:2", name: "A1", type: "COMPONENT" }], selection: [] };
  const pageB = { id: "2:1", name: "B", type: "PAGE", children: [{ id: "2:2", name: "B1", type: "COMPONENT" }], selection: [] };
  const harness = createPluginHarness({ pages: [pageA, pageB], currentPageId: pageA.id });

  const result = await harness.call<any>("get_local_components");

  expect(result.count).toBe(2);
});
```

Run: `bun test tests/page-scoped-search.test.ts`

Expected: all tests PASS.

- [ ] **Step 11: 페이지 범위 검색을 커밋한다**

```bash
git add src/cursor_mcp_plugin/code.js tests/page-scoped-search.test.ts
git commit -m "feat: add page-scoped Figma searches"
```

---

### Task 5: 대상 페이지 생성과 부모 페이지 검증

**Files:**
- Modify: `src/cursor_mcp_plugin/code.js:681-930, 1162-1215, 1457-1510`
- Create: `tests/page-targeted-creation.test.ts`
- Modify: `tests/helpers/figma-plugin-harness.ts`

**Interfaces:**
- Consumes: `ensurePageLoaded(pageId)`, `getPageForNode(node)`.
- Produces: `resolveCreationParent(params)`, `pageId` 지원 생성 명령 5개.

- [ ] **Step 1: 하네스에 생성 API를 추가한다**

`createPluginHarness()` 안에 순번 기반 노드 팩토리를 추가한다.

```typescript
let generatedId = 0;
function createGeneratedNode(type: string): MockNode {
  generatedId += 1;
  const node: MockNode = {
    id: `generated:${generatedId}`,
    name: type,
    type,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    resize(width: number, height: number) {
      node.width = width;
      node.height = height;
    },
    resizeWithoutConstraints(width: number, height: number) {
      node.width = width;
      node.height = height;
    },
  };
  nodes.set(node.id, node);
  return node;
}

figma.createRectangle = () => createGeneratedNode("RECTANGLE");
figma.createFrame = () => createGeneratedNode("FRAME");
figma.createSection = () => createGeneratedNode("SECTION");
figma.createText = () => {
  const node = createGeneratedNode("TEXT");
  node.fontName = { family: "Inter", style: "Regular" };
  node.characters = "";
  node.fills = [];
  return node;
};
```

테스트용 컴포넌트 노드에는 `createInstance()`를 직접 제공한다.

- [ ] **Step 2: 다른 페이지 최상위 생성 실패 테스트를 작성한다**

```typescript
import { describe, expect, test } from "bun:test";
import { createPluginHarness } from "./helpers/figma-plugin-harness";

describe("page targeted creation", () => {
  test("creates a frame on pageId without switching the current page", async () => {
    const cover = { id: "1:1", name: "Cover", type: "PAGE", children: [], selection: [] };
    const workspace = { id: "2:1", name: "Workspace", type: "PAGE", children: [], selection: [] };
    const harness = createPluginHarness({ pages: [cover, workspace], currentPageId: cover.id });

    const result = await harness.call<any>("create_frame", {
      pageId: workspace.id,
      x: 20,
      y: 30,
      width: 100,
      height: 80,
      name: "Generated",
    });

    expect(result.parentId).toBe("2:1");
    expect(workspace.children).toHaveLength(1);
    expect(harness.figma.currentPage.id).toBe("1:1");
    expect(harness.calls.setCurrentPageIds).toEqual([]);
  });
});
```

- [ ] **Step 3: `parentId`와 `pageId` 불일치 실패 테스트를 작성한다**

```typescript
test("rejects a parent from a different explicit page", async () => {
  const parent = {
    id: "1:2",
    name: "Parent",
    type: "FRAME",
    children: [],
    appendChild(node: any) {
      this.children.push(node);
      node.parent = this;
    },
  };
  const cover = { id: "1:1", name: "Cover", type: "PAGE", children: [parent], selection: [] };
  const workspace = { id: "2:1", name: "Workspace", type: "PAGE", children: [], selection: [] };
  const harness = createPluginHarness({ pages: [cover, workspace], currentPageId: cover.id });

  await expect(
    harness.call("create_rectangle", {
      parentId: parent.id,
      pageId: workspace.id,
      x: 0,
      y: 0,
      width: 10,
      height: 10,
    })
  ).rejects.toThrow("PARENT_PAGE_MISMATCH");
});
```

- [ ] **Step 4: 테스트를 실행해 생성 도구가 `pageId`를 무시하는지 확인한다**

Run: `bun test tests/page-targeted-creation.test.ts`

Expected: FAIL because created nodes are appended to `figma.currentPage`.

- [ ] **Step 5: 공통 생성 대상 헬퍼를 추가한다**

```javascript
async function resolveCreationParent(params) {
  const parentId = params && params.parentId;
  const pageId = params && params.pageId;
  const explicitPage = pageId ? await ensurePageLoaded(pageId) : null;

  if (parentId) {
    const parent = await figma.getNodeByIdAsync(parentId);
    if (!parent) throw new Error(`Parent node not found with ID: ${parentId}`);
    if (!("appendChild" in parent)) {
      throw new Error(`Parent node does not support children: ${parentId}`);
    }
    if (explicitPage) {
      const parentPage = getPageForNode(parent);
      if (!parentPage || parentPage.id !== explicitPage.id) {
        throw new Error(
          `PARENT_PAGE_MISMATCH: Parent ${parentId} is not on page ${pageId}.`
        );
      }
    }
    return parent;
  }

  return explicitPage || figma.currentPage;
}
```

- [ ] **Step 6: `createRectangle`, `createFrame`, `createText`에 `pageId`와 공통 대상 헬퍼를 적용한다**

각 파라미터 구조 분해에 `pageId`를 추가하고, 기존 parent 분기 전체를 다음 두 줄로 교체한다.

```javascript
const targetParent = await resolveCreationParent({ parentId, pageId });
targetParent.appendChild(createdNode);
```

여기서 `createdNode`는 각 함수의 `rect`, `frame`, `textNode`다.

- [ ] **Step 7: `createSection`에 `pageId`를 적용한다**

```javascript
const { x = 0, y = 0, width = 100, height = 100, name = "Section", pageId } = params || {};
const section = figma.createSection();
section.name = name;
section.x = x;
section.y = y;
section.resizeWithoutConstraints(width, height);
const targetPage = pageId ? await ensurePageLoaded(pageId) : figma.currentPage;
targetPage.appendChild(section);
```

- [ ] **Step 8: `createComponentInstance`에 `pageId`와 공통 대상 헬퍼를 적용한다**

```javascript
async function createComponentInstance(params) {
  const {
    componentKey,
    componentId,
    x = 0,
    y = 0,
    parentId,
    pageId,
  } = params || {};

  if (!componentKey && !componentId) {
    throw new Error(
      "Missing componentKey or componentId parameter. Use componentId for local components, or componentKey for published library components."
    );
  }

  let component;
  if (componentId) {
    const node = await figma.getNodeByIdAsync(componentId);
    if (!node) {
      throw new Error(`Component node not found with id: ${componentId}`);
    }
    if (node.type !== "COMPONENT") {
      throw new Error(
        `Node ${componentId} is not a COMPONENT (got type: ${node.type}).`
      );
    }
    component = node;
  } else {
    component = await figma.importComponentByKeyAsync(componentKey);
  }

  const instance = component.createInstance();
  instance.x = x;
  instance.y = y;
  const targetParent = await resolveCreationParent({ parentId, pageId });
  targetParent.appendChild(instance);
  const mainComponent = await instance.getMainComponentAsync();

  return {
    id: instance.id,
    name: instance.name,
    x: instance.x,
    y: instance.y,
    width: instance.width,
    height: instance.height,
    mainComponentId: mainComponent ? mainComponent.id : undefined,
    parentId: instance.parent ? instance.parent.id : undefined,
  };
}
```

유효하지 않은 `parentId`를 현재 페이지로 조용히 대체하던 기존 예외 동작은 제거하고 다른 생성 도구와 동일하게 명확한 오류를 반환한다.

- [ ] **Step 9: 다섯 생성 도구의 `pageId` 회귀 테스트를 추가한다**

테이블 기반 테스트로 `create_rectangle`, `create_frame`, `create_text`, `create_section`, `create_component_instance`가 모두 대상 페이지에 append되고 현재 페이지를 유지하는지 검증한다. 컴포넌트 픽스처는 다음 형태로 만든다.

```typescript
const component = {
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
      async getMainComponentAsync() { return component; },
    };
  },
};
```

- [ ] **Step 10: 생성 테스트를 실행한다**

Run: `bun test tests/page-targeted-creation.test.ts`

Expected: all tests PASS.

- [ ] **Step 11: 대상 페이지 생성을 커밋한다**

```bash
git add src/cursor_mcp_plugin/code.js tests/helpers/figma-plugin-harness.ts tests/page-targeted-creation.test.ts
git commit -m "feat: create nodes on explicit Figma pages"
```

---

### Task 6: 다른 페이지 포커스와 단일 페이지 선택

**Files:**
- Modify: `src/cursor_mcp_plugin/code.js:4276-4345`
- Create: `tests/page-focus-selection.test.ts`

**Interfaces:**
- Consumes: `ensurePageLoaded(pageId)`, `getPageForNode(node)`.
- Produces: `setFocus(params)`의 `pageChanged`, `pageId`; `setSelections(params)`의 교차 페이지 검증과 페이지 전환.

- [ ] **Step 1: 다른 페이지 노드 포커스 실패 테스트를 작성한다**

```typescript
import { describe, expect, test } from "bun:test";
import { createPluginHarness } from "./helpers/figma-plugin-harness";

describe("page-aware focus and selection", () => {
  test("switches to the node page before focusing", async () => {
    const cover = { id: "1:1", name: "Cover", type: "PAGE", children: [], selection: [] };
    const target = { id: "2:2", name: "Target", type: "FRAME", visible: true };
    const workspace = { id: "2:1", name: "Workspace", type: "PAGE", children: [target], selection: [] };
    const harness = createPluginHarness({ pages: [cover, workspace], currentPageId: cover.id });

    const result = await harness.call<any>("set_focus", { nodeId: target.id });

    expect(result.pageChanged).toBe(true);
    expect(result.pageId).toBe("2:1");
    expect(harness.calls.setCurrentPageIds).toEqual(["2:1"]);
    expect(workspace.selection).toEqual([target]);
    expect(harness.calls.viewportNodeIds).toEqual([["2:2"]]);
  });
});
```

- [ ] **Step 2: 교차 페이지 선택 거부 실패 테스트를 작성한다**

```typescript
test("rejects selections spanning multiple pages", async () => {
  const first = { id: "1:2", name: "First", type: "FRAME", visible: true };
  const second = { id: "2:2", name: "Second", type: "FRAME", visible: true };
  const pageA = { id: "1:1", name: "A", type: "PAGE", children: [first], selection: [] };
  const pageB = { id: "2:1", name: "B", type: "PAGE", children: [second], selection: [] };
  const harness = createPluginHarness({ pages: [pageA, pageB], currentPageId: pageA.id });

  await expect(
    harness.call("set_selections", { nodeIds: [first.id, second.id] })
  ).rejects.toThrow("CROSS_PAGE_SELECTION_NOT_SUPPORTED");

  expect(harness.calls.setCurrentPageIds).toEqual([]);
});
```

- [ ] **Step 3: 같은 다른 페이지의 여러 노드를 선택하는 실패 테스트를 작성한다**

```typescript
test("switches once and selects nodes from one target page", async () => {
  const first = { id: "2:2", name: "First", type: "FRAME", visible: true };
  const second = { id: "2:3", name: "Second", type: "FRAME", visible: true };
  const cover = { id: "1:1", name: "Cover", type: "PAGE", children: [], selection: [] };
  const workspace = { id: "2:1", name: "Workspace", type: "PAGE", children: [first, second], selection: [] };
  const harness = createPluginHarness({ pages: [cover, workspace], currentPageId: cover.id });

  const result = await harness.call<any>("set_selections", {
    nodeIds: [first.id, second.id],
  });

  expect(result.pageChanged).toBe(true);
  expect(result.pageId).toBe("2:1");
  expect(result.count).toBe(2);
  expect(harness.calls.setCurrentPageIds).toEqual(["2:1"]);
  expect(workspace.selection).toEqual([first, second]);
});
```

- [ ] **Step 4: 테스트를 실행해 기존 `currentPage.selection` 사용이 실패하는지 확인한다**

Run: `bun test tests/page-focus-selection.test.ts`

Expected: FAIL because current implementation never resolves or switches the node page.

- [ ] **Step 5: `setFocus(params)`를 페이지 인식 방식으로 교체한다**

```javascript
async function setFocus(params) {
  if (!params || !params.nodeId) throw new Error("Missing nodeId parameter");
  const node = await figma.getNodeByIdAsync(params.nodeId);
  if (!node) throw new Error(`Node with ID ${params.nodeId} not found`);
  const page = getPageForNode(node);
  if (!page) throw new Error(`PAGE_NOT_FOUND: Node ${params.nodeId} is not inside a page.`);

  await ensurePageLoaded(page.id);
  const pageChanged = figma.currentPage.id !== page.id;
  if (pageChanged) await figma.setCurrentPageAsync(page);
  figma.currentPage.selection = [node];
  figma.viewport.scrollAndZoomIntoView([node]);

  return {
    success: true,
    name: node.name,
    id: node.id,
    pageId: page.id,
    pageName: page.name,
    pageChanged,
    message: `Focused on node "${node.name}"`,
  };
}
```

- [ ] **Step 6: `setSelections(params)`를 단일 페이지 검증 방식으로 교체한다**

```javascript
async function setSelections(params) {
  if (!params || !Array.isArray(params.nodeIds)) {
    throw new Error("Missing or invalid nodeIds parameter");
  }
  if (params.nodeIds.length === 0) throw new Error("nodeIds array cannot be empty");

  const nodes = [];
  const notFoundIds = [];
  for (const nodeId of params.nodeIds) {
    const node = await figma.getNodeByIdAsync(nodeId);
    if (node) nodes.push(node);
    else notFoundIds.push(nodeId);
  }
  if (nodes.length === 0) {
    throw new Error(`No valid nodes found for the provided IDs: ${params.nodeIds.join(", ")}`);
  }

  const pageById = new Map();
  for (const node of nodes) {
    const page = getPageForNode(node);
    if (!page) throw new Error(`PAGE_NOT_FOUND: Node ${node.id} is not inside a page.`);
    pageById.set(page.id, page);
  }
  if (pageById.size !== 1) {
    throw new Error(
      "CROSS_PAGE_SELECTION_NOT_SUPPORTED: All selected nodes must belong to one page."
    );
  }

  const page = Array.from(pageById.values())[0];
  await ensurePageLoaded(page.id);
  const pageChanged = figma.currentPage.id !== page.id;
  if (pageChanged) await figma.setCurrentPageAsync(page);
  figma.currentPage.selection = nodes;
  figma.viewport.scrollAndZoomIntoView(nodes);

  return {
    success: true,
    count: nodes.length,
    selectedNodes: nodes.map((node) => ({ name: node.name, id: node.id })),
    notFoundIds,
    pageId: page.id,
    pageName: page.name,
    pageChanged,
    message: `Selected ${nodes.length} nodes${notFoundIds.length > 0 ? ` (${notFoundIds.length} not found)` : ""}`,
  };
}
```

- [ ] **Step 7: 포커스·선택 테스트를 실행한다**

Run: `bun test tests/page-focus-selection.test.ts`

Expected: all tests PASS.

- [ ] **Step 8: 포커스·선택 변경을 커밋한다**

```bash
git add src/cursor_mcp_plugin/code.js tests/page-focus-selection.test.ts
git commit -m "feat: make focus and selection page aware"
```

---

### Task 7: MCP 페이지 계약과 서버 도구 확장

**Files:**
- Create: `src/talk_to_figma_mcp/page-contract.ts`
- Create: `tests/server-page-contract.test.ts`
- Modify: `src/talk_to_figma_mcp/server.ts:80-130, 350-580, 960-990, 1200-1230, 1990-2120, 2460-2535, 2610-2835, 3190-3235`

**Interfaces:**
- Consumes: 플러그인 명령 `get_document_info`, `get_page_info`, `switch_page`, 범위 검색, 페이지 대상 생성, 페이지 인식 포커스·선택.
- Produces: MCP 도구 입력 raw shape, `assertExclusivePageScope()`, 확장된 `FigmaCommand`와 `CommandParams`.

- [ ] **Step 1: 서버 페이지 계약 실패 테스트를 작성한다**

`tests/server-page-contract.test.ts`:

```typescript
import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  documentInfoShape,
  pageIdShape,
  pageScopeShape,
  assertExclusivePageScope,
} from "../src/talk_to_figma_mcp/page-contract";

describe("server page contract", () => {
  test("accepts optional document refresh", () => {
    expect(z.object(documentInfoShape).parse({ refresh: true })).toEqual({ refresh: true });
    expect(z.object(documentInfoShape).parse({})).toEqual({});
  });

  test("requires a non-empty page id", () => {
    expect(z.object(pageIdShape).parse({ pageId: "2:1" })).toEqual({ pageId: "2:1" });
    expect(() => z.object(pageIdShape).parse({ pageId: "" })).toThrow();
  });

  test("accepts an optional single or multiple page scope", () => {
    expect(z.object(pageScopeShape).parse({ pageId: "2:1" })).toEqual({ pageId: "2:1" });
    expect(z.object(pageScopeShape).parse({ pageIds: ["2:1", "3:1"] })).toEqual({ pageIds: ["2:1", "3:1"] });
  });

  test("rejects simultaneous pageId and pageIds", () => {
    expect(() => assertExclusivePageScope({ pageId: "1:1", pageIds: ["2:1"] }))
      .toThrow("pageId and pageIds cannot be used together");
  });
});
```

- [ ] **Step 2: 테스트를 실행해 모듈 부재 실패를 확인한다**

Run: `bun test tests/server-page-contract.test.ts`

Expected: FAIL because `page-contract.ts` does not exist.

- [ ] **Step 3: 서버 페이지 계약 모듈을 작성한다**

`src/talk_to_figma_mcp/page-contract.ts`:

```typescript
import { z } from "zod";

export const pageIdField = z.string().min(1).describe("Figma page ID from get_document_info");
export const pageIdsField = z.array(pageIdField).min(1).optional().describe("Specific Figma page IDs to scan");

export const documentInfoShape = {
  refresh: z.boolean().optional().describe("Rebuild the page metadata index before returning it"),
};

export const pageIdShape = {
  pageId: pageIdField,
};

export const pageScopeShape = {
  pageId: pageIdField.optional().describe("Scan only this Figma page"),
  pageIds: pageIdsField,
};

export function assertExclusivePageScope(input: {
  pageId?: string;
  pageIds?: string[];
}): void {
  if (input.pageId && Array.isArray(input.pageIds)) {
    throw new Error("pageId and pageIds cannot be used together");
  }
}
```

- [ ] **Step 4: 계약 테스트를 실행한다**

Run: `bun test tests/server-page-contract.test.ts`

Expected: `4 pass`, `0 fail`.

- [ ] **Step 5: `server.ts`에 계약 모듈 import를 추가한다**

```typescript
import {
  assertExclusivePageScope,
  documentInfoShape,
  pageIdShape,
  pageScopeShape,
  pageIdField,
} from "./page-contract.js";
```

- [ ] **Step 6: `get_document_info` 입력과 전송 파라미터를 확장한다**

```typescript
server.tool(
  "get_document_info",
  "Get the current page summary and the full Figma page metadata index without loading other page contents",
  documentInfoShape,
  async ({ refresh }: any) => {
    try {
      const result = await sendCommandToFigma("get_document_info", { refresh: Boolean(refresh) });
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      return {
        content: [{
          type: "text",
          text: `Error getting document info: ${error instanceof Error ? error.message : String(error)}`,
        }],
      };
    }
  }
);
```

- [ ] **Step 7: `get_page_info`와 `switch_page` MCP 도구를 추가한다**

```typescript
server.tool(
  "get_page_info",
  "Load one Figma page internally and return its top-level nodes without changing the visible page",
  pageIdShape,
  async ({ pageId }: any) => {
    try {
      const result = await sendCommandToFigma("get_page_info", { pageId });
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      return {
        content: [{
          type: "text",
          text: `Error getting page info: ${error instanceof Error ? error.message : String(error)}`,
        }],
      };
    }
  }
);

server.tool(
  "switch_page",
  "Switch the visible Figma Desktop canvas to a specific page. This changes what the user is currently viewing.",
  pageIdShape,
  async ({ pageId }: any) => {
    try {
      const result = await sendCommandToFigma("switch_page", { pageId });
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      return {
        content: [{
          type: "text",
          text: `Error switching page: ${error instanceof Error ? error.message : String(error)}`,
        }],
      };
    }
  }
);
```

- [ ] **Step 8: 생성 도구 5개의 스키마와 전달 파라미터에 `pageId`를 추가한다**

각 raw shape에 다음 필드를 추가한다.

```typescript
pageId: pageIdField.optional().describe(
  "Optional target page ID. parentId takes precedence and must belong to this page when both are provided; does not change the visible page."
),
```

각 handler 구조 분해와 `sendCommandToFigma()` 객체에 `pageId`를 포함한다. 대상은 `create_rectangle`, `create_frame`, `create_text`, `create_section`, `create_component_instance`다.

- [ ] **Step 9: `get_local_components`에 선택적 페이지 범위를 추가한다**

```typescript
server.tool(
  "get_local_components",
  "Get local components from selected pages. With no page scope, scans all pages for backward compatibility.",
  pageScopeShape,
  async ({ pageId, pageIds }: any) => {
    try {
      assertExclusivePageScope({ pageId, pageIds });
      const result = await sendCommandToFigma("get_local_components", { pageId, pageIds });
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      return {
        content: [{
          type: "text",
          text: `Error getting local components: ${error instanceof Error ? error.message : String(error)}`,
        }],
      };
    }
  }
);
```

- [ ] **Step 10: `scan_text_nodes`와 `scan_nodes_by_types` 입력을 페이지 루트와 호환되게 변경한다**

`scan_text_nodes`의 raw shape를 다음과 같이 교체한다.

```typescript
{
  nodeId: z
    .string()
    .optional()
    .describe("Optional node root; cannot be combined with pageId or pageIds"),
  ...pageScopeShape,
}
```

handler는 입력을 구조 분해하고 기존 chunking 값을 명시적으로 전달한다.

```typescript
async ({ nodeId, pageId, pageIds }: any) => {
  try {
    assertExclusivePageScope({ pageId, pageIds });
    if (nodeId && (pageId || pageIds)) {
      throw new Error("nodeId cannot be combined with pageId or pageIds");
    }
    if (!nodeId && !pageId && !pageIds) {
      throw new Error("Provide nodeId, pageId, or pageIds");
    }
    const result = await sendCommandToFigma("scan_text_nodes", {
      nodeId,
      pageId,
      pageIds,
      useChunking: true,
      chunkSize: 10,
    });
    // 기존 결과 포맷팅 분기는 그대로 사용한다.
```

`scan_nodes_by_types`의 raw shape와 handler 입력은 다음과 같이 변경한다.

```typescript
{
  nodeId: z
    .string()
    .optional()
    .describe("Optional node root; cannot be combined with pageId or pageIds"),
  ...pageScopeShape,
  types: z
    .array(z.string())
    .min(1)
    .describe("Node types to find, such as COMPONENT or FRAME"),
}
```

```typescript
async ({ nodeId, pageId, pageIds, types }: any) => {
  try {
    assertExclusivePageScope({ pageId, pageIds });
    if (nodeId && (pageId || pageIds)) {
      throw new Error("nodeId cannot be combined with pageId or pageIds");
    }
    if (!nodeId && !pageId && !pageIds) {
      throw new Error("Provide nodeId, pageId, or pageIds");
    }
    const result = await sendCommandToFigma("scan_nodes_by_types", {
      nodeId,
      pageId,
      pageIds,
      types,
    });
    // 기존 결과 포맷팅 분기는 그대로 사용한다.
```

각 도구의 기존 성공·오류 응답 포맷팅 코드는 위 입력 검증과 전송 객체 다음에 유지한다.

- [ ] **Step 11: 포커스·선택 설명과 결과 처리를 페이지 전환 부작용에 맞게 갱신한다**

`set_focus` 설명은 다른 페이지 노드일 때 화면이 전환된다고 명시한다. `typedResult`에 `pageChanged`, `pageId`, `pageName`을 포함하고 응답 텍스트에 전환 여부를 기록한다.

`set_selections` 설명은 모든 노드가 같은 페이지여야 하며 필요 시 해당 페이지로 화면이 전환된다고 명시한다. `typedResult`에 같은 페이지 필드를 포함한다.

- [ ] **Step 12: `FigmaCommand`와 `CommandParams` 타입을 갱신한다**

`FigmaCommand` union에 다음 두 명령을 추가한다.

```typescript
| "get_page_info"
| "switch_page"
```

`CommandParams`의 관련 타입은 다음 계약을 따른다.

```typescript
get_document_info: { refresh?: boolean };
get_page_info: { pageId: string };
switch_page: { pageId: string };
get_local_components: { pageId?: string; pageIds?: string[] };
scan_text_nodes: {
  nodeId?: string;
  pageId?: string;
  pageIds?: string[];
  useChunking: boolean;
  chunkSize: number;
};
scan_nodes_by_types: {
  nodeId?: string;
  pageId?: string;
  pageIds?: string[];
  types: string[];
};
```

다섯 생성 타입에 `pageId?: string`을 추가하고 `create_component_instance` 타입은 실제 구현과 일치하도록 `componentId?: string`, `componentKey?: string`, `parentId?: string`, `pageId?: string`을 포함한다.

- [ ] **Step 13: 서버 계약 테스트와 빌드를 실행한다**

Run: `bun test tests/server-page-contract.test.ts`

Expected: all tests PASS.

Run: `bun run build`

Expected: exit code `0`; TypeScript와 tsup 오류 없음.

- [ ] **Step 14: MCP 서버 확장을 커밋한다**

```bash
git add src/talk_to_figma_mcp/page-contract.ts src/talk_to_figma_mcp/server.ts tests/server-page-contract.test.ts
git commit -m "feat: expose page-aware MCP tools"
```

---

### Task 8: 사용 흐름 문서화와 종합 자동 검증

**Files:**
- Modify: `README.md:110-260`
- Modify: `src/talk_to_figma_mcp/server.ts`의 `design_strategy` prompt
- Test: all files under `tests/`

**Interfaces:**
- Consumes: Tasks 1-7의 완료된 페이지 인덱스와 MCP 도구.
- Produces: 사용자·에이전트가 따를 페이지 ID 재사용 흐름과 최종 자동 검증 증거.

- [ ] **Step 1: README의 Document & Selection 도구 목록을 갱신한다**

다음 항목을 추가·수정한다.

```markdown
- `get_document_info` - Return the current page summary plus all page IDs, names, order, and current-page flags. Other pages are not loaded.
- `get_page_info` - Load one page internally and return its top-level nodes without changing the visible Figma page.
- `switch_page` - Explicitly change the visible Figma Desktop page.
- `set_focus` - Focus a node and switch pages only when the node belongs to another page.
- `set_selections` - Select nodes from one page; cross-page selections are rejected.
```

- [ ] **Step 2: README에 권장 페이지 인덱스 워크플로를 추가한다**

```markdown
## Working Across Figma Pages

1. Join the plugin channel.
2. Call `get_document_info` once and retain the returned page IDs for the current task.
3. Pass a stored `pageId` to `get_page_info`, page-scoped search tools, or creation tools.
4. Page-scoped reads and writes load pages internally and keep the user's visible page unchanged.
5. Use `switch_page` only when the user explicitly wants to navigate.
6. Use `get_document_info({ refresh: true })` after pages are added, removed, or renamed.

Example:

```text
get_document_info()
get_local_components({ pageId: "BUTTONS_PAGE_ID" })
create_component_instance({
  componentId: "BUTTON_COMPONENT_ID",
  pageId: "WORKSPACE_PAGE_ID",
  x: 100,
  y: 100
})
set_focus({ nodeId: "NEW_INSTANCE_ID" })
```

The first three operations do not change the visible Figma page. `set_focus` changes the page only when required to show the target node.
```

- [ ] **Step 3: `design_strategy` prompt의 첫 단계에 페이지 ID 재사용 지침을 반영한다**

기존 첫 섹션을 다음 의미로 갱신한다.

```text
1. Start with Document Structure:
   - Call get_document_info() once after joining the channel.
   - Retain page IDs and reuse them instead of rescanning all pages.
   - Use get_page_info(pageId) or page-scoped searches only for pages needed by the task.
   - Use switch_page(pageId) only when the user needs the visible canvas to change.
```

- [ ] **Step 4: 전체 자동 테스트를 실행한다**

Run: `bun test`

Expected: all tests PASS, `0 fail`.

- [ ] **Step 5: 전체 MCP 서버 빌드를 실행한다**

Run: `bun run build`

Expected: exit code `0` and current `dist/` artifacts generated successfully.

- [ ] **Step 6: 빌드된 서버 진입점의 시작 로그를 확인한다**

PowerShell에서 WebSocket 연결 실패가 프로세스를 즉시 종료시키지 않는지 제한 시간으로 확인한다.

```powershell
New-Item -ItemType Directory -Force '.remote-temp' | Out-Null
$process = Start-Process bun -ArgumentList @('run','dist/server.js') -PassThru -NoNewWindow -RedirectStandardError '.remote-temp/server-stderr.log' -RedirectStandardOutput '.remote-temp/server-stdout.log'
Start-Sleep -Seconds 2
if ($process.HasExited -and $process.ExitCode -ne 0) { throw "Server exited with code $($process.ExitCode)" }
if (-not $process.HasExited) { Stop-Process -Id $process.Id }
Get-Content '.remote-temp/server-stderr.log'
Remove-Item '.remote-temp/server-stderr.log','.remote-temp/server-stdout.log' -Force
Remove-Item '.remote-temp' -Force
```

Expected: stderr contains `FigmaMCP server running on stdio` or the process remains alive until explicitly stopped. 이 검증은 실행 중 사용자 MCP 프로세스가 아닌 새 테스트 프로세스만 대상으로 한다.

- [ ] **Step 7: Git diff 품질 검사를 실행한다**

Run: `git diff --check`

Expected: no output and exit code `0`.

- [ ] **Step 8: 구현 문서와 종합 검증 변경을 커밋한다**

```bash
git add README.md src/talk_to_figma_mcp/server.ts
git commit -m "docs: explain page-aware Figma workflow"
```

---

### Task 9: 실제 Figma Desktop 시나리오 검증

**Files:**
- No repository file changes required unless a verified defect needs a separate test-first fix.

**Interfaces:**
- Consumes: 최종 브랜치의 빌드된 MCP 서버, WebSocket relay, 로컬 개발 Figma plugin.
- Produces: 자동 검증과 구분된 수동 런타임 검증 기록.

- [ ] **Step 1: 최종 브랜치와 SHA를 기록한다**

Run:

```powershell
git branch --show-current
git rev-parse HEAD
git status --short --branch
```

Expected: branch `feat/page-context-index`; 작업 트리 clean.

- [ ] **Step 2: 테스트용 Figma 파일을 준비한다**

파일은 최소 `Cover`, `Buttons`, `Workspace` 세 페이지를 포함한다. `Buttons`에는 로컬 COMPONENT 하나, `Workspace`에는 대상 생성 공간을 둔다.

- [ ] **Step 3: 로컬 relay와 MCP 서버를 별도 터미널에서 시작하고 개발 플러그인을 연결한다**

```powershell
bun socket
bun run dist/server.js
```

Figma Desktop에서 `src/cursor_mcp_plugin/manifest.json`으로 연결한 개발 플러그인을 실행하고 동일 채널에 참가한다.

- [ ] **Step 4: 초기 페이지 인덱스와 화면 유지 여부를 검증한다**

1. `Cover` 페이지를 보고 있는 상태에서 `get_document_info` 호출.
2. 세 페이지의 ID, 이름, 순서, `isCurrent` 확인.
3. Figma Desktop 화면이 `Cover`에 유지되는지 확인.
4. 비현재 페이지가 초기 호출에서 로드되지 않았다는 자동 테스트 결과와 수동 화면 결과를 구분해 기록.

- [ ] **Step 5: 페이지별 조회와 컴포넌트 검색을 검증한다**

1. 저장된 `Buttons` ID로 `get_page_info` 호출.
2. 같은 ID로 `get_local_components({ pageId })` 호출.
3. `Buttons`의 컴포넌트만 반환되는지 확인.
4. 화면이 계속 `Cover`에 유지되는지 확인.

- [ ] **Step 6: 다른 페이지 생성을 검증한다**

1. 저장된 `Workspace` ID로 `create_frame({ pageId, ... })` 또는 `create_component_instance({ pageId, ... })` 호출.
2. 응답의 `parentId`가 `Workspace` 페이지 또는 그 내부 부모인지 확인.
3. 화면이 계속 `Cover`에 유지되는지 확인.
4. 수동으로 `Workspace`에 이동해 생성 결과 존재를 확인한 뒤 다시 `Cover`로 돌아온다.

- [ ] **Step 7: 포커스에 의한 필요한 화면 전환을 검증한다**

생성된 노드 ID로 `set_focus`를 호출한다. 화면이 `Workspace`로 전환되고 노드가 선택되며 응답의 `pageChanged`가 `true`인지 확인한다.

- [ ] **Step 8: 인덱스 갱신과 선택 오류를 검증한다**

1. 새 페이지를 추가하거나 기존 페이지 이름을 변경한다.
2. `get_document_info({ refresh: true })`가 새 revision과 페이지 메타데이터를 반환하는지 확인한다.
3. 서로 다른 두 페이지 노드 ID로 `set_selections`를 호출한다.
4. `CROSS_PAGE_SELECTION_NOT_SUPPORTED` 오류와 화면 미전환을 확인한다.

- [ ] **Step 9: 수동 검증 후 자동 검증을 최종 SHA에서 다시 실행한다**

Run:

```powershell
bun test
bun run build
git diff --check
git status --short --branch
```

Expected: 테스트와 빌드 통과, whitespace 오류 없음, 작업 트리 clean.

- [ ] **Step 10: 수동 검증에서 결함이 발견되면 해당 증상을 재현하는 자동 테스트를 먼저 추가한다**

결함 수정은 새 실패 테스트 확인, 최소 수정, 전체 테스트와 빌드 재실행, 별도 커밋 순서로 처리한다. 실제 Figma 검증을 실행할 수 없는 환경이면 완료 보고에서 이 항목을 `건너뜀`으로 표시하고 자동 검증 결과와 혼동하지 않는다.

---

## Final Verification Checklist

- [ ] `get_document_info` 한 번으로 전체 페이지 ID, 이름, 순서, 현재 페이지 여부를 얻는다.
- [ ] 초기 인덱스 생성은 비현재 페이지의 `loadAsync()`와 `children` 접근을 수행하지 않는다.
- [ ] 동일 세션에서 페이지 인덱스 revision이 불필요하게 증가하지 않는다.
- [ ] `refresh: true`가 페이지 목록을 재구성하고 삭제된 loaded page ID를 제거한다.
- [ ] `get_page_info`가 요청 페이지 한 개만 로드하고 현재 화면을 유지한다.
- [ ] 페이지가 이미 로드된 경우 같은 세션에서 불필요한 `loadAsync()` 호출을 반복하지 않는다.
- [ ] 페이지 범위 검색은 `pageId` 또는 `pageIds`에 지정된 페이지만 검색한다.
- [ ] 기존 무인자 `get_local_components`는 전체 페이지 검색을 유지한다.
- [ ] `pageId`와 `pageIds` 동시 입력이 서버와 플러그인 양쪽에서 거부된다.
- [ ] 생성 도구는 `parentId`, `pageId`, 현재 페이지 순서로 대상을 결정한다.
- [ ] `parentId`와 `pageId`가 다른 페이지를 가리키면 `PARENT_PAGE_MISMATCH`를 반환한다.
- [ ] 페이지 대상 생성은 Figma Desktop의 현재 페이지를 바꾸지 않는다.
- [ ] 다른 페이지 노드 `set_focus`는 해당 페이지로 전환한 뒤 포커스한다.
- [ ] `set_selections`는 한 페이지의 노드만 허용하고 교차 페이지 요청을 거부한다.
- [ ] MCP 도구 설명이 내부 로드와 실제 화면 전환을 구분한다.
- [ ] `README.md`가 페이지 ID를 한 번 얻어 재사용하는 권장 흐름을 설명한다.
- [ ] `bun test`가 최종 SHA에서 전체 통과한다.
- [ ] `bun run build`가 최종 SHA에서 통과한다.
- [ ] `git diff --check`가 최종 SHA에서 통과한다.
- [ ] 실제 Figma 검증 결과 또는 실행 불가 사유가 자동 검증과 분리되어 보고된다.
