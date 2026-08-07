// src/remote-client/main.ts
var import_node_fs = require("fs");
var import_node_path2 = require("path");
var import_node_readline = require("readline");

// src/remote-client/protocol.ts
var import_zod = require("zod");
var requestIdSchema = import_zod.z.union([import_zod.z.string().min(1), import_zod.z.number().finite()]);
var argumentsSchema = import_zod.z.record(import_zod.z.string(), import_zod.z.unknown()).default({});
var responseModeSchema = import_zod.z.enum(["final", "events"]);
var superRefSchema = import_zod.z.object({ $ref: import_zod.z.string().min(1) }).strict();
var withResponseMode = {
  responseMode: responseModeSchema.optional()
};
var sequenceStepSchema = import_zod.z.object({
  id: import_zod.z.string().min(1),
  tool: import_zod.z.string().min(1),
  arguments: argumentsSchema
}).strict();
var sequenceStepsSchema = import_zod.z.array(sequenceStepSchema).min(1).superRefine((steps, ctx) => {
  const seen = /* @__PURE__ */ new Set();
  steps.forEach((step, index) => {
    if (seen.has(step.id)) {
      ctx.addIssue({
        code: import_zod.z.ZodIssueCode.custom,
        path: [index, "id"],
        message: `Duplicate sequence step id: ${step.id}`
      });
    }
    seen.add(step.id);
  });
});
var sequenceCommandSchema = import_zod.z.object({
  id: requestIdSchema,
  action: import_zod.z.literal("sequence"),
  steps: sequenceStepsSchema,
  ...withResponseMode
}).strict();
var commandSchema = import_zod.z.discriminatedUnion("action", [
  import_zod.z.object({ id: requestIdSchema, action: import_zod.z.literal("help") }).strict(),
  import_zod.z.object({ id: requestIdSchema, action: import_zod.z.literal("start"), ...withResponseMode }).strict(),
  import_zod.z.object({ id: requestIdSchema, action: import_zod.z.literal("prepare"), ...withResponseMode }).strict(),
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
    arguments: argumentsSchema,
    ...withResponseMode
  }).strict(),
  import_zod.z.object({
    id: requestIdSchema,
    action: import_zod.z.literal("export"),
    nodeId: import_zod.z.string().min(1),
    format: import_zod.z.enum(["PNG", "JPG", "SVG", "PDF"]).default("PNG"),
    scale: import_zod.z.number().positive().default(0.5),
    outputPath: import_zod.z.string().min(1).optional(),
    ...withResponseMode
  }).strict(),
  sequenceCommandSchema,
  import_zod.z.object({
    id: requestIdSchema,
    action: import_zod.z.literal("request_status"),
    requestId: requestIdSchema
  }).strict(),
  import_zod.z.object({ id: requestIdSchema, action: import_zod.z.literal("end"), ...withResponseMode }).strict()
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

