import { z } from "zod";

type ToolHandler = (input: any) => Promise<any>;

export type ManagedToolRegistrar = {
  tool(
    name: string,
    description: string,
    schema: Record<string, z.ZodTypeAny>,
    handler: ToolHandler
  ): unknown;
};

export type ManagedToolWorkflow = {
  prepareFigma(): Promise<unknown>;
  getRelayStatus(): Promise<unknown>;
  shutdownRelay(force?: boolean): Promise<unknown>;
};

const SECRET_KEYS = new Set([
  "channel",
  "controlToken",
  "leaseId",
  "instanceNonce",
]);

function sanitizeManagedResult(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeManagedResult);
  if (!value || typeof value !== "object") return value;
  const sanitized: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (SECRET_KEYS.has(key)) continue;
    sanitized[key] = sanitizeManagedResult(child);
  }
  return sanitized;
}

function textResult(value: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(sanitizeManagedResult(value)),
      },
    ],
  };
}

export function registerManagedTools(
  registrar: ManagedToolRegistrar,
  workflow: ManagedToolWorkflow
): void {
  registrar.tool(
    "prepare_figma",
    "Prepare the managed local relay, acquire the single connected Figma plugin internally, and verify a real document roundtrip before design work",
    {},
    async () => textResult(await workflow.prepareFigma())
  );

  registrar.tool(
    "get_relay_status",
    "Read managed relay, MCP presence, plugin, and lease status; this does not start the relay",
    {},
    async () => textResult(await workflow.getRelayStatus())
  );

  registrar.tool(
    "shutdown_relay",
    "Request verified managed relay shutdown without terminating unknown port owners",
    {
      force: z
        .boolean()
        .optional()
        .describe("Close all managed relay connections when true"),
    },
    async ({ force }: { force?: boolean }) =>
      textResult(await workflow.shutdownRelay(force))
  );
}
