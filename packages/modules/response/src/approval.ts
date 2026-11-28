import {
  wiResponseActionReceiptSchema,
  wiResponseHostSchema,
  wiResponsePreflightSchema,
  wiResponseRequestSchema,
  type WiResponseActionReceipt,
  type WiResponseBlockedIps,
  type WiResponseHost,
  type WiResponsePreflight,
  type WiResponseQuarantineList,
  type WiResponseRequest,
  type WiResponseTarget,
} from '@contracts';
import { errorMessage, invariant } from '@domain/errors';

type PreflightRequest = Extract<WiResponseRequest, { operation: 'response.preflight' }>;
type ExecuteRequest = Extract<WiResponseRequest, { operation: 'response.execute' }>;

export interface ResponseApprovalPort {
  inspect(): Promise<WiResponseHost>;
  /** Resolve a backend-issued reference, collect typed bindings and never write. */
  preflight(request: PreflightRequest, host: WiResponseHost): Promise<WiResponsePreflight>;
  /** Independently validate the binding and read back the resulting state. */
  execute(snapshot: WiResponsePreflight): Promise<WiResponseActionReceipt>;
  reset?(): void;
}

export interface ResponseWorkbenchPort extends ResponseApprovalPort {
  targets(host: WiResponseHost): Promise<WiResponseTarget[]>;
  pickFile?(path: string, host: WiResponseHost): Promise<WiResponseTarget>;
  targetWarnings?(): string[];
  blockedIps(): Promise<WiResponseBlockedIps>;
  quarantineList(): Promise<WiResponseQuarantineList>;
}

export interface ResponseAuditPort {
  append(entry: {
    mode: 'live-response';
    snapshot: WiResponsePreflight;
    receipt: WiResponseActionReceipt;
  }): Promise<void>;
}

function sameHost(a: WiResponseHost, b: WiResponseHost): boolean {
  return (
    a.machineId === b.machineId &&
    a.hostname === b.hostname &&
    a.userSid === b.userSid &&
    a.integrityRid === b.integrityRid &&
    a.elevated === b.elevated &&
    a.executableSha256 === b.executableSha256
  );
}

/** One host-confirmed session and one pending approval per owner. Never retries a write. */
export class ResponseApproval {
  private session?: { id: string; host: WiResponseHost };
  private pending?: WiResponsePreflight;
  private busy = false;

  constructor(
    private readonly native: ResponseApprovalPort,
    private readonly audit: ResponseAuditPort,
    private readonly lockedSha256: string,
    private readonly newId: () => string,
    private readonly clock: () => Date,
  ) {}

  async inspect(): Promise<WiResponseHost> {
    const host = wiResponseHostSchema.parse(await this.native.inspect());
    invariant(
      host.executableSha256 === this.lockedSha256,
      'WI_RESPONSE_ARTIFACT',
      '处置程序摘要与锁定产物不一致。',
    );
    return host;
  }

  async enter(confirmed: WiResponseHost): Promise<string> {
    return this.exclusive(async () => {
      this.session = undefined;
      this.pending = undefined;
      this.native.reset?.();
      const host = await this.inspect();
      invariant(
        sameHost(host, wiResponseHostSchema.parse(confirmed)),
        'WI_RESPONSE_HOST_CHANGED',
        '当前主机、令牌或处置程序与已确认信息不一致。',
      );
      const id = this.newId();
      this.session = { id, host };
      return id;
    });
  }

  leave(): void {
    invariant(!this.busy, 'WI_RESPONSE_BUSY', '处置请求尚未收敛。');
    this.session = undefined;
    this.pending = undefined;
    this.native.reset?.();
  }

  withSession<T>(
    sessionId: string,
    operation: (host: WiResponseHost) => Promise<T>,
    resetsInventory = false,
  ): Promise<T> {
    return this.exclusive(async () => {
      const host = { ...this.requireSession(sessionId) };
      if (resetsInventory) this.pending = undefined;
      return operation(host);
    });
  }

  async preflight(input: PreflightRequest): Promise<WiResponsePreflight> {
    return this.exclusive(async () => {
      const request = wiResponseRequestSchema.parse(input);
      invariant(
        request.operation === 'response.preflight',
        'WI_RESPONSE_REQUEST',
        '需要预检请求。',
      );
      const host = this.requireSession(request.sessionId);
      this.pending = undefined;
      const snapshot = wiResponsePreflightSchema.parse(
        await this.native.preflight(request, { ...host }),
      );
      invariant(
        sameHost(host, snapshot.host) &&
          snapshot.targetRef === request.targetRef &&
          snapshot.action === request.action &&
          Date.parse(snapshot.observedAt) < Date.parse(snapshot.expiresAt) &&
          this.clock().getTime() < Date.parse(snapshot.expiresAt),
        'WI_RESPONSE_SNAPSHOT',
        '预检快照与授权主机或请求不一致，或已过期。',
      );
      this.pending = snapshot;
      return wiResponsePreflightSchema.parse(snapshot);
    });
  }

  async execute(input: ExecuteRequest) {
    return this.exclusive(async () => {
      const request = wiResponseRequestSchema.parse(input);
      invariant(request.operation === 'response.execute', 'WI_RESPONSE_REQUEST', '需要执行确认。');
      this.requireSession(request.sessionId);
      const snapshot = this.pending;
      invariant(
        snapshot &&
          snapshot.snapshotId === request.snapshotId &&
          snapshot.fingerprint === request.fingerprint &&
          this.clock().getTime() < Date.parse(snapshot.expiresAt),
        'WI_RESPONSE_CONFIRMATION',
        '确认与待处理的预检快照不符，或确认已过期。',
      );
      this.pending = undefined;
      const { runId, snapshotId, fingerprint, host, targetRef, action } = snapshot;
      let receipt: WiResponseActionReceipt;
      try {
        receipt = wiResponseActionReceiptSchema.parse(
          await this.native.execute(wiResponsePreflightSchema.parse(snapshot)),
        );
        invariant(
          receipt.runId === runId &&
            receipt.snapshotId === snapshotId &&
            receipt.fingerprint === fingerprint &&
            sameHost(receipt.host, host) &&
            receipt.targetRef === targetRef &&
            receipt.action === action,
          'WI_RESPONSE_RECEIPT',
          '执行回执与授权快照不一致。',
        );
      } catch (error) {
        // The request may already have changed the target. Preserve uncertainty;
        // never turn an invalid receipt or lost connection into a retry.
        receipt = {
          runId,
          snapshotId,
          fingerprint,
          host,
          targetRef,
          action,
          executedAt: this.clock().toISOString(),
          status: 'unconfirmed',
          after: [],
          backups: [],
          residuals: [],
          detail: errorMessage(error).slice(0, 4096) || '无可信执行回执。',
        };
      }
      try {
        await this.audit.append({ mode: 'live-response', snapshot, receipt });
        return { receipt, auditPersisted: true as const };
      } catch (error) {
        return { receipt, auditPersisted: false as const, auditError: errorMessage(error) };
      }
    });
  }

  private requireSession(id: string): WiResponseHost {
    invariant(this.session?.id === id, 'WI_RESPONSE_SESSION', '未进入或已退出现场处置模式。');
    return this.session.host;
  }

  private async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    invariant(!this.busy, 'WI_RESPONSE_BUSY', '处置请求尚未收敛。');
    this.busy = true;
    try {
      return await operation();
    } finally {
      this.busy = false;
    }
  }
}