// src/remote-client/request-registry.ts
var import_node_crypto = require("crypto");
function canonicalizeJson(value) {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new RemoteProtocolError(
        "invalid_request_payload",
        "Request payload must contain only finite JSON values."
      );
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new RemoteProtocolError(
        "invalid_request_payload",
        "Request payload must contain only plain JSON objects."
      );
    }
    const object = value;
    const keys = Object.keys(object).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalizeJson(object[key])}`).join(",")}}`;
  }
  throw new RemoteProtocolError(
    "invalid_request_payload",
    "Request payload must contain only JSON values."
  );
}
function fingerprintRequestPayload(payload) {
  return (0, import_node_crypto.createHash)("sha256").update(canonicalizeJson(payload)).digest("hex");
}
var terminalStates = /* @__PURE__ */ new Set([
  "succeeded",
  "failed",
  "completion_unknown"
]);
var RequestRegistry = class {
  records = /* @__PURE__ */ new Map();
  register(id, payload) {
    const fingerprint = fingerprintRequestPayload(payload);
    const existing = this.records.get(id);
    if (existing) {
      return {
        kind: existing.fingerprint === fingerprint ? "duplicate" : "conflict",
        record: existing
      };
    }
    const record = {
      id,
      fingerprint,
      payload,
      state: "queued",
      createdAt: Date.now()
    };
    this.records.set(id, record);
    return { kind: "new", record };
  }
  get(id) {
    return this.records.get(id);
  }
  markRunning(id) {
    const record = this.require(id);
    if (record.state !== "queued") {
      throw new RemoteProtocolError(
        "invalid_request_state",
        `Request ${String(id)} cannot enter running from ${record.state}.`
      );
    }
    record.state = "running";
    record.startedAt = Date.now();
    return record;
  }
  markSucceeded(id, result, timing) {
    const record = this.requireMutable(id);
    record.state = "succeeded";
    record.result = result;
    record.timing = timing;
    record.completedAt = Date.now();
    return record;
  }
  markFailed(id, error, timing) {
    const record = this.requireMutable(id);
    record.state = "failed";
    record.error = error;
    record.timing = timing;
    record.completedAt = Date.now();
    return record;
  }
  markCompletionUnknown(id, error, timing) {
    const record = this.requireMutable(id);
    record.state = "completion_unknown";
    record.error = error;
    record.timing = timing;
    record.completedAt = Date.now();
    return record;
  }
  require(id) {
    const record = this.records.get(id);
    if (!record) {
      throw new RemoteProtocolError(
        "unknown_request",
        `Unknown request id: ${String(id)}`
      );
    }
    return record;
  }
  requireMutable(id) {
    const record = this.require(id);
    if (terminalStates.has(record.state)) {
      throw new RemoteProtocolError(
        "invalid_request_state",
        `Request ${String(id)} is already terminal: ${record.state}.`
      );
    }
    return record;
  }
};

// src/remote-client/sequence.ts
var forbiddenSegments = /* @__PURE__ */ new Set(["__proto__", "prototype", "constructor"]);
function invalidReference(reference) {
  throw new RemoteProtocolError(
    "invalid_step_reference",
    `invalid_step_reference: ${reference}`,
    { reference }
  );
}
function resolveReference(reference, results) {
  const segments = reference.split(".");
  if (segments.length < 2 || segments.some((segment) => segment.length === 0)) {
    return invalidReference(reference);
  }
  if (segments.some((segment) => forbiddenSegments.has(segment))) {
    return invalidReference(reference);
  }
  let current = results.get(segments[0]);
  if (!results.has(segments[0])) return invalidReference(reference);
  for (const segment of segments.slice(1)) {
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return invalidReference(reference);
      const index = Number(segment);
      if (!Number.isSafeInteger(index) || index < 0 || index >= current.length) {
        return invalidReference(reference);
      }
      current = current[index];
      continue;
    }
    if (current !== null && typeof current === "object") {
      if (!Object.prototype.hasOwnProperty.call(current, segment)) {
        return invalidReference(reference);
      }
      current = current[segment];
      continue;
    }
    return invalidReference(reference);
  }
  return current;
}
function resolveStepReferences(value, results) {
  if (Array.isArray(value)) {
    return value.map((item) => resolveStepReferences(item, results));
  }
  if (value === null || typeof value !== "object") return value;
  const object = value;
  if (Object.prototype.hasOwnProperty.call(object, "$ref")) {
    if (Object.keys(object).length !== 1 || typeof object.$ref !== "string") {
      return invalidReference(String(object.$ref));
    }
    return resolveReference(object.$ref, results);
  }
  return Object.fromEntries(
    Object.entries(object).map(([key, item]) => [
      key,
      resolveStepReferences(item, results)
    ])
  );
}
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}
async function executeSequence(command, callTool, completedStepResults = /* @__PURE__ */ new Map()) {
  const resultsByStep = /* @__PURE__ */ new Map();
  const completedSteps = [];
  for (let index = 0; index < command.steps.length; index += 1) {
    const step = command.steps[index];
    const operationId = `${String(command.id)}/${step.id}`;
    const cached = completedStepResults.get(operationId);
    if (completedStepResults.has(operationId)) {
      resultsByStep.set(step.id, cached);
      completedSteps.push({ id: step.id, result: cached });
      continue;
    }
    let resolvedArguments;
    try {
      resolvedArguments = resolveStepReferences(
        step.arguments,
        resultsByStep
      );
    } catch (error) {
      return {
        state: "partial_failure",
        completedSteps,
        failedStep: step.id,
        unstartedSteps: command.steps.slice(index + 1).map((item) => item.id),
        error: { message: errorMessage(error) }
      };
    }
    try {
      const result = await callTool(step.tool, resolvedArguments, operationId);
      completedStepResults.set(operationId, result);
      resultsByStep.set(step.id, result);
      completedSteps.push({ id: step.id, result });
    } catch (error) {
      return {
        state: "partial_failure",
        completedSteps,
        failedStep: step.id,
        unstartedSteps: command.steps.slice(index + 1).map((item) => item.id),
        error: { message: errorMessage(error) }
      };
    }
  }
  return {
    state: "succeeded",
    completedSteps,
    unstartedSteps: []
  };
}

