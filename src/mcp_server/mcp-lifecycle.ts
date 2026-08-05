export interface McpTransportStartupOptions<T> {
  bootstrap(): Promise<T>;
  connectTransport(): Promise<void>;
  reportBootstrap(result: T): void;
  reportBootstrapError?(error: unknown): void;
}

export async function startMcpTransport<T>(
  options: McpTransportStartupOptions<T>
): Promise<{ bootstrap: Promise<T> }> {
  const bootstrap = options.bootstrap();
  void bootstrap.then(options.reportBootstrap, (error) => {
    options.reportBootstrapError?.(error);
  });
  await options.connectTransport();
  return { bootstrap };
}

export function createIdempotentCleanup(
  cleanup: () => Promise<void>
): () => Promise<void> {
  let cleanupPromise: Promise<void> | null = null;
  return () => {
    if (!cleanupPromise) cleanupPromise = cleanup();
    return cleanupPromise;
  };
}
