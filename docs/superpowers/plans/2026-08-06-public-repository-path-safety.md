# Public Repository Path Safety Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove user-specific local paths from the current public tree, make setup documentation portable, and prevent tracked files from reintroducing concrete personal paths.

**Architecture:** Treat the real `.mcp.json` as ignored local state generated from the current checkout, while publishing `.mcp.json.example` and documentation with unmistakable example tokens. Keep runtime behavior unchanged. Enforce the policy with Bun tests that first cover active configuration and documentation, then scan every Git-tracked text file with a narrow synthetic-fixture allowlist.

**Tech Stack:** Bun 1.3.14, TypeScript, `bun:test`, Git, Markdown, HTML/JavaScript

## Global Constraints

- Preserve all existing public commits; do not amend, rebase, filter, or force-push `main`.
- Work only on `codex/public-repository-path-safety` in the repository-local `.worktree` checkout.
- Use `<repo-root>` and `<codex-home>` as documented non-literal path tokens.
- Keep MCP tool contracts, relay protocol, port `3055`, security limits, plugin ID, and single-plugin behavior unchanged.
- Keep the real `.mcp.json` untracked and generate its absolute server path from the current checkout.
- Do not add GitHub Actions, a new installer, or multi-plugin support.
- Follow TDD: update or add a test, observe the intended failure, then make the smallest content/configuration change that passes it.
- The accepted design is `docs/superpowers/specs/2026-08-06-public-repository-path-safety-design.md`.

---

### Task 1: Make MCP path configuration local and portable

**Files:**
- Modify: `.gitignore`
- Delete: `.mcp.json`
- Create: `.mcp.json.example`
- Modify: `src/plugin/ui.html`
- Modify: `tests/project-identity.test.ts`
- Modify: `tests/supply-chain-security.test.ts`

**Interfaces:**
- Consumes: `scripts/setup.sh`, which computes `PROJECT_ROOT` and writes local `.mcp.json` and `.cursor/mcp.json` files.
- Produces: a tracked `.mcp.json.example`, an ignored real `.mcp.json`, and plugin UI copy that requires users to replace the example path.

- [ ] **Step 1: Change the configuration contract tests first**

Update `tests/project-identity.test.ts` so `launches only the checked-out local build` verifies the example file and local generation boundary:

```ts
expect(gitExitCode(["ls-files", "--error-unmatch", ".mcp.json"])).toBe(1);
expect(gitExitCode(["check-ignore", "-q", ".mcp.json"])).toBe(0);
expect(await exists(".mcp.json.example")).toBe(true);

const config = JSON.parse(await read(".mcp.json.example"));
const entry = config.mcpServers["lazy-figma-mcp"];
expect(entry).toEqual({
  command: "bun",
  args: [
    "run",
    "C:\\path\\to\\lazy-figma-mcp\\dist\\server.js",
  ],
});
expect(setup).toContain('PROJECT_ROOT="$(cd');
expect(setup).toContain('SERVER_PATH="$PROJECT_ROOT/dist/server.js"');
expect(ui).toContain("C:\\\\path\\\\to\\\\lazy-figma-mcp\\\\dist\\\\server.js");
expect(ui).toContain("Replace the example path");
expect(ui).toContain("this checkout's absolute path");
```

Update `tests/supply-chain-security.test.ts` so `checked-in MCP templates launch the reviewed local build` reads `.mcp.json.example`, expects the same example entry, retains the `@latest` exclusions, and verifies that `scripts/setup.sh` writes the computed `SERVER_PATH` rather than a committed machine path.

- [ ] **Step 2: Run the focused tests and verify RED**

Run:

```powershell
bun test tests/project-identity.test.ts tests/supply-chain-security.test.ts
```

Expected: FAIL because `.mcp.json.example` does not exist, `.mcp.json` is still tracked, and the UI still contains a concrete workspace path.

- [ ] **Step 3: Replace the tracked real configuration with an example**

Rename `.mcp.json` to `.mcp.json.example` and give the example this exact structure:

```json
{
  "mcpServers": {
    "lazy-figma-mcp": {
      "command": "bun",
      "args": [
        "run",
        "C:\\path\\to\\lazy-figma-mcp\\dist\\server.js"
      ]
    }
  }
}
```

Add the real generated file to `.gitignore` without changing the existing `.cursor/`, `.worktree/`, `.env`, `dist/`, or `docs/` rules:

```gitignore
.mcp.json
```

- [ ] **Step 4: Make the plugin UI configuration explicitly illustrative**

In the `#mcp-config` section of `src/plugin/ui.html`, change the explanation to:

