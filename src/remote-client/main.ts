import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import {
  RemoteProtocolError,
  formatRemoteResponse,
  parseRemoteCommand,
  type RemoteCommand,
  type RemoteResponse,
} from "./protocol";
import {
  RemoteFigmaSession,
  RemoteSessionError,
} from "./session";

const PROTOCOL_VERSION = 1;

function findRepositoryRoot(start: string): string {
  let current = resolve(start);
  while (true) {
    const packagePath = join(current, "package.json");
    if (existsSync(packagePath)) {
      try {
        const packageJson = JSON.parse(readFileSync(packagePath, "utf8"));
        if (packageJson.name === "lazy-figma-mcp") return current;
      } catch {
        // Continue searching upward when an unrelated package file is invalid.
      }
    }
    const parent = dirname(current);
    if (parent === current) {
      throw new Error("Could not locate the lazy-figma-mcp repository root.");
    }
    current = parent;
  }
}

function extractRequestId(line: string): string | number | null {
  try {
    const parsed = JSON.parse(line);
    return typeof parsed?.id === "string" || typeof parsed?.id === "number"
      ? parsed.id
      : null;
  } catch {
    return null;
  }
}

function errorResponse(
  id: string | number | null,
  action: string | undefined,
  error: unknown
): RemoteResponse {
  if (error instanceof RemoteProtocolError || error instanceof RemoteSessionError) {
    return {
      id,
      ok: false,
      action,
      error: {
        code: error.code,
        message: error.message,
        details: error.details,
      },
    };
  }

  return {
    id,
    ok: false,
    action,
    error: {
      code: "internal_error",
      message: error instanceof Error ? error.message : String(error),
    },
  };
}

async function writeResponse(response: RemoteResponse): Promise<void> {
  const line = formatRemoteResponse(response);
  await new Promise<void>((resolveWrite, rejectWrite) => {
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
      "end",
    ],
    examples: {
      start: { id: "start-1", action: "start" },
      describe: {
        id: "describe-1",
        action: "describe",
        tools: ["get_document_info", "create_frame"],
      },
      call: {
        id: "call-1",
        action: "call",
        tool: "get_document_info",
        arguments: {},
      },
      export: {
        id: "export-1",
        action: "export",
        nodeId: "1:2",
        format: "PNG",
        scale: 0.5,
      },
      end: { id: "end-1", action: "end" },
    },
  };
}

async function executeCommand(
  session: RemoteFigmaSession,
  command: RemoteCommand
): Promise<unknown> {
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
        annotations: tool.annotations,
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
        outputPath: command.outputPath,
      });
    case "end":
      return await session.end();
  }
}

async function main(): Promise<void> {
  const entryPath = process.argv[1];
  const searchStart = entryPath ? dirname(resolve(entryPath)) : process.cwd();
  const root = findRepositoryRoot(searchStart);
  const session = new RemoteFigmaSession({ root });
  let ended = false;
  let cleanupStarted = false;

  const cleanup = async (): Promise<void> => {
    if (cleanupStarted) return;
    cleanupStarted = true;
    await session.end().catch((error) => {
      process.stderr.write(
        `[remote-figma-client] cleanup failed: ${
          error instanceof Error ? error.message : String(error)
        }\n`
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
      repositoryRoot: root,
    },
  });

  const lines = createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  try {
    for await (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      let command: RemoteCommand | undefined;
      const fallbackId = extractRequestId(line);
      try {
        command = parseRemoteCommand(line);
        const result = await executeCommand(session, command);
        await writeResponse({
          id: command.id,
          ok: true,
          action: command.action,
          result,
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
  await writeResponse(errorResponse(null, "startup", error)).catch(() => undefined);
  process.exitCode = 1;
});
