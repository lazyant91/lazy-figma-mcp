import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  type ToolDescriptor,
  validateRequiredArguments,
} from "./protocol";
import {
  getMcpCallPolicy,
  isReadOnlyTool,
  type McpCallPolicy,
  type McpCallMode,
} from "./operation-policy";
import {
  REMOTE_OPERATION_META_KEY,
  normalizeRemoteOperationId,
} from "../remote-operation";

export interface McpToolResult {
  content?: Array<Record<string, unknown>>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  [key: string]: unknown;
}

export interface McpCloseResult {
  childClosed: boolean;
  serverPid: number | null;
}

export interface McpProgress {
  progress: number;
  total?: number;
  message?: string;
}

export interface McpExecutionOptions {
  policy: McpCallPolicy;
  onProgress?: (progress: McpProgress) => void;
  operationId?: string;
}

export interface SessionExecutionOptions {
  onProgress?: (progress: McpProgress) => void;
  operationId?: string | number;
}

export interface McpSessionAdapter {
  readonly pid: number | null;
  connect(): Promise<void>;
  listTools(): Promise<ToolDescriptor[]>;
  callTool(
    name: string,
    args: Record<string, unknown>,
    options?: McpExecutionOptions
  ): Promise<McpToolResult>;
  close(): Promise<McpCloseResult>;
}

export interface RemoteFigmaSessionOptions {
  root: string;
  adapterFactory?: () => McpSessionAdapter;
}

export class RemoteSessionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown
  ) {
    super(message);
    this.name = "RemoteSessionError";
  }
}

function classifyDispatchedFailure(
  toolName: string,
  error: unknown
): RemoteSessionError {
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

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function waitForProcessExit(
  pid: number,
  timeoutMs: number
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) return true;
    await new Promise((resolveWait) => setTimeout(resolveWait, 50));
  }
  return !isProcessAlive(pid);
}

export function buildMcpToolRequest(
  name: string,
  args: Record<string, unknown>,
  operationId: string | number | undefined
): {
  name: string;
  arguments: Record<string, unknown>;
  _meta?: Record<string, unknown>;
} {
  const normalizedOperationId = normalizeRemoteOperationId(operationId);
  return {
    name,
    arguments: args,
    ...(normalizedOperationId
      ? { _meta: { [REMOTE_OPERATION_META_KEY]: normalizedOperationId } }
      : {}),
  };
}

class SdkMcpSessionAdapter implements McpSessionAdapter {
  private readonly transport: StdioClientTransport;
  private readonly client = new Client({
    name: "lazy-figma-remote-client",
    version: "1.0.0",
  });
  private closed = false;
  private closeResult: McpCloseResult | null = null;

  constructor(private readonly root: string) {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string"
      )
    );
    this.transport = new StdioClientTransport({
      command: "bun",
      args: ["run", "dist/server.js"],
      cwd: root,
      env,
      stderr: "pipe",
    });
    this.transport.stderr?.on("data", (chunk) => process.stderr.write(chunk));
  }

  get pid(): number | null {
    return this.closed ? null : this.transport.pid;
  }

  async connect(): Promise<void> {
    await this.client.connect(this.transport);
  }

  async listTools(): Promise<ToolDescriptor[]> {
    const result = await this.client.listTools();
    return result.tools as ToolDescriptor[];
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    options?: McpExecutionOptions
  ): Promise<McpToolResult> {
    const policy = options?.policy ?? getMcpCallPolicy(name, "tool");
    return (await this.client.callTool(
      buildMcpToolRequest(name, args, options?.operationId),
      undefined,
      {
        timeout: policy.timeoutMs,
        resetTimeoutOnProgress: policy.resetTimeoutOnProgress,
        ...(policy.maxTotalTimeoutMs !== undefined
          ? { maxTotalTimeout: policy.maxTotalTimeoutMs }
          : {}),
        ...(options?.onProgress
          ? {
              onprogress: (progress) =>
                options.onProgress?.({
                  progress: progress.progress,
                  total: progress.total,
                  message: progress.message,
                }),
            }
          : {}),
      }
    )) as McpToolResult;
  }

  async close(): Promise<McpCloseResult> {
    if (this.closeResult) return this.closeResult;

    const serverPid = this.transport.pid;
    await this.client.close();

    let childClosed =
      serverPid === null ? true : await waitForProcessExit(serverPid, 1000);
    if (!childClosed && serverPid !== null) {
      try {
        process.kill(serverPid, "SIGTERM");
      } catch {
        // The owned child may have exited between the liveness check and signal.
      }
      childClosed = await waitForProcessExit(serverPid, 1000);
    }
    if (!childClosed && serverPid !== null) {
      try {
        process.kill(serverPid, "SIGKILL");
      } catch {
        // The owned child may have exited between the liveness check and signal.
      }
      childClosed = await waitForProcessExit(serverPid, 1000);
    }

    this.closed = true;
    this.closeResult = { childClosed, serverPid };
    return this.closeResult;
  }
}

