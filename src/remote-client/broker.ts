import {
  RemoteProtocolError,
  type RemoteCommand,
  type RemoteErrorPayload,
  type RemoteResponse,
} from "./protocol";
import { RequestRegistry, type RequestRecord } from "./request-registry";
import { executeSequence } from "./sequence";
import {
  RemoteFigmaSession,
  RemoteSessionError,
  type McpProgress,
} from "./session";

const PROTOCOL_VERSION = 2;

export interface RemoteCommandBrokerOptions {
  session: RemoteFigmaSession;
  registry?: RequestRegistry;
  writeResponse(response: RemoteResponse): Promise<void>;
}

function responseMode(command: RemoteCommand): "final" | "events" {
  return "responseMode" in command && command.responseMode === "events"
    ? "events"
    : "final";
}

function logicalPayload(command: RemoteCommand): unknown {
  const { id: _id, ...rest } = command;
  if ("responseMode" in rest) {
    const { responseMode: _responseMode, ...logical } = rest;
    return logical;
  }
  return rest;
}

function toErrorPayload(error: unknown): RemoteErrorPayload {
  if (error instanceof RemoteProtocolError || error instanceof RemoteSessionError) {
    return {
      code: error.code,
      message: error.message,
      details: error.details,
    };
  }
  return {
    code: "internal_error",
    message: error instanceof Error ? error.message : String(error),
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
      "end",
    ],
  };
}

function statusResult(record: RequestRecord) {
  return {
    requestId: record.id,
    state: record.state,
    createdAt: record.createdAt,
    startedAt: record.startedAt,
    completedAt: record.completedAt,
    result: record.result,
    error: record.error,
    timing: record.timing,
  };
}

export class RemoteCommandBroker {
  private readonly session: RemoteFigmaSession;
  private readonly registry: RequestRegistry;
  private readonly writeResponse: (response: RemoteResponse) => Promise<void>;
  private readonly sequenceStepResults = new Map<string, unknown>();
  private executionTail: Promise<void> = Promise.resolve();
  private closing = false;
  private sessionEnded = false;

  constructor(options: RemoteCommandBrokerOptions) {
    this.session = options.session;
    this.registry = options.registry ?? new RequestRegistry();
    this.writeResponse = options.writeResponse;
  }

  async accept(command: RemoteCommand): Promise<void> {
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
          message: "The Remote Figma client is closing and cannot accept new work.",
        },
      });
      return;
    }

    const registration = this.registry.register(command.id, logicalPayload(command));
    if (registration.kind === "conflict") {
      await this.writeResponse({
        id: command.id,
        ok: false,
        action: command.action,
        event: responseMode(command) === "events" ? "completed" : undefined,
        state: "failed",
        error: {
          code: "request_id_conflict",
          message: `Request id ${String(command.id)} was reused with a different payload.`,
        },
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
        state: "queued",
      });
    }

    this.executionTail = this.executionTail.then(
      () => this.executeRegistered(command),
      () => this.executeRegistered(command)
    );
  }

  async drainAndClose(): Promise<void> {
    this.closing = true;
    await this.executionTail;
    if (!this.sessionEnded) {
      await this.session.end();
      this.sessionEnded = true;
    }
  }

  private async respondWithRequestStatus(
    responseId: string | number,
    requestId: string | number
  ): Promise<void> {
    const record = this.registry.get(requestId);
    if (!record) {
      await this.writeResponse({
        id: responseId,
        ok: false,
        action: "request_status",
        event: "status",
        error: {
          code: "unknown_request",
          message: `Unknown request id: ${String(requestId)}`,
        },
      });
      return;
    }
    await this.writeResponse({
      id: responseId,
      ok: true,
      action: "request_status",
      event: "status",
      result: statusResult(record),
    });
  }

  private async respondToDuplicate(
    command: RemoteCommand,
    record: RequestRecord
  ): Promise<void> {
    const eventMode = responseMode(command) === "events";
    if (record.state === "succeeded") {
      await this.writeResponse({
        id: command.id,
        ok: true,
        action: command.action,
        event: eventMode ? "completed" : undefined,
        state: record.state,
        result: record.result,
        timing: record.timing,
      });
      return;
    }
    if (record.state === "failed" || record.state === "completion_unknown") {
      await this.writeResponse({
        id: command.id,
        ok: false,
        action: command.action,
        event: eventMode ? "completed" : undefined,
        state: record.state,
        error: record.error,
        timing: record.timing,
      });
      return;
    }
    await this.writeResponse({
      id: command.id,
      ok: true,
      action: command.action,
      event: eventMode ? "status" : undefined,
      state: record.state,
      result: statusResult(record),
    });
  }

  private async executeRegistered(command: RemoteCommand): Promise<void> {
    const eventMode = responseMode(command) === "events";
    const record = this.registry.markRunning(command.id);
    const startedAt = record.startedAt ?? Date.now();
    let progressTail = Promise.resolve();
    const onProgress = eventMode
      ? (progress: McpProgress) => {
          progressTail = progressTail.then(() =>
            this.writeResponse({
              id: command.id,
              ok: true,
              action: command.action,
              event: "progress",
              state: "running",
              result: progress,
            })
          );
        }
      : undefined;

    if (eventMode) {
      await this.writeResponse({
        id: command.id,
        ok: true,
        action: command.action,
        event: "running",
        state: "running",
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
        totalElapsedMs: Math.max(0, completedAt - record.createdAt),
      };
      this.registry.markSucceeded(command.id, result, timing);
      await this.writeResponse({
        id: command.id,
        ok: true,
        action: command.action,
        event: eventMode ? "completed" : undefined,
        state: eventMode ? "succeeded" : undefined,
        timing,
        result,
      });
    } catch (error) {
      await progressTail;
      const completedAt = Date.now();
      const timing = {
        queueWaitMs: Math.max(0, startedAt - record.createdAt),
        mcpElapsedMs: Math.max(0, completedAt - executionStartedAt),
        totalElapsedMs: Math.max(0, completedAt - record.createdAt),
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
        event: eventMode ? "completed" : undefined,
        state: eventMode
          ? completionUnknown
            ? "completion_unknown"
            : "failed"
          : undefined,
        timing,
        error: payload,
      });
    }
  }

  private async executeCommand(
    command: RemoteCommand,
    onProgress?: (progress: McpProgress) => void
  ): Promise<unknown> {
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
          annotations: tool.annotations,
        }));
      case "describe":
        return await this.session.describe(command.tools);
      case "call":
        return await this.session.call(command.tool, command.arguments, {
          onProgress,
          operationId: command.id,
        });
      case "export":
        return await this.session.exportNode(
          {
            nodeId: command.nodeId,
            format: command.format,
            scale: command.scale,
            outputPath: command.outputPath,
          },
          { onProgress, operationId: command.id }
        );
      case "sequence": {
        const result = await executeSequence(
          command,
          async (tool, args, operationId) =>
            await this.session.call(tool, args, { onProgress, operationId }),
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
}