```html
<p>
  Copy this configuration into an MCP client that supports
  <code>mcpServers</code> JSON configuration. Replace the example path with
  this checkout's absolute path before using it.
</p>
```

Change `updateMcpConfig()` to emit the same `C:\\path\\to\\lazy-figma-mcp\\dist\\server.js` value as `.mcp.json.example`. Do not change connection, channel, lease, or WebSocket code.

- [ ] **Step 5: Run focused and related plugin tests and verify GREEN**

Run:

```powershell
bun test tests/project-identity.test.ts tests/supply-chain-security.test.ts tests/plugin-ui-security.test.ts
```

Expected: all selected tests PASS.

- [ ] **Step 6: Commit the portable configuration boundary**

```powershell
git add .gitignore .mcp.json.example src/plugin/ui.html tests/project-identity.test.ts tests/supply-chain-security.test.ts
git add -u .mcp.json
git diff --cached --check
git commit -m "fix: make MCP path configuration portable"
```

---

### Task 2: Make active documentation portable and managed-relay accurate

**Files:**
- Modify: `tests/project-identity.test.ts`
- Modify: `README.md`
- Modify: `USAGE.md`
- Modify: `AGENTS.md`
- Modify: `CLAUDE.md`

**Interfaces:**
- Consumes: managed tools `prepare_figma`, `get_relay_status`, and `shutdown_relay`; repository-relative paths `src/plugin/manifest.json` and `dist/server.js`.
- Produces: one public workflow in which users prepare Figma Desktop and agents call `prepare_figma`; no active document requires a fixed drive, terminal channel extraction, or `join_channel`.

- [ ] **Step 1: Replace the fixed-personal-workflow test with a portable managed-workflow test**

In `tests/project-identity.test.ts`, rename the test to `documents the portable managed workflow` and assert the active documentation contract:

```ts
const usage = await read("USAGE.md");
const readme = await read("README.md");
const agents = await read("AGENTS.md");
const claude = await read("CLAUDE.md");

for (const content of [usage, readme, agents, claude]) {
  expect(content).not.toMatch(/[A-Za-z]:\\workspace\\lazy-figma-mcp/i);
  expect(content).not.toContain("join_channel");
}

for (const marker of [
  "<repo-root>",
  "src/plugin/manifest.json",
  "dist/server.js",
  "prepare_figma",
]) {
  expect(usage).toContain(marker);
  expect(readme).toContain(marker);
}

expect(usage).toContain("get_relay_status");
expect(usage).toContain("shutdown_relay");
expect(readme).toContain(".mcp.json.example");
expect(agents).toContain("prepare_figma");
expect(claude).toContain("prepare_figma");
```

Keep the identity and obsolete-product-name tests intact except that `.mcp.json.example` replaces `.mcp.json` in the active-file list.

- [ ] **Step 2: Run the identity test and verify RED**

Run:

```powershell
bun test tests/project-identity.test.ts
```

Expected: FAIL because the four active documents still contain a fixed workspace path and README, AGENTS, and CLAUDE still describe `join_channel` as the default workflow.

- [ ] **Step 3: Rewrite README around clone-relative setup**

Keep the project overview, source map, tool catalog, build/security sections, upstream attribution, and license. Apply this exact policy and outline:

1. Define `<repo-root>` as the directory where each user cloned or forked the repository and state that it differs per machine.
2. Show build commands beginning with `cd <repo-root>`.
3. Explain that `bash scripts/setup.sh` builds and generates the ignored `.mcp.json`, while manual users copy `.mcp.json.example` and replace the example absolute path.
4. Register the Figma development plugin from `<repo-root>\src\plugin\manifest.json` on Windows, while identifying `src/plugin/manifest.json` as the canonical repository-relative path.
5. Replace the relay-start and channel-copy quick start with this managed sequence:

```text
1. 사용자가 Figma Desktop에서 대상 파일을 열고 Lazy Figma MCP 플러그인을 실행한다.
2. 에이전트가 prepare_figma를 호출한다.
3. MCP가 relay를 확인하고 필요하면 시작한 뒤 단일 플러그인, lease와 문서 왕복을 검증한다.
4. 최초 자동 연결이 이미 실패한 경우에만 사용자가 Connect를 눌러 재시도한다.
```

6. State that agents do not read relay terminal channels and users do not copy channel names.
7. Keep `bun socket` only in a clearly labeled manual-diagnostics or legacy-compatibility note, not in normal startup.
8. Update page-aware work to begin after successful `prepare_figma`, followed by `get_document_info` as needed.

- [ ] **Step 4: Update USAGE with the same public path vocabulary**

Replace concrete repository prefixes with `<repo-root>` or repository-relative paths. For JSON/TOML/field examples that require an absolute executable path, use the clearly labeled Windows example:

