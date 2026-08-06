import { z } from "zod";

const requestIdSchema = z.union([z.string().min(1), z.number().finite()]);
const argumentsSchema = z.record(z.string(), z.unknown()).default({});

const commandSchema = z.discriminatedUnion("action", [
  z.object({ id: requestIdSchema, action: z.literal("help") }).strict(),
  z.object({ id: requestIdSchema, action: z.literal("start") }).strict(),
  z.object({ id: requestIdSchema, action: z.literal("prepare") }).strict(),
  z.object({ id: requestIdSchema, action: z.literal("status") }).strict(),
  z.object({ id: requestIdSchema, action: z.literal("tools") }).strict(),
  z
    .object({
      id: requestIdSchema,
      action: z.literal("describe"),
      tools: z.array(z.string().min(1)).min(1),
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      action: z.literal("call"),
      tool: z.string().min(1),
      arguments: argumentsSchema,
    })
    .strict(),
  z
    .object({
      id: requestIdSchema,
      action: z.literal("export"),
      nodeId: z.string().min(1),
      format: z.enum(["PNG", "JPG", "SVG", "PDF"]).default("PNG"),
      scale: z.number().positive().default(0.5),
      outputPath: z.string().min(1).optional(),
    })
    .strict(),
  z.object({ id: requestIdSchema, action: z.literal("end") }).strict(),
]);

export type RemoteCommand = z.infer<typeof commandSchema>;

export interface ToolDescriptor {
  name: string;
  description?: string;
  inputSchema: {
    type: "object";
    properties?: Record<string, object>;
    required?: string[];
    [key: string]: unknown;
  };
  annotations?: Record<string, unknown>;
}

export interface RemoteErrorPayload {
  code: string;
  message: string;
  details?: unknown;
}

export interface RemoteResponse {
  id: string | number | null;
  ok: boolean;
  action?: string;
  result?: unknown;
  error?: RemoteErrorPayload;
}

export class RemoteProtocolError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown
  ) {
    super(message);
    this.name = "RemoteProtocolError";
  }
}

export function parseRemoteCommand(line: string): RemoteCommand {
  let parsed: unknown;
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
        message: issue.message,
      }))
    );
  }
  return result.data;
}

export function validateRequiredArguments(
  tool: Pick<ToolDescriptor, "inputSchema">,
  args: Record<string, unknown>
): string[] {
  const required = tool.inputSchema.required ?? [];
  return required.filter(
    (name) => !Object.prototype.hasOwnProperty.call(args, name)
  );
}

export function formatRemoteResponse(response: RemoteResponse): string {
  return `${JSON.stringify(response)}\n`;
}