// src/remote-client/session.ts
var import_client = require("@modelcontextprotocol/sdk/client/index.js");
var import_stdio = require("@modelcontextprotocol/sdk/client/stdio.js");
var import_promises = require("fs/promises");
var import_node_path = require("path");
var import_node_util = require("util");

// src/remote-client/operation-policy.ts
var readOnlyTools = /* @__PURE__ */ new Set([
  "get_document_info",
  "get_page_info",
  "get_selection",
  "read_my_design",
  "get_node_info",
  "get_nodes_info",
  "get_styles",
  "get_local_components",
  "get_annotations",
  "get_instance_overrides",
  "scan_text_nodes",
  "scan_nodes_by_types",
  "get_reactions",
  "get_relay_status",
  "export_node_as_image"
]);
var longRunningTools = /* @__PURE__ */ new Set([
  "get_local_components",
  "scan_text_nodes",
  "scan_nodes_by_types",
  "get_reactions",
  "set_multiple_annotations",
  "set_multiple_text_contents"
]);
var STANDARD_POLICY = {
  timeoutMs: 4e4,
  resetTimeoutOnProgress: false
};
var LONG_RUNNING_POLICY = {
  timeoutMs: 6e4,
  resetTimeoutOnProgress: true,
  maxTotalTimeoutMs: 18e4
};
var EXPORT_POLICY = {
  timeoutMs: 12e4,
  resetTimeoutOnProgress: false
};
function isReadOnlyTool(toolName) {
  return readOnlyTools.has(toolName);
}
function getMcpCallPolicy(toolName, mode) {
  if (mode === "export") return { ...EXPORT_POLICY };
  return longRunningTools.has(toolName) ? { ...LONG_RUNNING_POLICY } : { ...STANDARD_POLICY };
}

// src/remote-operation.ts
var REMOTE_OPERATION_META_KEY = "io.lazyfigma/operation-id";
function normalizeRemoteOperationId(value) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : void 0;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return void 0;
}

