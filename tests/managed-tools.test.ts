import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { registerManagedTools } from "../src/mcp_server/managed-tools";

type Registration = {
  description: string;
  schema: Record<string, z.ZodTypeAny>;
  handler: (input: any) => Promise<any>;
};

function createRegistrar() {
  const registrations = new Map<string, Registration>();
  return {
    registrations,
    tool(
      name: string,
      description: string,
      schema: Record<string, z.ZodTypeAny>,
      handler: (input: any) => Promise<any>
    ) {
      registrations.set(name, { description, schema, handler });
    },
  };
}

describe("managed MCP tools", () => {
  test("registers preparation, read-only status and controlled shutdown", () => {
    const registrar = createRegistrar();
    registerManagedTools(registrar as any, {} as any);

    expect([...registrar.registrations.keys()]).toEqual([
      "prepare_figma",
      "get_relay_status",
      "shutdown_relay",
    ]);
    expect(
      z.object(registrar.registrations.get("prepare_figma")!.schema).parse({})
    ).toEqual({});
    expect(
      z
        .object(registrar.registrations.get("shutdown_relay")!.schema)
        .parse({ force: true })
    ).toEqual({ force: true });
    expect(
      registrar.registrations.get("get_relay_status")!.description
    ).toContain("does not start");
  });

  test("returns secret-free JSON for automatic preparation", async () => {
    const registrar = createRegistrar();
    registerManagedTools(registrar as any, {
      prepareFigma: async () => ({
        status: "ready",
        document: { name: "Cover" },
        channel: "secret-channel",
        leaseId: "secret-lease",
        controlToken: "secret-token",
      }),
      getRelayStatus: async () => ({
        code: "ready",
        running: true,
        channel: "secret-channel",
      }),
      shutdownRelay: async () => ({ status: "shutting_down" }),
    } as any);

    const response = await registrar.registrations
      .get("prepare_figma")!
      .handler({});
    const text = response.content[0].text;
    expect(JSON.parse(text)).toEqual({
      status: "ready",
      document: { name: "Cover" },
    });
    expect(text).not.toMatch(/secret-channel|secret-lease|secret-token/);
  });

  test("passes the explicit force flag to relay shutdown", async () => {
    const registrar = createRegistrar();
    let receivedForce: boolean | undefined;
    registerManagedTools(registrar as any, {
      prepareFigma: async () => ({ status: "plugin_not_connected" }),
      getRelayStatus: async () => ({ running: false }),
      shutdownRelay: async (force?: boolean) => {
        receivedForce = force;
        return { status: "shutting_down" };
      },
    } as any);

    await registrar.registrations
      .get("shutdown_relay")!
      .handler({ force: true });
    expect(receivedForce).toBe(true);
  });
});
