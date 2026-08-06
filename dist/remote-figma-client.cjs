// src/remote-client/main.ts
var import_node_fs = require("fs");
var import_node_path2 = require("path");
var import_node_readline = require("readline");

// src/remote-client/protocol.ts
var import_zod = require("zod");
var requestIdSchema = import_zod.z.union([import_zod.z.string().min(1), import_zod.z.number().finite()]);
var argumentsSchema = import_zod.z.record(import_zod.z.string(), import_zod.z.unknown()).default({});
var commandSchema = import_zod.z.discriminatedUnion("action", [
  import_zod.z.object({ id: requestIdSchema, action: import_zod.z.literal("help") }).strict(),
  import_zod.z.object({ id: requestIdSchema, action: import_zod.z.literal("start") }).strict(),
  import_zod.z.object({ id: requestIdSchema, action: import_zod.z.literal("prepare") }).strict(),
  import_zod.z.object({ id: requestIdSchema, action: import_zod.z.literal("status") }).strict(),
  import_zod.z.object({ id: requestIdSchema, action: import_zod.z.literal("tools") }).strict(),
  import_zod.z.object({
    id: requestIdSchema,
    action: import_zod.z.literal("describe"),
    tools: import_zod.z.array(import_zod.z.string().min(1)).min(1)
  }).strict(),
  import_zod.z.object({
    id: requestIdSchema,
    action: import_zod.z.literal("call"),
    tool: import_zod.z.string().min(1),
    arguments: argumentsSchema
  }).strict(),
  import_zod.z.object({
    id: requestIdSchema,
    action: import_zod.z.literal("export"),
    nodeId: import_zod.z.string().min(1),
    format: import_zod.z.enum(["PNG", "JPG", "SVG", "PDF"]).default("PNG"),
    scale: import_zod.z.number().positive().default(0.5),
    outputPath: import_zod.z.string().min(1).optional()
  }).strict(),
  import_zod.z.object({ id: requestIdSchema, action: import_zod.z.literal("end") }).strict()
]);
var RemoteProtocolError = class extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
    this.name = "RemoteProtocolError";
  }
  code;
  details;
};
function parseRemoteCommand(line) {
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new RemoteProtocolError("invalid_json", "Input must be valid JSON.");
  }
  const result = commandSchema.safeParse(parsed);
  if (!result.success) {
    throw new RemoteProtocolError(
      "invalid_command",
      "Input does not match the Remote Figma client protocol.",
      result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message
      }))
    );
  }
  return result.data;
}
function validateRequiredArguments(tool, args) {
  const required = tool.inputSchema.required ?? [];
  return required.filter(
    (name) => !Object.prototype.hasOwnProperty.call(args, name)
  );
}
function formatRemoteResponse(response) {
  return `${JSON.stringify(response)}
`;
}