export interface NormalizedToolResult {
  isError: boolean;
  text: string[];
  data?: unknown;
  nodeIds: string[];
  content: Array<Record<string, unknown>>;
}

function tryParseJson(text: string): unknown | undefined {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function extractNodeIds(texts: string[]): string[] {
  const ids = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(/\bID:\s*([A-Za-z0-9:_-]+)/g)) {
      ids.add(match[1]);
    }
  }
  return [...ids];
}

export function normalizeToolResult(result: McpToolResult): NormalizedToolResult {
  const content = Array.isArray(result.content) ? result.content : [];
  const originalTexts = content
    .filter((item) => item.type === "text" && typeof item.text === "string")
    .map((item) => item.text as string);
  const parsedSingleText =
    originalTexts.length === 1 ? tryParseJson(originalTexts[0]) : undefined;
  const data = result.structuredContent ?? parsedSingleText;
  const shouldDropText = (text: string): boolean => {
    if (data === undefined) return false;
    const parsed = tryParseJson(text);
    return parsed !== undefined && isDeepStrictEqual(parsed, data);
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
          dataOmitted: true,
        },
      ];
    }
    return [item];
  });

  return {
    isError: result.isError === true,
    text: texts,
    data,
    nodeIds: extractNodeIds(originalTexts),
    content: safeContent,
  };
}

export class RemoteFigmaSession {
  private readonly root: string;
  private readonly adapterFactory: () => McpSessionAdapter;
  private adapter: McpSessionAdapter | null = null;
  private catalog = new Map<string, ToolDescriptor>();
  private state: "idle" | "active" | "ended" = "idle";
  private closeResult: McpCloseResult | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(options: RemoteFigmaSessionOptions) {
    this.root = resolve(options.root);
    this.adapterFactory =
      options.adapterFactory ?? (() => new SdkMcpSessionAdapter(this.root));
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation);
    this.queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private requireActive(): McpSessionAdapter {
    if (this.state !== "active" || !this.adapter) {
      throw new RemoteSessionError(
        this.state === "ended" ? "session_ended" : "session_not_started",
        this.state === "ended"
          ? "This Remote Figma session has already ended."
          : "Start the Remote Figma session before using MCP tools."
      );
    }
    return this.adapter;
  }

