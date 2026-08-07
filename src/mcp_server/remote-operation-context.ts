import { AsyncLocalStorage } from "node:async_hooks";
import { readRemoteOperationId } from "../remote-operation.js";

type ToolExtraLike = {
  _meta?: Record<string, unknown>;
};

type ToolCallback = (...args: unknown[]) => unknown;

export class RemoteOperationContext {
  private readonly storage = new AsyncLocalStorage<string>();

  currentOperationId(): string | undefined {
    return this.storage.getStore();
  }

  run<T>(meta: Record<string, unknown> | undefined, callback: () => T): T {
    const operationId = readRemoteOperationId(meta);
    return operationId === undefined
      ? callback()
      : this.storage.run(operationId, callback);
  }

  wrapToolCallback<T extends ToolCallback>(callback: T): T {
    return ((...args: unknown[]) => {
      const extra = args.at(-1) as ToolExtraLike | undefined;
      return this.run(extra?._meta, () => callback(...args));
    }) as T;
  }
}