// src/remote-client/session.ts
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
function classifyDispatchedFailure(toolName, error) {
  if (error instanceof RemoteSessionError) return error;
  const cause = error instanceof Error ? error.message : String(error);
  if (isReadOnlyTool(toolName)) {
    return new RemoteSessionError(
      "transport_error",
      `MCP transport failed while waiting for ${toolName}: ${cause}`,
      { tool: toolName, cause, dispatched: true }
    );
  }
  return new RemoteSessionError(
    "completion_unknown",
    `Figma mutation completion is unknown for ${toolName}: ${cause}`,
    { tool: toolName, cause, dispatched: true }
  );
}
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
function buildMcpToolRequest(name, args, operationId) {
  const normalizedOperationId = normalizeRemoteOperationId(operationId);
  return {
    name,
    arguments: args,
    ...normalizedOperationId ? { _meta: { [REMOTE_OPERATION_META_KEY]: normalizedOperationId } } : {}
  };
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
  async callTool(name, args, options) {
    const policy = options?.policy ?? getMcpCallPolicy(name, "tool");
    return await this.client.callTool(
      buildMcpToolRequest(name, args, options?.operationId),
      void 0,
      {
        timeout: policy.timeoutMs,
        resetTimeoutOnProgress: policy.resetTimeoutOnProgress,
        ...policy.maxTotalTimeoutMs !== void 0 ? { maxTotalTimeout: policy.maxTotalTimeoutMs } : {},
        ...options?.onProgress ? {
          onprogress: (progress) => options.onProgress?.({
            progress: progress.progress,
            total: progress.total,
            message: progress.message
          })
        } : {}
      }
    );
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
  const originalTexts = content.filter((item) => item.type === "text" && typeof item.text === "string").map((item) => item.text);
  const parsedSingleText = originalTexts.length === 1 ? tryParseJson(originalTexts[0]) : void 0;
  const data = result.structuredContent ?? parsedSingleText;
  const shouldDropText = (text) => {
    if (data === void 0) return false;
    const parsed = tryParseJson(text);
    return parsed !== void 0 && (0, import_node_util.isDeepStrictEqual)(parsed, data);
  };
  const texts = originalTexts.filter((text) => !shouldDropText(text));
  const safeContent = content.flatMap((item) => {
    if (item.type === "text" && typeof item.text === "string") {
      return shouldDropText(item.text) ? [] : [item];
    }
    if (item.type === "image" && typeof item.data === "string") {
      return [
        {
          type: "image",
          mimeType: item.mimeType,
          byteLength: Buffer.from(item.data, "base64").byteLength,
          dataOmitted: true
        }
      ];
    }
    return [item];
  });
  return {
    isError: result.isError === true,
    text: texts,
    data,
    nodeIds: extractNodeIds(originalTexts),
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
  async callInternal(name, args, executionOptions = {}, mode = "tool") {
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
    let rawResult;
    try {
      rawResult = await adapter.callTool(name, args, {
        policy: getMcpCallPolicy(name, mode),
        onProgress: executionOptions.onProgress,
        operationId: normalizeRemoteOperationId(executionOptions.operationId)
      });
    } catch (error) {
      throw classifyDispatchedFailure(name, error);
    }
    const normalized = normalizeToolResult(rawResult);
    if (normalized.isError) {
      throw new RemoteSessionError(
        "tool_error",
        normalized.text[0] ?? `MCP tool ${name} failed.`,
        normalized
      );
    }
    return normalized;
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
  call(name, args, executionOptions = {}) {
    return this.enqueue(async () => {
      if (name === "export_node_as_image") {
        throw new RemoteSessionError(
          "use_export_action",
          "Use the export action so image base64 is written to a file instead of stdout."
        );
      }
      return this.callInternal(name, args, executionOptions);
    });
  }
  exportNode(options, executionOptions = {}) {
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
      let result;
      try {
        result = await adapter.callTool(
          "export_node_as_image",
          {
            nodeId: options.nodeId,
            format,
            scale
          },
          {
            policy: getMcpCallPolicy("export_node_as_image", "export"),
            onProgress: executionOptions.onProgress,
            operationId: normalizeRemoteOperationId(executionOptions.operationId)
          }
        );
      } catch (error) {
        throw classifyDispatchedFailure("export_node_as_image", error);
      }
      const normalized = normalizeToolResult(result);
      if (normalized.isError) {
        throw new RemoteSessionError(
          "tool_error",
          normalized.text[0] ?? "export_node_as_image failed.",
          normalized
        );
      }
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

// src/remote-client/broker.ts
var PROTOCOL_VERSION = 2;
function responseMode(command) {
  return "responseMode" in command && command.responseMode === "events" ? "events" : "final";
}
function logicalPayload(command) {
  const { id: _id, ...rest } = command;
  if ("responseMode" in rest) {
    const { responseMode: _responseMode, ...logical } = rest;
    return logical;
  }
  return rest;
}
function toErrorPayload(error) {
  if (error instanceof RemoteProtocolError || error instanceof RemoteSessionError) {
    return {
      code: error.code,
      message: error.message,
      details: error.details
    };
  }
  return {
    code: "internal_error",
    message: error instanceof Error ? error.message : String(error)
  };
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
      "sequence",
      "request_status",
      "end"
    ]
  };
}
function statusResult(record) {
  return {
    requestId: record.id,
    state: record.state,
    createdAt: record.createdAt,
    startedAt: record.startedAt,
    completedAt: record.completedAt,
    result: record.result,
    error: record.error,
    timing: record.timing
  };
}
var RemoteCommandBroker = class {
  session;
  registry;
  writeResponse;
  sequenceStepResults = /* @__PURE__ */ new Map();
  executionTail = Promise.resolve();
  closing = false;
  sessionEnded = false;
  constructor(options) {
    this.session = options.session;
    this.registry = options.registry ?? new RequestRegistry();
    this.writeResponse = options.writeResponse;
  }
  async accept(command) {
    if (command.action === "request_status") {
      await this.respondWithRequestStatus(command.id, command.requestId);
      return;
    }
    if (this.closing) {
      await this.writeResponse({
        id: command.id,
        ok: false,
        action: command.action,
        error: {
          code: "client_closing",
          message: "The Remote Figma client is closing and cannot accept new work."
        }
      });
      return;
    }
    const registration = this.registry.register(command.id, logicalPayload(command));
    if (registration.kind === "conflict") {
      await this.writeResponse({
        id: command.id,
        ok: false,
        action: command.action,
        event: responseMode(command) === "events" ? "completed" : void 0,
        state: "failed",
        error: {
          code: "request_id_conflict",
          message: `Request id ${String(command.id)} was reused with a different payload.`
        }
      });
      return;
    }
    if (registration.kind === "duplicate") {
      await this.respondToDuplicate(command, registration.record);
      return;
    }
    if (responseMode(command) === "events") {
      await this.writeResponse({
        id: command.id,
        ok: true,
        action: command.action,
        event: "accepted",
        state: "queued"
      });
    }
    this.executionTail = this.executionTail.then(
      () => this.executeRegistered(command),
      () => this.executeRegistered(command)
    );
  }
  async drainAndClose() {
    this.closing = true;
    await this.executionTail;
    if (!this.sessionEnded) {
      await this.session.end();
      this.sessionEnded = true;
    }
  }
  async respondWithRequestStatus(responseId, requestId) {
    const record = this.registry.get(requestId);
    if (!record) {
      await this.writeResponse({
        id: responseId,
        ok: false,
        action: "request_status",
        event: "status",
        error: {
          code: "unknown_request",
          message: `Unknown request id: ${String(requestId)}`
        }
      });
      return;
    }
    await this.writeResponse({
      id: responseId,
      ok: true,
      action: "request_status",
      event: "status",
      result: statusResult(record)
    });
  }
  async respondToDuplicate(command, record) {
    const eventMode = responseMode(command) === "events";
    if (record.state === "succeeded") {
      await this.writeResponse({
        id: command.id,
        ok: true,
        action: command.action,
        event: eventMode ? "completed" : void 0,
        state: record.state,
        result: record.result,
        timing: record.timing
      });
      return;
    }
    if (record.state === "failed" || record.state === "completion_unknown") {
      await this.writeResponse({
        id: command.id,
        ok: false,
        action: command.action,
        event: eventMode ? "completed" : void 0,
        state: record.state,
        error: record.error,
        timing: record.timing
      });
      return;
    }
    await this.writeResponse({
      id: command.id,
      ok: true,
      action: command.action,
      event: eventMode ? "status" : void 0,
      state: record.state,
      result: statusResult(record)
    });
  }
  async executeRegistered(command) {
    const eventMode = responseMode(command) === "events";
    const record = this.registry.markRunning(command.id);
    const startedAt = record.startedAt ?? Date.now();
    let progressTail = Promise.resolve();
    const onProgress = eventMode ? (progress) => {
      progressTail = progressTail.then(
        () => this.writeResponse({
          id: command.id,
          ok: true,
          action: command.action,
          event: "progress",
          state: "running",
          result: progress
        })
      );
    } : void 0;
    if (eventMode) {
      await this.writeResponse({
        id: command.id,
        ok: true,
        action: command.action,
        event: "running",
        state: "running"
      });
    }
    const executionStartedAt = Date.now();
    try {
      const result = await this.executeCommand(command, onProgress);
      await progressTail;
      const completedAt = Date.now();
      const timing = {
        queueWaitMs: Math.max(0, startedAt - record.createdAt),
        mcpElapsedMs: Math.max(0, completedAt - executionStartedAt),
        totalElapsedMs: Math.max(0, completedAt - record.createdAt)
      };
      this.registry.markSucceeded(command.id, result, timing);
      await this.writeResponse({
        id: command.id,
        ok: true,
        action: command.action,
        event: eventMode ? "completed" : void 0,
        state: eventMode ? "succeeded" : void 0,
        timing,
        result
      });
    } catch (error) {
      await progressTail;
      const completedAt = Date.now();
      const timing = {
        queueWaitMs: Math.max(0, startedAt - record.createdAt),
        mcpElapsedMs: Math.max(0, completedAt - executionStartedAt),
        totalElapsedMs: Math.max(0, completedAt - record.createdAt)
      };
      const payload = toErrorPayload(error);
      const completionUnknown = payload.code === "completion_unknown";
      if (completionUnknown) {
        this.registry.markCompletionUnknown(command.id, payload, timing);
      } else {
        this.registry.markFailed(command.id, payload, timing);
      }
      await this.writeResponse({
        id: command.id,
        ok: false,
        action: command.action,
        event: eventMode ? "completed" : void 0,
        state: eventMode ? completionUnknown ? "completion_unknown" : "failed" : void 0,
        timing,
        error: payload
      });
    }
  }
  async executeCommand(command, onProgress) {
    switch (command.action) {
      case "help":
        return helpResult();
      case "start":
        return await this.session.start();
      case "prepare":
        return await this.session.prepare();
      case "status":
        return await this.session.status();
      case "tools":
        return (await this.session.tools()).map((tool) => ({
          name: tool.name,
          description: tool.description,
          required: tool.inputSchema.required ?? [],
          annotations: tool.annotations
        }));
      case "describe":
        return await this.session.describe(command.tools);
      case "call":
        return await this.session.call(command.tool, command.arguments, {
          onProgress,
          operationId: command.id
        });
      case "export":
        return await this.session.exportNode(
          {
            nodeId: command.nodeId,
            format: command.format,
            scale: command.scale,
            outputPath: command.outputPath
          },
          { onProgress, operationId: command.id }
        );
      case "sequence": {
        const result = await executeSequence(
          command,
          async (tool, args, operationId) => await this.session.call(tool, args, { onProgress, operationId }),
          this.sequenceStepResults
        );
        if (result.state === "partial_failure") {
          throw new RemoteProtocolError(
            "sequence_partial_failure",
            `Sequence failed at step ${result.failedStep ?? "unknown"}.`,
            result
          );
        }
        return result;
      }
      case "end": {
        const result = await this.session.end();
        this.sessionEnded = true;
        this.closing = true;
        return result;
      }
      case "request_status":
        throw new RemoteProtocolError(
          "internal_error",
          "request_status must be handled outside the execution queue."
        );
    }
  }
};

// src/remote-client/main.ts
var PROTOCOL_VERSION2 = 2;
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
  if (error instanceof RemoteProtocolError) {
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
async function main() {
  const entryPath = process.argv[1];
  const searchStart = entryPath ? (0, import_node_path2.dirname)((0, import_node_path2.resolve)(entryPath)) : process.cwd();
  const root = findRepositoryRoot(searchStart);
  const session = new RemoteFigmaSession({ root });
  const broker = new RemoteCommandBroker({ session, writeResponse });
  let cleanupStarted = false;
  const cleanup = async () => {
    if (cleanupStarted) return;
    cleanupStarted = true;
    await broker.drainAndClose().catch((error) => {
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
      protocolVersion: PROTOCOL_VERSION2,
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
        await broker.accept(command);
        if (command.action === "end") break;
      } catch (error) {
        await writeResponse(
          errorResponse(command?.id ?? fallbackId, command?.action, error)
        );
      }
    }
  } finally {
    lines.close();
    await cleanup();
  }
}
main().catch(async (error) => {
  await writeResponse(errorResponse(null, "startup", error)).catch(() => void 0);
  process.exitCode = 1;
});
//# sourceMappingURL=remote-figma-client.cjs.map