// src/remote-client/session.ts
var import_client = require("@modelcontextprotocol/sdk/client/index.js");
var import_stdio = require("@modelcontextprotocol/sdk/client/stdio.js");
var import_promises = require("fs/promises");
var import_node_path = require("path");
var RemoteSessionError = class extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
    this.name = "RemoteSessionError";
  }
  code;
  details;
};
function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}
async function waitForProcessExit(pid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) return true;
    await new Promise((resolveWait) => setTimeout(resolveWait, 50));
  }
  return !isProcessAlive(pid);
}
var SdkMcpSessionAdapter = class {
  constructor(root) {
    this.root = root;
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        (entry) => typeof entry[1] === "string"
      )
    );
    this.transport = new import_stdio.StdioClientTransport({
      command: "bun",
      args: ["run", "dist/server.js"],
      cwd: root,
      env,
      stderr: "pipe"
    });
    this.transport.stderr?.on("data", (chunk) => process.stderr.write(chunk));
  }
  root;
  transport;
  client = new import_client.Client({
    name: "lazy-figma-remote-client",
    version: "1.0.0"
  });
  closed = false;
  closeResult = null;
  get pid() {
    return this.closed ? null : this.transport.pid;
  }
  async connect() {
    await this.client.connect(this.transport);
  }
  async listTools() {
    const result = await this.client.listTools();
    return result.tools;
  }
  async callTool(name, args) {
    return await this.client.callTool({
      name,
      arguments: args
    });
  }
  async close() {
    if (this.closeResult) return this.closeResult;
    const serverPid = this.transport.pid;
    await this.client.close();
    let childClosed = serverPid === null ? true : await waitForProcessExit(serverPid, 1e3);
    if (!childClosed && serverPid !== null) {
      try {
        process.kill(serverPid, "SIGTERM");
      } catch {
      }
      childClosed = await waitForProcessExit(serverPid, 1e3);
    }
    if (!childClosed && serverPid !== null) {
      try {
        process.kill(serverPid, "SIGKILL");
      } catch {
      }
      childClosed = await waitForProcessExit(serverPid, 1e3);
    }
    this.closed = true;
    this.closeResult = { childClosed, serverPid };
    return this.closeResult;
  }
};
function tryParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return void 0;
  }
}
function extractNodeIds(texts) {
  const ids = /* @__PURE__ */ new Set();
  for (const text of texts) {
    for (const match of text.matchAll(/\bID:\s*([A-Za-z0-9:_-]+)/g)) {
      ids.add(match[1]);
    }
  }
  return [...ids];
}
function normalizeToolResult(result) {
  const content = Array.isArray(result.content) ? result.content : [];
  const texts = content.filter((item) => item.type === "text" && typeof item.text === "string").map((item) => item.text);
  const safeContent = content.map((item) => {
    if (item.type !== "image" || typeof item.data !== "string") return item;
    return {
      type: "image",
      mimeType: item.mimeType,
      byteLength: Buffer.from(item.data, "base64").byteLength,
      dataOmitted: true
    };
  });
  const parsedText = texts.length === 1 ? tryParseJson(texts[0]) : void 0;
  return {
    isError: result.isError === true,
    text: texts,
    data: result.structuredContent ?? parsedText,
    nodeIds: extractNodeIds(texts),
    content: safeContent
  };
}
var RemoteFigmaSession = class {
  root;
  adapterFactory;
  adapter = null;
  catalog = /* @__PURE__ */ new Map();
  state = "idle";
  closeResult = null;
  queue = Promise.resolve();
  constructor(options) {
    this.root = (0, import_node_path.resolve)(options.root);
    this.adapterFactory = options.adapterFactory ?? (() => new SdkMcpSessionAdapter(this.root));
  }
  enqueue(operation) {
    const run = this.queue.then(operation, operation);
    this.queue = run.then(
      () => void 0,
      () => void 0
    );
    return run;
  }
  requireActive() {
    if (this.state !== "active" || !this.adapter) {
      throw new RemoteSessionError(
        this.state === "ended" ? "session_ended" : "session_not_started",
        this.state === "ended" ? "This Remote Figma session has already ended." : "Start the Remote Figma session before using MCP tools."
      );
    }
    return this.adapter;
  }
  getTool(name) {
    const tool = this.catalog.get(name);
    if (!tool) {
      throw new RemoteSessionError(
        "unknown_tool",
        `Unknown MCP tool: ${name}. Use tools or describe instead of guessing.`,
        { tool: name }
      );
    }
    return tool;
  }
  async callInternal(name, args) {
    const adapter = this.requireActive();
    const tool = this.getTool(name);
    const missing = validateRequiredArguments(tool, args);
    if (missing.length > 0) {
      throw new RemoteSessionError(
        "invalid_arguments",
        `Missing required arguments for ${name}: ${missing.join(", ")}`,
        { tool: name, missing }
      );
    }
    return normalizeToolResult(await adapter.callTool(name, args));
  }
  start() {
    return this.enqueue(async () => {
      if (this.state === "active" && this.adapter) {
        return {
          state: "active",
          alreadyStarted: true,
          serverPid: this.adapter.pid,
          toolCount: this.catalog.size
        };
      }
      if (this.state === "ended") {
        throw new RemoteSessionError(
          "session_ended",
          "Start a new Remote process for a new Figma session."
        );
      }
      const adapter = this.adapterFactory();
      this.adapter = adapter;
      try {
        await adapter.connect();
        const tools = await adapter.listTools();
        this.catalog = new Map(tools.map((tool) => [tool.name, tool]));
        this.state = "active";
        const prepare = await this.callInternal("prepare_figma", {});
        return {
          state: "active",
          alreadyStarted: false,
          serverPid: adapter.pid,
          toolCount: tools.length,
          prepare
        };
      } catch (error) {
        this.catalog.clear();
        this.state = "idle";
        this.adapter = null;
        await adapter.close().catch(() => void 0);
        throw error;
      }
    });
  }
  prepare() {
    return this.enqueue(() => this.callInternal("prepare_figma", {}));
  }
  status() {
    return this.enqueue(async () => {
      if (this.state !== "active" || !this.adapter) {
        return { state: this.state, serverPid: null, relay: null };
      }
      const relay = this.catalog.has("get_relay_status") ? await this.callInternal("get_relay_status", {}) : null;
      return {
        state: this.state,
        serverPid: this.adapter.pid,
        toolCount: this.catalog.size,
        relay
      };
    });
  }
  tools() {
    return this.enqueue(async () => {
      this.requireActive();
      return [...this.catalog.values()];
    });
  }
  describe(names) {
    return this.enqueue(async () => {
      this.requireActive();
      return names.map((name) => this.getTool(name));
    });
  }
  call(name, args) {
    return this.enqueue(async () => {
      if (name === "export_node_as_image") {
        throw new RemoteSessionError(
          "use_export_action",
          "Use the export action so image base64 is written to a file instead of stdout."
        );
      }
      return this.callInternal(name, args);
    });
  }
  exportNode(options) {
    return this.enqueue(async () => {
      this.requireActive();
      this.getTool("export_node_as_image");
      const format = options.format ?? "PNG";
      const scale = options.scale ?? 0.5;
      const extension = format.toLowerCase() === "jpg" ? "jpg" : format.toLowerCase();
      const safeNodeId = options.nodeId.replace(/[^A-Za-z0-9_-]/g, "_");
      const requestedPath = options.outputPath ?? `.remote-temp/figma/${safeNodeId}-${Date.now()}.${extension}`;
      const target = (0, import_node_path.resolve)(this.root, requestedPath);
      const relativePath = (0, import_node_path.relative)(this.root, target);
      if (relativePath === "" || relativePath.startsWith("..") || (0, import_node_path.isAbsolute)(relativePath)) {
        throw new RemoteSessionError(
          "path_outside_workspace",
          "Export path must stay inside the repository workspace.",
          { outputPath: requestedPath }
        );
      }
      const adapter = this.requireActive();
      const result = await adapter.callTool("export_node_as_image", {
        nodeId: options.nodeId,
        format,
        scale
      });
      const image = result.content?.find(
        (item) => item.type === "image" && typeof item.data === "string"
      );
      if (!image || typeof image.data !== "string") {
        throw new RemoteSessionError(
          "export_failed",
          "export_node_as_image returned no image data.",
          normalizeToolResult(result)
        );
      }
      const bytes = Buffer.from(image.data, "base64");
      await (0, import_promises.mkdir)((0, import_node_path.dirname)(target), { recursive: true });
      await (0, import_promises.writeFile)(target, bytes);
      return {
        nodeId: options.nodeId,
        format,
        scale,
        mimeType: typeof image.mimeType === "string" ? image.mimeType : "application/octet-stream",
        byteLength: bytes.byteLength,
        path: target,
        relativePath: relativePath.replaceAll("\\", "/"),
        visualInspectionPerformed: false
      };
    });
  }
  end() {
    return this.enqueue(async () => {
      if (this.state === "ended") {
        return {
          state: "ended",
          alreadyEnded: true,
          childClosed: this.closeResult?.childClosed ?? true,
          serverPid: this.closeResult?.serverPid ?? null
        };
      }
      if (this.state === "idle" || !this.adapter) {
        this.state = "ended";
        this.closeResult = { childClosed: true, serverPid: null };
        return {
          state: "ended",
          alreadyEnded: false,
          ...this.closeResult
        };
      }
      const adapter = this.adapter;
      this.closeResult = await adapter.close();
      this.adapter = null;
      this.catalog.clear();
      this.state = "ended";
      return {
        state: "ended",
        alreadyEnded: false,
        ...this.closeResult
      };
    });
  }
};

