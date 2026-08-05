# Lazy Figma MCP Rename Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename the local project identity to Lazy Figma MCP, move the plugin and MCP server sources to role-based folders, document the fixed Windows operating procedure, and regenerate a verified `dist/server.js`.

**Architecture:** Preserve MCP tools and relay behavior while changing only source paths, package/config identities, plugin copy, and documentation. Add repository contract tests so future edits cannot restore the old paths or product names. Keep the local runtime fixed at `Z:\workspace\lazy-figma-mcp`, `src\plugin\manifest.json`, `dist\server.js`, and `bun socket`.

**Tech Stack:** Bun 1.3.14, TypeScript 5.9.3, tsup 8.5.1, bun:test, Figma Plugin API, MCP SDK 1.30.0, WebSocket relay on loopback port 3055.

## Global Constraints

- Repository: `lazyant91/lazy-figma-mcp`; workspace: `Z:\workspace\lazy-figma-mcp`.
- Branch: `chore/lazy-figma-mcp-rename`; base SHA: `92b6df05e6d78028930ae942d96c7811e30aaaf8`.
- Do not commit to `main`; do not push or merge without a later explicit request.
- Do not use subagents, parallel agents, local Codex CLI, or GitHub Actions.
- Preserve MCP tool contracts, WebSocket envelopes, relay limits, plugin ID `1485687494525374295`, and `documentAccess: "dynamic-page"`.
- Rename `src/cursor_mcp_plugin` to `src/plugin` and `src/talk_to_figma_mcp` to `src/mcp_server` with Git history preservation.
- Final display name: `Lazy Figma MCP`; package/bin/config key: `lazy-figma-mcp`; MCP server name: `LazyFigmaMCP`.
- Fixed Figma manifest: `Z:\workspace\lazy-figma-mcp\src\plugin\manifest.json`.
- Fixed desktop MCP entry: `Z:\workspace\lazy-figma-mcp\dist\server.js`.
- Fixed relay command: run `bun socket` from `Z:\workspace\lazy-figma-mcp`.
- Preserve truthful upstream repository references only when explicitly labeled as upstream/history.
- Each task follows failing test, minimal implementation, passing test, and commit.

## File Structure

- Rename: `src/cursor_mcp_plugin/` -> `src/plugin/`.
- Rename: `src/talk_to_figma_mcp/` -> `src/mcp_server/`.
- Create: `tests/project-identity.test.ts`.
- Create: `USAGE.md`.
- Modify: package manifests, lockfiles, build config, launcher config, plugin UI/manifest, tests, README, AGENTS, CLAUDE, and current operational docs.
- Delete: `DRAGME.md`.
- Regenerate: tracked `dist` server artifacts.

---

### Task 1: Lock the source directory contract and rename folders

**Files:**
- Create: `tests/project-identity.test.ts`
- Rename: `src/cursor_mcp_plugin/` -> `src/plugin/`
- Rename: `src/talk_to_figma_mcp/` -> `src/mcp_server/`
- Modify: `tsup.config.ts`, `package.json`, plugin tests, supply-chain tests, plugin harness

**Interfaces:**
- Consumes: existing plugin runtime and root tsup build.
- Produces: canonical source paths used by all code, tests, and builds.

- [ ] **Step 1: Write the failing path contract test**

```ts
import { describe, expect, test } from "bun:test";

const root = new URL("../", import.meta.url);
const read = async (path: string) => Bun.file(new URL(path, root)).text();
const exists = async (path: string) => Bun.file(new URL(path, root)).exists();

describe("Lazy Figma MCP project contract", () => {
  test("uses the canonical source directories", async () => {
    expect(await exists("src/plugin/manifest.json")).toBe(true);
    expect(await exists("src/mcp_server/server.ts")).toBe(true);
    expect(await exists("src/cursor_mcp_plugin/manifest.json")).toBe(false);
    expect(await exists("src/talk_to_figma_mcp/server.ts")).toBe(false);

    const tsup = await read("tsup.config.ts");
    const rootPackage = JSON.parse(await read("package.json"));
    expect(tsup).toContain("src/mcp_server/server.ts");
    expect(rootPackage.scripts["security:audit"]).toContain("src/mcp_server");
  });
});
```

- [ ] **Step 2: Run `bun test tests/project-identity.test.ts`**

Expected: FAIL because the canonical directories do not exist.

- [ ] **Step 3: Move both folders**

```powershell
git mv src/cursor_mcp_plugin src/plugin
git mv src/talk_to_figma_mcp src/mcp_server
```

- [ ] **Step 4: Replace operational path references**

Required results:

```ts
// tsup.config.ts
entry: ["src/mcp_server/server.ts"]
```

