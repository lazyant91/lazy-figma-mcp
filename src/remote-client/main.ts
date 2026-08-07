import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { RemoteCommandBroker } from "./broker";
import {
  RemoteProtocolError,
  formatRemoteResponse,
  parseRemoteCommand,
  type RemoteCommand,
  type RemoteResponse,
} from "./protocol";
import { RemoteFigmaSession } from "./session";

const PROTOCOL_VERSION = 2;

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
  if (error instanceof RemoteProtocolError) {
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

async function main(): Promise<void> {
  const entryPath = process.argv[1];
  const searchStart = entryPath ? dirname(resolve(entryPath)) : process.cwd();
  const root = findRepositoryRoot(searchStart);
  const session = new RemoteFigmaSession({ root });
  const broker = new RemoteCommandBroker({ session, writeResponse });
  let cleanupStarted = false;

  const cleanup = async (): Promise<void> => {
    if (cleanupStarted) return;
    cleanupStarted = true;
    await broker.drainAndClose().catch((error) => {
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
  await writeResponse(errorResponse(null, "startup", error)).catch(() => undefined);
  process.exitCode = 1;
});
