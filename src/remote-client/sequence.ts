import { RemoteProtocolError, type RemoteCommand } from "./protocol";

type SequenceCommand = Extract<RemoteCommand, { action: "sequence" }>;
type SequenceStep = SequenceCommand["steps"][number];

export interface SequenceCompletedStep {
  id: string;
  result: unknown;
}

export interface SequenceResult {
  state: "succeeded" | "partial_failure";
  completedSteps: SequenceCompletedStep[];
  failedStep?: string;
  unstartedSteps: string[];
  error?: {
    message: string;
  };
}

export type SequenceCallTool = (
  tool: string,
  args: Record<string, unknown>,
  operationId: string
) => Promise<unknown>;

const forbiddenSegments = new Set(["__proto__", "prototype", "constructor"]);

function invalidReference(reference: string): never {
  throw new RemoteProtocolError(
    "invalid_step_reference",
    `invalid_step_reference: ${reference}`,
    { reference }
  );
}

function resolveReference(reference: string, results: Map<string, unknown>): unknown {
  const segments = reference.split(".");
  if (segments.length < 2 || segments.some((segment) => segment.length === 0)) {
    return invalidReference(reference);
  }
  if (segments.some((segment) => forbiddenSegments.has(segment))) {
    return invalidReference(reference);
  }

  let current: unknown = results.get(segments[0]);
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
      current = (current as Record<string, unknown>)[segment];
      continue;
    }

    return invalidReference(reference);
  }

  return current;
}

export function resolveStepReferences(
  value: unknown,
  results: Map<string, unknown>
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => resolveStepReferences(item, results));
  }
  if (value === null || typeof value !== "object") return value;

  const object = value as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(object, "$ref")) {
    if (Object.keys(object).length !== 1 || typeof object.$ref !== "string") {
      return invalidReference(String(object.$ref));
    }
    return resolveReference(object.$ref, results);
  }

  return Object.fromEntries(
    Object.entries(object).map(([key, item]) => [
      key,
      resolveStepReferences(item, results),
    ])
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function executeSequence(
  command: SequenceCommand,
  callTool: SequenceCallTool,
  completedStepResults: Map<string, unknown> = new Map()
): Promise<SequenceResult> {
  const resultsByStep = new Map<string, unknown>();
  const completedSteps: SequenceCompletedStep[] = [];

  for (let index = 0; index < command.steps.length; index += 1) {
    const step: SequenceStep = command.steps[index];
    const operationId = `${String(command.id)}/${step.id}`;
    const cached = completedStepResults.get(operationId);
    if (completedStepResults.has(operationId)) {
      resultsByStep.set(step.id, cached);
      completedSteps.push({ id: step.id, result: cached });
      continue;
    }

    let resolvedArguments: Record<string, unknown>;
    try {
      resolvedArguments = resolveStepReferences(
        step.arguments,
        resultsByStep
      ) as Record<string, unknown>;
    } catch (error) {
      return {
        state: "partial_failure",
        completedSteps,
        failedStep: step.id,
        unstartedSteps: command.steps.slice(index + 1).map((item) => item.id),
        error: { message: errorMessage(error) },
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
        error: { message: errorMessage(error) },
      };
    }
  }

  return {
    state: "succeeded",
    completedSteps,
    unstartedSteps: [],
  };
}