// src/remote-client/main.ts
var PROTOCOL_VERSION = 1;
function findRepositoryRoot(start) {
  let current = (0, import_node_path2.resolve)(start);
  while (true) {
    const packagePath = (0, import_node_path2.join)(current, "package.json");
    if ((0, import_node_fs.existsSync)(packagePath)) {
      try {
        const packageJson = JSON.parse((0, import_node_fs.readFileSync)(packagePath, "utf8"));
        if (packageJson.name === "lazy-figma-mcp") return current;
      } catch {
      }
    }
    const parent = (0, import_node_path2.dirname)(current);
    if (parent === current) {
      throw new Error("Could not locate the lazy-figma-mcp repository root.");
    }
    current = parent;
  }
}
function extractRequestId(line) {
  try {
    const parsed = JSON.parse(line);
    return typeof parsed?.id === "string" || typeof parsed?.id === "number" ? parsed.id : null;
  } catch {
    return null;
  }
}
function errorResponse(id, action, error) {
  if (error instanceof RemoteProtocolError || error instanceof RemoteSessionError) {
    return {
      id,
      ok: false,
      action,
      error: {
        code: error.code,
        message: error.message,
        details: error.details
      }
    };
  }
  return {
    id,
    ok: false,
    action,
    error: {
      code: "internal_error",
      message: error instanceof Error ? error.message : String(error)
    }
  };
}
async function writeResponse(response) {
  const line = formatRemoteResponse(response);
  await new Promise((resolveWrite, rejectWrite) => {
    process.stdout.write(line, (error) => {
      if (error) rejectWrite(error);
      else resolveWrite();
    });
  });
}
function helpResult() {
  return {
    protocolVersion: PROTOCOL_VERSION,
    input: "One JSON object per line. Every command requires id and action.",
    actions: [
      "help",
      "start",
      "prepare",
      "status",
      "tools",
      "describe",
      "call",
      "export",
      "end"
    ],
    examples: {
      start: { id: "start-1", action: "start" },
      describe: {
        id: "describe-1",
        action: "describe",
        tools: ["get_document_info", "create_frame"]
      },
      call: {
        id: "call-1",
        action: "call",
        tool: "get_document_info",
        arguments: {}
      },
      export: {
        id: "export-1",
        action: "export",
        nodeId: "1:2",
        format: "PNG",
        scale: 0.5
      },
      end: { id: "end-1", action: "end" }
    }
  };
}
async function executeCommand(session, command) {
  switch (command.action) {
    case "help":
      return helpResult();
    case "start":
      return await session.start();
    case "prepare":
      return await session.prepare();
    case "status":
      return await session.status();
    case "tools":
      return (await session.tools()).map((tool) => ({
        name: tool.name,
        description: tool.description,
        required: tool.inputSchema.required ?? [],
        annotations: tool.annotations
      }));
    case "describe":
      return await session.describe(command.tools);
    case "call":
      return await session.call(command.tool, command.arguments);
    case "export":
      return await session.exportNode({
        nodeId: command.nodeId,
        format: command.format,
        scale: command.scale,
        outputPath: command.outputPath
      });
    case "end":
      return await session.end();
  }
}
async function main() {
  const entryPath = process.argv[1];
  const searchStart = entryPath ? (0, import_node_path2.dirname)((0, import_node_path2.resolve)(entryPath)) : process.cwd();
  const root = findRepositoryRoot(searchStart);
  const session = new RemoteFigmaSession({ root });
  let ended = false;
  let cleanupStarted = false;
  const cleanup = async () => {
    if (cleanupStarted) return;
    cleanupStarted = true;
    await session.end().catch((error) => {
      process.stderr.write(
        `[remote-figma-client] cleanup failed: ${error instanceof Error ? error.message : String(error)}
`
      );
    });
  };
  process.once("SIGINT", () => {
    void cleanup().finally(() => process.exit(0));
  });
  process.once("SIGTERM", () => {
    void cleanup().finally(() => process.exit(0));
  });
  await writeResponse({
    id: null,
    ok: true,
    action: "ready",
    result: {
      protocolVersion: PROTOCOL_VERSION,
      state: "idle",
      repositoryRoot: root
    }
  });
  const lines = (0, import_node_readline.createInterface)({
    input: process.stdin,
    crlfDelay: Infinity
  });
  try {
    for await (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      let command;
      const fallbackId = extractRequestId(line);
      try {
        command = parseRemoteCommand(line);
        const result = await executeCommand(session, command);
        await writeResponse({
          id: command.id,
          ok: true,
          action: command.action,
          result
        });
        if (command.action === "end") {
          ended = true;
          break;
        }
      } catch (error) {
        await writeResponse(
          errorResponse(
            command?.id ?? fallbackId,
            command?.action,
            error
          )
        );
      }
    }
  } finally {
    if (!ended) await cleanup();
    lines.close();
  }
}
main().catch(async (error) => {
  await writeResponse(errorResponse(null, "startup", error)).catch(() => void 0);
  process.exitCode = 1;
});
//# sourceMappingURL=remote-figma-client.cjs.map