import { describe, expect, test } from "bun:test";

import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const rootPath = fileURLToPath(root);

async function read(path: string): Promise<string> {
  return await Bun.file(new URL(path, root)).text();
}

async function exists(path: string): Promise<boolean> {
  return await Bun.file(new URL(path, root)).exists();
}

function gitExitCode(args: string[]): number {
  return Bun.spawnSync(["git", ...args], {
    cwd: rootPath,
    stdout: "pipe",
    stderr: "pipe",
  }).exitCode;
}

describe("Lazy Figma MCP project contract", () => {
  test("uses the canonical source directories", async () => {
    expect(await exists("src/plugin/manifest.json")).toBe(true);
    expect(await exists("src/mcp_server/server.ts")).toBe(true);
    expect(await exists("src/relay-daemon.ts")).toBe(true);
    expect(await exists("src/cursor_mcp_plugin/manifest.json")).toBe(false);
    expect(await exists("src/talk_to_figma_mcp/server.ts")).toBe(false);

    const tsup = await read("tsup.config.ts");
    const rootPackage = JSON.parse(await read("package.json"));
    expect(tsup).toContain("src/mcp_server/server.ts");
    expect(tsup).toContain("src/relay-daemon.ts");
    expect(tsup).toContain("src/remote-client/main.ts");
    expect(await exists("src/remote-client/main.ts")).toBe(true);
    expect(await exists("skills/remote-figma/SKILL.md")).toBe(true);
    expect(rootPackage.scripts["relay:daemon"]).toBe(
      "bun run dist/relay-daemon.js"
    );
    expect(rootPackage.scripts["remote:figma"]).toBe(
      "bun run dist/remote-figma-client.js"
    );
    expect(rootPackage.files).toEqual(
      expect.arrayContaining(["dist", "README.md", "USAGE.md", "skills"])
    );
    expect(rootPackage.scripts["security:audit"]).toContain("src/mcp_server");
  });

  test("uses the Lazy Figma MCP identity", async () => {
    const rootPackage = JSON.parse(await read("package.json"));
    const nestedPackage = JSON.parse(await read("src/mcp_server/package.json"));
    const manifest = JSON.parse(await read("src/plugin/manifest.json"));
    const server = await read("src/mcp_server/server.ts");
    const rootLock = await read("bun.lock");
    const nestedLock = await read("src/mcp_server/bun.lock");

    expect(rootPackage.name).toBe("lazy-figma-mcp");
    expect(rootPackage.description).toBe("Lazy Figma MCP");
    expect(rootPackage.bin).toEqual({ "lazy-figma-mcp": "dist/server.js" });
    expect(nestedPackage.name).toBe("lazy-figma-mcp-server");
    expect(nestedPackage.description).toBe(
      "Local MCP server for Lazy Figma MCP"
    );
    expect(manifest.name).toBe("Lazy Figma MCP");
    expect(server).toContain('name: "LazyFigmaMCP"');
    expect(rootLock).toContain('"name": "lazy-figma-mcp"');
    expect(nestedLock).toContain('"name": "lazy-figma-mcp-server"');
  });

  test("launches only the checked-out local build", async () => {
    expect(gitExitCode(["ls-files", "--error-unmatch", ".mcp.json"])).toBe(1);
    expect(gitExitCode(["check-ignore", "-q", ".mcp.json"])).toBe(0);
    expect(await exists(".mcp.json.example")).toBe(true);

    const config = JSON.parse(await read(".mcp.json.example"));
    const entry = config.mcpServers["lazy-figma-mcp"];
    const setup = await read("scripts/setup.sh");
    const ui = await read("src/plugin/ui.html");
    const smithery = await read("smithery.yaml");

    expect(entry.command).toBe("bun");
    expect(entry.args).toEqual([
      "run",
      "C:\\path\\to\\lazy-figma-mcp\\dist\\server.js",
    ]);
    expect(setup).toContain('PROJECT_ROOT="$(cd');
    expect(setup).toContain('SERVER_PATH="$PROJECT_ROOT/dist/server.js"');
    expect(setup).toContain('"lazy-figma-mcp"');
    expect(setup).toContain("dist/server.js");
    expect(ui).toContain('"lazy-figma-mcp"');
    expect(ui).toContain(
      "C:\\\\path\\\\to\\\\lazy-figma-mcp\\\\dist\\\\server.js",
    );
    expect(ui).toContain("Replace the example path");
    expect(ui).toContain("this checkout's absolute path");
    expect(smithery).toContain("dist/server.js");
  });

  test("documents the portable managed workflow", async () => {
    expect(await exists("USAGE.md")).toBe(true);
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
    expect(readme).toContain("# Lazy Figma MCP");
    expect(readme).toContain("USAGE.md");
    expect(await exists("DRAGME.md")).toBe(false);
  });

  test("documents the Remote-owned Figma session workflow", async () => {
    const usage = await read("USAGE.md");
    const readme = await read("README.md");
    const pluginUi = await read("src/plugin/ui.html");

    for (const content of [usage, readme]) {
      expect(content).toContain("dist/remote-figma-client.js");
      expect(content).toContain("skills/remote-figma/SKILL.md");
      expect(content).toContain("Figma 작업 시작");
      expect(content).toContain("Figma 작업 종료");
      expect(content).toContain("같은 PID");
      expect(content).toContain("tools");
      expect(content).toContain("describe");
      expect(content).toContain("parentId");
      expect(content).toContain("export");
    }

    expect(usage).toContain("자동 재연결");
    expect(readme).toContain("자동 재연결");
    expect(pluginUi).toContain("retries automatically");
    expect(pluginUi).not.toContain(
      "If the first connection failed, press Connect to retry."
    );
  });

  test("removes obsolete product names from active runtime files", async () => {
    const activeFiles = [
      "package.json",
      ".mcp.json.example",
      "scripts/setup.sh",
      "smithery.yaml",
      "src/plugin/manifest.json",
      "src/plugin/ui.html",
      "src/mcp_server/package.json",
      "src/mcp_server/server.ts",
      "README.md",
      "USAGE.md",
      "AGENTS.md",
      "CLAUDE.md",
    ];
    const forbidden = [
      "TalkToFigma",
      "TalkToFigmaMCP",
      "Talk to Figma MCP",
      "Cursor Talk to Figma MCP",
      "cursor-talk-to-figma-mcp",
    ];

    for (const path of activeFiles) {
      const content = await read(path);
      for (const oldName of forbidden) {
        expect(content).not.toContain(oldName);
      }
    }
  });
});