```text
C:\path\to\lazy-figma-mcp\dist\server.js
```

and its JSON-escaped form:

```json
"C:\\path\\to\\lazy-figma-mcp\\dist\\server.js"
```

State immediately before those examples that users must substitute their own clone path. Preserve the managed relay lifecycle, `prepare_figma`, `get_relay_status`, `shutdown_relay`, the 90-second presence TTL, the 5-second shutdown grace, stale-state cleanup, and troubleshooting material. Remove any normal-flow instruction to inspect a channel or call `join_channel`.

- [ ] **Step 5: Align AGENTS and CLAUDE with repository-relative managed operation**

In `AGENTS.md`:

- Replace `Canonical local paths` with `Repository paths`, listing only repository-relative locations.
- Keep `bun socket` in build/test commands only as a manual relay diagnostic.
- Replace the Figma workflow with `prepare_figma` first, then selection/design reads, page-aware work, and verification.
- Remove the instruction to keep fixed local operating paths in `USAGE.md`.

In `CLAUDE.md`:

- Remove the fixed `Repository:` line.
- Keep the relative source, manifest, and built-server references.
- Replace runtime steps with Figma Desktop preparation followed by `prepare_figma`.
- Refer to `USAGE.md` as portable setup and troubleshooting documentation.

- [ ] **Step 6: Run the active documentation contract and verify GREEN**

Run:

```powershell
bun test tests/project-identity.test.ts
```

Expected: PASS.

Run a focused active-document search:

```powershell
git grep -n -I -E '[A-Za-z]:\\workspace\\lazy-figma-mcp|join_channel' -- README.md USAGE.md AGENTS.md CLAUDE.md
```

Expected: no matches and exit code `1` from `git grep`.

- [ ] **Step 7: Commit active documentation**

```powershell
git add README.md USAGE.md AGENTS.md CLAUDE.md tests/project-identity.test.ts
git diff --cached --check
git commit -m "docs: make public setup paths portable"
```

---

### Task 3: Enforce path safety across every tracked text file

**Files:**
- Create: `tests/public-repository-path-safety.test.ts`
- Modify: `docs/superpowers/plans/2026-08-03-page-context-index.md`
- Modify: `docs/superpowers/plans/2026-08-05-lazy-figma-mcp-rename.md`
- Modify: `docs/superpowers/plans/2026-08-06-managed-relay-lifecycle.md`
- Modify: `docs/superpowers/specs/2026-08-05-lazy-figma-mcp-rename-design.md`
- Modify: `docs/superpowers/specs/2026-08-06-public-repository-path-safety-design.md`

**Interfaces:**
- Consumes: `git ls-files -z`, the current checkout's tracked files, and one synthetic path fixture in `tests/relay-runtime.test.ts`.
- Produces: a repository-wide test that reports the tracked filename, policy label, and matched concrete path without embedding the real user's name in the test source.

- [ ] **Step 1: Add the tracked-file scanner test**

Create `tests/public-repository-path-safety.test.ts` with this structure:

