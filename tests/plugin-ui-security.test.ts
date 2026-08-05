import { describe, expect, test } from "bun:test";

const pluginRoot = new URL(
  "../src/cursor_mcp_plugin/",
  import.meta.url
);

async function readPluginFile(name: string): Promise<string> {
  return await Bun.file(new URL(name, pluginRoot)).text();
}

describe("Figma plugin communication security", () => {
  test("generates channel names with cryptographic randomness", async () => {
    const html = await readPluginFile("ui.html");
    expect(html).toContain("crypto.getRandomValues");
    expect(html).not.toContain("Math.random() * characters.length");
  });

  test("does not include external analytics endpoints or identifiers", async () => {
    const html = await readPluginFile("ui.html");
    const code = await readPluginFile("code.js");
    const manifest = await readPluginFile("manifest.json");

    for (const content of [html, code, manifest]) {
      expect(content).not.toContain("google-analytics.com");
      expect(content).not.toContain("analyticsClientId");
      expect(content).not.toContain("API_SECRET");
      expect(content).not.toContain("analytics.track");
    }
  });

  test("does not log channel secrets or full relay payloads", async () => {
    const html = await readPluginFile("ui.html");
    expect(html).not.toContain('console.log("Joining channel:"');
    expect(html).not.toContain('console.log("Received message:"');
    expect(html).not.toContain('console.log("handleSocketMessage"');
    expect(html).not.toContain('console.log("Received message from plugin:"');
    expect(html).not.toContain('console.log("Sending progress update to server:"');
  });

  test("renders relay status as text instead of HTML", async () => {
    const html = await readPluginFile("ui.html");
    expect(html).not.toContain("connectionStatus.innerHTML");
    expect(html).toContain("connectionStatus.textContent");
  });

  test("does not log design text, annotations, or override payloads", async () => {
    const code = await readPluginFile("code.js");
    for (const marker of [
      "Original text:",
      "Will translate to:",
      "Input params:",
      "Current node annotations:",
      "Updated node annotations:",
      "console.log(`  Raw Overrides:`",
      "console.log(`Overrides:`",
    ]) {
      expect(code).not.toContain(marker);
    }
  });
});