```json
// package.json
"security:audit": "bun audit && cd src/mcp_server && bun audit"
```

```ts
// tests/plugin-ui-security.test.ts
const pluginRoot = new URL("../src/plugin/", import.meta.url);
```

```ts
// tests/helpers/figma-plugin-harness.ts
resolve(process.cwd(), "src/plugin/code.js")
```

Use `git grep` to update every remaining code, test, setup, and active documentation reference.

- [ ] **Step 5: Run targeted tests and `bun test`**

Expected: all tests pass.

- [ ] **Step 6: Commit**

```powershell
git add package.json tsup.config.ts src tests
git commit -m "refactor: rename plugin and MCP source folders"
```

---

### Task 2: Standardize project and launcher identity

**Files:**
- Modify: `tests/project-identity.test.ts`
- Modify: root/nested package manifests and lockfiles
- Modify: `src/mcp_server/server.ts`, `src/plugin/manifest.json`, `src/plugin/ui.html`
- Modify: `.mcp.json`, `scripts/setup.sh`, `smithery.yaml`

**Interfaces:**
- Consumes: canonical source directories.
- Produces: package/bin/config key `lazy-figma-mcp`, display `Lazy Figma MCP`, internal server `LazyFigmaMCP`, and local launchers.

- [ ] **Step 1: Extend identity tests**

```ts
test("uses the Lazy Figma MCP identity", async () => {
  const rootPackage = JSON.parse(await read("package.json"));
  const nestedPackage = JSON.parse(await read("src/mcp_server/package.json"));
  const manifest = JSON.parse(await read("src/plugin/manifest.json"));
  const server = await read("src/mcp_server/server.ts");

  expect(rootPackage.name).toBe("lazy-figma-mcp");
  expect(rootPackage.description).toBe("Lazy Figma MCP");
  expect(rootPackage.bin).toEqual({ "lazy-figma-mcp": "dist/server.js" });
  expect(nestedPackage.name).toBe("lazy-figma-mcp-server");
  expect(manifest.name).toBe("Lazy Figma MCP");
  expect(server).toContain('name: "LazyFigmaMCP"');
});

test("launches only the checked-out local build", async () => {
  const config = JSON.parse(await read(".mcp.json"));
  const entry = config.mcpServers["lazy-figma-mcp"];
  expect(entry.command).toBe("bun");
  expect(entry.args).toEqual([
    "run",
    "Z:\\workspace\\lazy-figma-mcp\\dist\\server.js",
  ]);
});
```

- [ ] **Step 2: Run the identity test**

Expected: FAIL on old names.

- [ ] **Step 3: Apply exact values**

```json
// root package
"name": "lazy-figma-mcp",
"description": "Lazy Figma MCP",
"bin": { "lazy-figma-mcp": "dist/server.js" }
```

```json
// nested package
"name": "lazy-figma-mcp-server",
"description": "Local MCP server for Lazy Figma MCP"
```

```ts
// MCP server
new McpServer({ name: "LazyFigmaMCP", version: "1.0.0" })
```

Set plugin manifest and UI copy to `Lazy Figma MCP`. The UI-generated JSON, `.mcp.json`, setup script, and Smithery config must launch `bun run Z:\workspace\lazy-figma-mcp\dist\server.js` under the key `lazy-figma-mcp`; no remote package execution remains.

- [ ] **Step 4: Regenerate root and nested lockfiles**

Run `bun install`, then `cd src\mcp_server; bun install`.

- [ ] **Step 5: Run identity/security tests, both audits, and nested build**

Expected: tests pass, both audits have no vulnerabilities, nested `tsc` passes.

- [ ] **Step 6: Commit**

```powershell
git add .mcp.json package.json bun.lock scripts/setup.sh smithery.yaml src tests/project-identity.test.ts
git commit -m "chore: rename project to lazy figma mcp"
```

---

### Task 3: Create the fixed personal operating runbook

**Files:**
- Modify: `tests/project-identity.test.ts`
- Create: `USAGE.md`
- Rewrite: `README.md`, `AGENTS.md`, `CLAUDE.md`
- Modify: current operational design/security docs
- Delete: `DRAGME.md`

**Interfaces:**
- Consumes: final paths and names.
- Produces: one runbook covering build, ChatGPT Desktop, Codex CLI, Figma plugin, relay, channel join, data flow, rebuild, and troubleshooting.

- [ ] **Step 1: Add documentation tests**