```ts
import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const rootPath = fileURLToPath(root);
const decoder = new TextDecoder("utf-8", { fatal: false });

function trackedFiles(): string[] {
  const result = Bun.spawnSync(["git", "ls-files", "-z"], {
    cwd: rootPath,
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(result.exitCode).toBe(0);
  return decoder.decode(result.stdout).split("\0").filter(Boolean);
}

function canonicalize(text: string): string {
  let result = text.replaceAll("/", "\\");
  while (result.includes("\\\\")) {
    result = result.replaceAll("\\\\", "\\");
  }
  return result;
}

function removeAllowedFixtures(path: string, text: string): string {
  if (path !== "tests/relay-runtime.test.ts") return text;
  const syntheticPrefix = ["C:", "Users", "tester", "AppData", "Local"].join("\\");
  return text.replaceAll(syntheticPrefix, "<synthetic-profile>");
}

const policies = [
  {
    label: "concrete user profile",
    pattern: /(?:[A-Za-z]:)?\\(?:Users|home)\\[^\\\s"'`<>]+\\/g,
  },
  {
    label: "concrete repository checkout",
    pattern:
      /[A-Za-z]:\\(?!path\\to\\)(?:[^\\\r\n"'`<>]+\\)*lazy-figma-mcp(?:\\|(?=[\s"'`<>]))/gi,
  },
];

describe("public repository path safety", () => {
  test("tracked text files do not expose concrete personal paths", async () => {
    const violations: string[] = [];

    for (const path of trackedFiles()) {
      const bytes = new Uint8Array(
        await Bun.file(new URL(path, root)).arrayBuffer(),
      );
      if (bytes.includes(0)) continue;

      const content = removeAllowedFixtures(
        path,
        canonicalize(decoder.decode(bytes)),
      );
      for (const { label, pattern } of policies) {
        pattern.lastIndex = 0;
        for (const match of content.matchAll(pattern)) {
          violations.push(`${path}: ${label}: ${match[0]}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the new test and verify RED**

Run:

```powershell
bun test tests/public-repository-path-safety.test.ts
```

Expected: FAIL with violations from the tracked historical plan/spec files. The failure must name the files containing concrete workspace or user-profile paths.

- [ ] **Step 3: Sanitize current copies of historical design and plan documents**

Use `apply_patch` to make only path-vocabulary changes:

- Replace the concrete checkout prefix with `<repo-root>`.
- Replace the concrete Codex profile prefix with `<codex-home>`.
- Convert escaped JSON examples to an explicitly labeled `C:\\path\\to\\lazy-figma-mcp` example or `<repo-root>` where the snippet is explanatory rather than copy-ready.
- In the current path-safety design, describe the relay fixture as a synthetic Windows profile fixture without spelling a concrete profile path.
- Preserve dates, branches, SHAs, historical decisions, workflow content, and task ordering.
- Do not rewrite Git history or change older commit objects.

- [ ] **Step 4: Run the scanner and verify GREEN**

Because `docs/` is ignored but already tracked, stage the modified tracked docs and force-add the new test before running the final tracked-file check:

```powershell
git add -u docs/superpowers
git add -f tests/public-repository-path-safety.test.ts
bun test tests/public-repository-path-safety.test.ts
```

Expected: PASS.

- [ ] **Step 5: Run the entire Bun suite**

```powershell
bun test
```

Expected: all tests PASS, including the new repository path safety test.

- [ ] **Step 6: Commit repository-wide prevention**

```powershell
git add -u docs/superpowers
git add -f tests/public-repository-path-safety.test.ts
git diff --cached --check
git commit -m "test: prevent personal paths in tracked files"
```

Run the scanner once more after the commit so it also scans its own now-tracked source:

```powershell
bun test tests/public-repository-path-safety.test.ts
```

Expected: PASS.

---

### Task 4: Verify the public tree and prepare integration

**Files:**
- Verify only: all files changed since `e60a7b3878cf6a85b9b71790a995c192751bc1f4`

**Interfaces:**
- Consumes: completed commits from Tasks 1–3.
- Produces: evidence that dependency audits, tests, builds, tracked-file scanning, and diff hygiene pass without changing runtime contracts.

- [ ] **Step 1: Run the complete repository security gate**

```powershell
bun run security:check
```

Expected: root and nested dependency audits report no vulnerabilities, the full Bun suite passes, and the root tsup build succeeds.

- [ ] **Step 2: Verify the nested MCP TypeScript build**

```powershell
Set-Location src\mcp_server
bun run build
Set-Location ..\..
```

Expected: TypeScript build exits `0`.

- [ ] **Step 3: Verify current-user identifiers and diff hygiene**

Run a current-machine profile-directory check without committing the identifier itself. Use the profile directory rather than the Windows login name because the login name may legitimately overlap the public GitHub owner:

```powershell
$profileDirectoryName = Split-Path -Leaf $env:USERPROFILE
git grep -n -I -F $profileDirectoryName -- .
```

Expected: no matches and exit code `1` from `git grep`.

Then run:

```powershell
git diff --check e60a7b3878cf6a85b9b71790a995c192751bc1f4...HEAD
git status --short --branch
git diff --stat e60a7b3878cf6a85b9b71790a995c192751bc1f4...HEAD
git log --oneline e60a7b3878cf6a85b9b71790a995c192751bc1f4..HEAD
```

Expected: no whitespace errors, a clean worktree, and only new commits on `codex/public-repository-path-safety`; the base and existing `main` commits remain unchanged.

- [ ] **Step 4: Review scope before publishing**

Inspect the complete diff and confirm:

- no MCP source, relay protocol, security limit, plugin ID, or runtime connection logic changed;
- `.mcp.json` is removed from tracking while `.mcp.json.example` is tracked;
- README, USAGE, AGENTS, and CLAUDE all use the managed `prepare_figma` flow;
- historical files changed only in their current copies and only for path generalization;
- the new test scans every tracked text file and narrowly permits only the synthetic relay fixture.

- [ ] **Step 5: Request code review and integrate only after approval**

Use `superpowers:requesting-code-review`, resolve any verified findings, and rerun the relevant gate. Then use `superpowers:finishing-a-development-branch` to present integration choices. Do not push, open a PR, merge to `main`, or remove the worktree until the user approves the corresponding publishing action.
