import type {
  AcquireResult,
  RelayEnsureResult,
  RelayInspectResult,
} from "./relay-manager.js";
import type {
  FigmaConnection,
  ManagedConnectionLease,
} from "./figma-connection.js";

type RelayManagerLike = {
  ensureReady(timeoutMs?: number): Promise<RelayEnsureResult>;
  acquire(requestedChannel?: string): Promise<AcquireResult>;
  release(leaseId: string): Promise<void>;
  inspect(): Promise<RelayInspectResult>;
  shutdown(force?: boolean): Promise<{ status: string }>;
};

type FigmaConnectionLike = Pick<
  FigmaConnection,
  "connectManaged" | "sendCommand" | "disconnect"
> & {
  isConnected?(): boolean;
};

export interface ManagedFigmaWorkflowOptions {
  pluginWaitMs?: number;
  pluginPollMs?: number;
  now?: () => number;
  sleep?: (durationMs: number) => Promise<void>;
}

type ReadyDocument = {
  name?: unknown;
  id?: unknown;
  type?: unknown;
  currentPage: unknown;
  pages: unknown;
};

export type PrepareFigmaResult =
  | { status: "ready"; document: ReadyDocument }
  | {
      status:
        | "plugin_not_connected"
        | "plugin_busy"
        | "plugin_conflict"
        | "relay_port_conflict"
        | "legacy_relay_detected"
        | "relay_unhealthy"
        | "protocol_mismatch"
        | "roundtrip_failed";
      message: string;
    };

const DEFAULT_PLUGIN_WAIT_MS = 10_000;
const DEFAULT_PLUGIN_POLL_MS = 250;

export class ManagedFigmaWorkflow {
  private readonly pluginWaitMs: number;
  private readonly pluginPollMs: number;
  private readonly now: () => number;
  private readonly sleep: (durationMs: number) => Promise<void>;

  constructor(
    private readonly manager: RelayManagerLike,
    private readonly connection: FigmaConnectionLike,
    options: ManagedFigmaWorkflowOptions = {}
  ) {
    this.pluginWaitMs = options.pluginWaitMs ?? DEFAULT_PLUGIN_WAIT_MS;
    this.pluginPollMs = options.pluginPollMs ?? DEFAULT_PLUGIN_POLL_MS;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((durationMs) => Bun.sleep(durationMs));
  }

  async prepareFigma(): Promise<PrepareFigmaResult> {
    const ensured = await this.manager.ensureReady(10_000);
    if (ensured.code !== "ready") return this.mapRelayFailure(ensured);

    if (this.connection.isConnected?.()) {
      return await this.verifyDocumentRoundtrip();
    }

    const acquired = await this.waitForPluginAcquire();
    if (acquired.status !== "acquired") {
      return this.mapAcquireFailure(acquired.status);
    }
    try {
      await this.connectWithLease(acquired, ensured.port);
      return await this.verifyDocumentRoundtrip(acquired.leaseId);
    } catch {
      await this.connection.disconnect().catch(() => undefined);
      await this.manager.release(acquired.leaseId);
      return {
        status: "roundtrip_failed",
        message:
          "Figma 플러그인 등록 후 문서 왕복에 실패했습니다. 플러그인 연결 상태를 확인해 주세요.",
      };
    }
  }

  async getRelayStatus(): Promise<RelayInspectResult> {
    return await this.manager.inspect();
  }

  async shutdownRelay(force = false): Promise<{ status: string }> {
    return await this.manager.shutdown(force);
  }

  async joinRequestedChannel(
    channel: string
  ): Promise<{ status: "joined"; channel: string }> {
    const ensured = await this.manager.ensureReady(10_000);
    if (ensured.code !== "ready") {
      throw new Error(ensured.message);
    }
    await this.connection.disconnect();
    const acquired = await this.manager.acquire(channel);
    if (acquired.status !== "acquired") {
      throw new Error(`Could not acquire requested Figma channel: ${acquired.status}`);
    }
    await this.connectWithLease(acquired, ensured.port);
    return { status: "joined", channel };
  }

  private async waitForPluginAcquire(): Promise<AcquireResult> {
    const deadline = this.now() + this.pluginWaitMs;
    while (true) {
      const acquired = await this.manager.acquire();
      if (acquired.status !== "plugin_not_connected") return acquired;
      if (this.now() >= deadline) return acquired;
      await this.sleep(Math.min(this.pluginPollMs, deadline - this.now()));
    }
  }

  private async connectWithLease(
    acquired: Extract<AcquireResult, { status: "acquired" }>,
    port: number
  ): Promise<void> {
    const lease: ManagedConnectionLease = {
      port,
      channel: acquired.channel,
      leaseId: acquired.leaseId,
    };
    await this.connection.connectManaged(lease, (leaseId) =>
      this.manager.release(leaseId)
    );
  }

  private async verifyDocumentRoundtrip(
    leaseId?: string
  ): Promise<PrepareFigmaResult> {
    try {
      const result = await this.connection.sendCommand("get_document_info", {});
      if (!result || typeof result !== "object" || Array.isArray(result)) {
        throw new Error("Invalid document info.");
      }
      const document = result as Record<string, unknown>;
      if (!("currentPage" in document) || !("pages" in document)) {
        throw new Error("Incomplete document info.");
      }
      return {
        status: "ready",
        document: {
          ...(document.name !== undefined ? { name: document.name } : {}),
          ...(document.id !== undefined ? { id: document.id } : {}),
          ...(document.type !== undefined ? { type: document.type } : {}),
          currentPage: document.currentPage,
          pages: document.pages,
        },
      };
    } catch {
      await this.connection.disconnect().catch(() => undefined);
      if (leaseId) await this.manager.release(leaseId);
      return {
        status: "roundtrip_failed",
        message:
          "Figma 플러그인 등록 후 문서 왕복에 실패했습니다. 플러그인 연결 상태를 확인해 주세요.",
      };
    }
  }

  private mapRelayFailure(
    result: Exclude<RelayEnsureResult, { code: "ready" }>
  ): PrepareFigmaResult {
    return {
      status: result.code,
      message: result.message,
    };
  }

  private mapAcquireFailure(
    status: Exclude<AcquireResult["status"], "acquired">
  ): PrepareFigmaResult {
    if (status === "plugin_not_connected") {
      return {
        status,
        message:
          "Figma Desktop에서 대상 파일을 열고 Lazy Figma MCP 플러그인을 실행해 주세요. 플러그인은 relay에 자동 재연결하므로 같은 세션에서 prepare_figma를 다시 호출해 주세요.",
      };
    }
    if (status === "plugin_busy") {
      return {
        status,
        message: "다른 MCP 작업이 현재 Figma 플러그인을 사용 중입니다.",
      };
    }
    if (status === "plugin_conflict") {
      return {
        status,
        message: "Figma 플러그인을 하나만 남긴 뒤 다시 시도해 주세요.",
      };
    }
    return {
      status: "relay_unhealthy",
      message: "현재 MCP presence를 relay가 확인하지 못했습니다.",
    };
  }
}