```ts
test("documents the fixed personal workflow", async () => {
  const usage = await read("USAGE.md");
  const readme = await read("README.md");
  for (const marker of [
    "Z:\\workspace\\lazy-figma-mcp\\src\\plugin\\manifest.json",
    "Z:\\workspace\\lazy-figma-mcp\\dist\\server.js",
    "bun socket",
    "join_channel",
  ]) expect(usage).toContain(marker);

  expect(readme).toContain("# Lazy Figma MCP");
  expect(readme).toContain("USAGE.md");
  expect(await exists("DRAGME.md")).toBe(false);
});

test("removes obsolete product names from active runtime files", async () => {
  const activeFiles = [
    "package.json", ".mcp.json", "scripts/setup.sh", "smithery.yaml",
    "src/plugin/manifest.json", "src/plugin/ui.html",
    "src/mcp_server/package.json", "src/mcp_server/server.ts",
    "README.md", "USAGE.md", "AGENTS.md", "CLAUDE.md",
  ];
  const forbidden = [
    "TalkToFigma", "TalkToFigmaMCP", "Talk to Figma MCP",
    "Cursor Talk to Figma MCP", "cursor-talk-to-figma-mcp",
  ];

  for (const path of activeFiles) {
    const content = await read(path);
    for (const oldName of forbidden) expect(content).not.toContain(oldName);
  }
});
```

- [ ] **Step 2: Run the documentation test**

Expected: FAIL because `USAGE.md` is absent and active files retain old names.

- [ ] **Step 3: Write `USAGE.md`**

Required sections:

```markdown
# Lazy Figma MCP 사용법
## 고정 경로
## 최초 설치 또는 최신 빌드
## ChatGPT Desktop MCP 설정
## Codex CLI MCP 설정
## Figma Desktop 개발 플러그인 등록
## WebSocket relay 실행
## 평소 실행 순서
## 연결 후 첫 명령
## 동작 흐름
## 소스 변경 후 재빌드
## 문제 해결
```

ChatGPT Desktop values:

```text
실행 명령: bun
인자 1: run
인자 2: Z:\workspace\lazy-figma-mcp\dist\server.js
작업 디렉터리: Z:\workspace\lazy-figma-mcp
```

Codex config example:

```toml
[mcp_servers.lazy-figma-mcp]
command = "bun"
args = ["run", "Z:\\workspace\\lazy-figma-mcp\\dist\\server.js"]
startup_timeout_ms = 20_000
```

Do not run the local Codex CLI. Note that users should compare with current official Codex MCP documentation when revisiting the setup.

- [ ] **Step 4: Rewrite active docs and remove obsolete guide**

README becomes a concise project overview with structure, quick start, page-aware use, security notes, tool overview, `USAGE.md`, and a clearly labeled upstream attribution. AGENTS and CLAUDE describe the actual test suite and canonical paths. Update operational paths in current specs and security docs. Remove `DRAGME.md`.

- [ ] **Step 5: Run tests and stale-name/path searches**

Expected: tests pass; old paths are absent; old names remain only in explicit upstream/history context.

- [ ] **Step 6: Commit**

```powershell
git add README.md USAGE.md AGENTS.md CLAUDE.md docs tests/project-identity.test.ts
git add -u DRAGME.md
git commit -m "docs: add lazy figma mcp operating guide"
```

---

### Task 4: Build and verify the latest runtime

**Files:**
- Regenerate: tracked `dist/server.js`, `dist/server.cjs`, declarations, and source maps.

**Interfaces:**
- Consumes: final sources, lockfiles, and docs.
- Produces: verified runtime at `Z:\workspace\lazy-figma-mcp\dist\server.js` and a clean branch.

- [ ] **Step 1: Run frozen root and nested installs**

Expected: both succeed without lockfile changes.

- [ ] **Step 2: Run `bun run security:check` and nested `bun run build`**

Expected: both audits have no vulnerabilities, all tests pass, tsup and tsc pass.

- [ ] **Step 3: Smoke-test built MCP stdio**

Start the built server, wait for `FigmaMCP server running on stdio`, and stop only the owned process.

- [ ] **Step 4: Smoke-test relay on an unused loopback port**

Set `FIGMA_MCP_PORT` to an unused port, start `bun run src/socket.ts`, confirm `ws://127.0.0.1:<port>`, and stop only the owned process.

- [ ] **Step 5: Check paths and diffs**

Confirm `src\plugin\manifest.json` and `dist\server.js` exist, then run `git diff --check`.

- [ ] **Step 6: Commit tracked build artifacts**

```powershell
git add -f dist
git commit -m "build: regenerate lazy figma mcp runtime"
```

- [ ] **Step 7: Re-run final verification at committed HEAD**

Run full security check, nested build, `git diff --check`, and `git status --short --branch`. The worktree must be clean. Figma Desktop roundtrip remains a manual user check after relinking the new manifest and restarting the client.