  private getTool(name: string): ToolDescriptor {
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

  private async callInternal(
    name: string,
    args: Record<string, unknown>,
    executionOptions: SessionExecutionOptions = {},
    mode: McpCallMode = "tool"
  ): Promise<NormalizedToolResult> {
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
    let rawResult: McpToolResult;
    try {
      rawResult = await adapter.callTool(name, args, {
        policy: getMcpCallPolicy(name, mode),
        onProgress: executionOptions.onProgress,
        operationId: normalizeRemoteOperationId(executionOptions.operationId),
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

  start(): Promise<Record<string, unknown>> {
    return this.enqueue(async () => {
      if (this.state === "active" && this.adapter) {
        return {
          state: "active",
          alreadyStarted: true,
          serverPid: this.adapter.pid,
          toolCount: this.catalog.size,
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
          prepare,
        };
      } catch (error) {
        this.catalog.clear();
        this.state = "idle";
        this.adapter = null;
        await adapter.close().catch(() => undefined);
        throw error;
      }
    });
  }

  prepare(): Promise<NormalizedToolResult> {
    return this.enqueue(() => this.callInternal("prepare_figma", {}));
  }

  status(): Promise<Record<string, unknown>> {
    return this.enqueue(async () => {
      if (this.state !== "active" || !this.adapter) {
        return { state: this.state, serverPid: null, relay: null };
      }
      const relay = this.catalog.has("get_relay_status")
        ? await this.callInternal("get_relay_status", {})
        : null;
      return {
        state: this.state,
        serverPid: this.adapter.pid,
        toolCount: this.catalog.size,
        relay,
      };
    });
  }

  tools(): Promise<ToolDescriptor[]> {
    return this.enqueue(async () => {
      this.requireActive();
      return [...this.catalog.values()];
    });
  }

  describe(names: string[]): Promise<ToolDescriptor[]> {
    return this.enqueue(async () => {
      this.requireActive();
      return names.map((name) => this.getTool(name));
    });
  }

  call(
    name: string,
    args: Record<string, unknown>,
    executionOptions: SessionExecutionOptions = {}
  ): Promise<NormalizedToolResult> {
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

  exportNode(
    options: {
      nodeId: string;
      format?: "PNG" | "JPG" | "SVG" | "PDF";
      scale?: number;
      outputPath?: string;
    },
    executionOptions: SessionExecutionOptions = {}
  ): Promise<Record<string, unknown>> {
    return this.enqueue(async () => {
      this.requireActive();
      this.getTool("export_node_as_image");
      const format = options.format ?? "PNG";
      const scale = options.scale ?? 0.5;
      const extension = format.toLowerCase() === "jpg" ? "jpg" : format.toLowerCase();
      const safeNodeId = options.nodeId.replace(/[^A-Za-z0-9_-]/g, "_");
      const requestedPath =
        options.outputPath ??
        `.remote-temp/figma/${safeNodeId}-${Date.now()}.${extension}`;
      const target = resolve(this.root, requestedPath);
      const relativePath = relative(this.root, target);
      if (
        relativePath === "" ||
        relativePath.startsWith("..") ||
        isAbsolute(relativePath)
      ) {
        throw new RemoteSessionError(
          "path_outside_workspace",
          "Export path must stay inside the repository workspace.",
          { outputPath: requestedPath }
        );
      }

      const adapter = this.requireActive();
      let result: McpToolResult;
      try {
        result = await adapter.callTool(
          "export_node_as_image",
          {
            nodeId: options.nodeId,
            format,
            scale,
          },
          {
            policy: getMcpCallPolicy("export_node_as_image", "export"),
            onProgress: executionOptions.onProgress,
            operationId: normalizeRemoteOperationId(executionOptions.operationId),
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
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes);
      return {
        nodeId: options.nodeId,
        format,
        scale,
        mimeType:
          typeof image.mimeType === "string"
            ? image.mimeType
            : "application/octet-stream",
        byteLength: bytes.byteLength,
        path: target,
        relativePath: relativePath.replaceAll("\\", "/"),
        visualInspectionPerformed: false,
      };
    });
  }

  end(): Promise<Record<string, unknown>> {
    return this.enqueue(async () => {
      if (this.state === "ended") {
        return {
          state: "ended",
          alreadyEnded: true,
          childClosed: this.closeResult?.childClosed ?? true,
          serverPid: this.closeResult?.serverPid ?? null,
        };
      }
      if (this.state === "idle" || !this.adapter) {
        this.state = "ended";
        this.closeResult = { childClosed: true, serverPid: null };
        return {
          state: "ended",
          alreadyEnded: false,
          ...this.closeResult,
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
        ...this.closeResult,
      };
    });
  }
}
