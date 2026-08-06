import { describe, expect, test } from "bun:test";

const root = new URL("../", import.meta.url);

describe("Remote Figma client build contract", () => {
  test("locates the repository without import.meta so ESM and CJS builds work", async () => {
    const source = await Bun.file(new URL("src/remote-client/main.ts", root)).text();
    const config = await Bun.file(new URL("tsup.config.ts", root)).text();

    expect(config).toContain("'remote-figma-client': 'src/remote-client/main.ts'");
    expect(source).not.toContain("import.meta");
    expect(source).toContain("process.argv[1]");
  });

  test("publishes a package script for the built Remote client", async () => {
    const packageJson = await Bun.file(new URL("package.json", root)).json();
    expect(packageJson.scripts["remote:figma"]).toBe(
      "bun run dist/remote-figma-client.js"
    );
  });
});
