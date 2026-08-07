import { describe, expect, test } from "bun:test";

const pluginRoot = new URL(
  "../src/plugin/",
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

  test("registers one protocol-v2 Figma plugin instead of a legacy join", async () => {
    const html = await readPluginFile("ui.html");
    expect(html).toContain('type: "register"');
    expect(html).toContain('role: "figma-plugin"');
    expect(html).toContain("protocolVersion: 2");
    expect(html).toContain("instanceId");
    expect(html).not.toContain('type: "join",');
  });

  test("retries automatically until a late relay becomes available", async () => {
    const html = await readPluginFile("ui.html");
    const code = await readPluginFile("code.js");
    expect(code).toContain('figma.ui.postMessage({ type: "auto-connect" })');
    expect(html).toContain('case "auto-connect":');
    expect(html).toContain("startAutoConnection()");
    expect(html).toContain("AUTO_RECONNECT_BASE_DELAY_MS");
    expect(html).toContain("AUTO_RECONNECT_MAX_DELAY_MS");
    expect(html).toContain("scheduleReconnect");
    expect(html).toContain("setTimeout");
    expect(html).not.toContain("setInterval");
  });

  test("keeps one socket attempt and disables retries after manual disconnect", async () => {
    const html = await readPluginFile("ui.html");
    expect(html).toContain("state.manualDisconnect");
    expect(html).toContain("clearReconnectTimer()");
    expect(html).toContain("if (state.socket)");
    expect(html).toContain("state.autoReconnectEnabled = false");
  });

  test("does not retry fatal plugin conflict or protocol mismatch states", async () => {
    const html = await readPluginFile("ui.html");
    expect(html).toContain("isFatalConnectionError");
    expect(html).toContain('data.code === "plugin_conflict"');
    expect(html).toContain('data.code === "protocol_mismatch"');
    expect(html).toContain("scheduleReconnect");
  });

  test("ignores callbacks from an obsolete WebSocket generation", async () => {
    const html = await readPluginFile("ui.html");
    expect(html).toContain("const socket = new WebSocket(wsUrl)");
    expect(html).not.toContain("state.socket = new WebSocket(wsUrl)");
    expect(html.match(/state\.socket !== socket/g)?.length ?? 0).toBeGreaterThanOrEqual(
      3
    );
  });

  test("shows actionable plugin conflict and protocol mismatch states", async () => {
    const html = await readPluginFile("ui.html");
    expect(html).toContain('data.code === "plugin_conflict"');
    expect(html).toContain('data.code === "protocol_mismatch"');
    expect(html).toContain("하나만");
    expect(html).toContain("reload");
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

  test("forwards progress by its explicit command id and normalized percent", async () => {
    const html = await readPluginFile("ui.html");
    expect(html).toContain("const requestId = progressData.commandId;");
    expect(html).not.toContain("state.activeRequestId || progressData.commandId");
    expect(html).toContain("progressData.progressPercent");
    expect(html).not.toContain("const progress = progressData.progress || 0;");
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
