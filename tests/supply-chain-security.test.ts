import { describe, expect, test } from "bun:test";

const root = new URL("../", import.meta.url);

async function read(path: string): Promise<string> {
  return await Bun.file(new URL(path, root)).text();
}

describe("local supply-chain configuration", () => {
  test("pins the Bun container and installs from the lockfile", async () => {
    const dockerfile = await read("Dockerfile");
    expect(dockerfile).toContain("oven/bun:1.3.14");
    expect(dockerfile).not.toContain("oven/bun:latest");
    expect(dockerfile).toContain("COPY package.json bun.lock");
    expect(dockerfile).toContain("bun install --frozen-lockfile");
    expect(dockerfile).toContain("USER bun");
  });

  test("setup builds and configures the checked-out local MCP server", async () => {
    const setup = await read("scripts/setup.sh");
    expect(setup).not.toContain("@latest");
    expect(setup).toContain("bun install --frozen-lockfile");
    expect(setup).toContain("bun run build");
    expect(setup).toContain("dist/server.js");
  });

  test("checked-in MCP templates launch the reviewed local build", async () => {
    const configText = await read(".mcp.json.example");
    const config = JSON.parse(configText);
    const pluginUi = await read("src/plugin/ui.html");
    const setup = await read("scripts/setup.sh");

    expect(configText).not.toContain("@latest");
    expect(config.mcpServers["lazy-figma-mcp"]).toEqual({
      command: "bun",
      args: [
        "run",
        "C:\\path\\to\\lazy-figma-mcp\\dist\\server.js",
      ],
    });
    expect(setup).toContain('SERVER_PATH="$PROJECT_ROOT/dist/server.js"');
    expect(pluginUi).not.toContain("@latest");
    expect(pluginUi).toContain(
      "C:\\\\path\\\\to\\\\lazy-figma-mcp\\\\dist\\\\server.js"
    );
  });
});
