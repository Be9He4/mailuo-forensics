import type { OperationReply as Reply } from '@contracts';
import {
  wiModeRequestSchema,
  wiResponseBlockedIpsSchema,
  wiResponseInventoryWarningsSchema,
  wiResponseOperation,
  wiResponseQuarantineListSchema,
  wiResponseRequestSchema,
  wiResponseTargetSchema,
  wiResponseTargetsSchema,
  type WiMode,
  type WiResponseHost,
} from '@contracts';
import { invariant } from '@domain/errors';
import { ResponseApproval, type ResponseWorkbenchPort } from './approval';
import type { ResponseAuditStore } from './audit-store';
import { responseModeRejection } from './mode-policy';

export type ResponseBackend = { port: ResponseWorkbenchPort; sha256: string };

export class ResponseWorkbench {
  private generation = 0;
  private selected: WiMode = 'read-only-case';
  private readonly approval?: ResponseApproval;
  private readonly running = new Set<Promise<unknown>>();
  private closing = false;

  constructor(
    private readonly audit: ResponseAuditStore,
    private readonly backend: ResponseBackend | undefined,
    newId: () => string,
    clock: () => Date,
    private readonly inspectOnly?: () => Promise<WiResponseHost>,
    private readonly pickFile?: () => Promise<string | undefined>,
  ) {
    if (backend)
      this.approval = new ResponseApproval(backend.port, audit, backend.sha256, newId, clock);
  }

  handles(raw: unknown) {
    if (wiResponseOperation(raw)) return true;
    return (
      typeof raw === 'object' &&
      raw !== null &&
      'operation' in raw &&
      typeof raw.operation === 'string' &&
      raw.operation.startsWith('wiMode.')
    );
  }

  rejection(raw: unknown) {
    return responseModeRejection(raw, this.selected);
  }

  get mode() {
    return this.selected;
  }

  get epoch() {
    return this.generation;
  }

  leave() {
    this.approval?.leave();
    this.selected = 'read-only-case';
    this.generation++;
  }

  async close() {
    this.closing = true;
    await Promise.allSettled(this.running);
    this.leave();
  }

  invoke(raw: unknown): Promise<unknown> {
    invariant(!this.closing, 'WORKSPACE_CLOSED', '工作区已关闭。');
    const job = this.dispatch(raw);
    this.running.add(job);
    const done = () => this.running.delete(job);
    void job.then(done, done);
    return job;
  }

  private async dispatch(raw: unknown) {
    if (wiResponseOperation(raw)) {
      const denied = this.rejection(raw);
      invariant(!denied, denied?.error.code ?? '', denied?.error.message ?? '');
      const parsed = wiResponseRequestSchema.safeParse(raw);
      invariant(parsed.success, 'INVALID_REQUEST', '无效的处置请求。');
      const request = parsed.data;
      if (request.operation === 'response.readAudit')
        return this.audit.read(request.runId) satisfies Reply<typeof request.operation>;
      invariant(this.approval && this.backend, 'WI_RESPONSE_UNAVAILABLE', '现场处置程序未配置。');
      if (request.operation === 'response.preflight')
        return this.approval.preflight(request) satisfies Reply<typeof request.operation>;
      if (request.operation === 'response.execute')
        return this.approval.execute(request) satisfies Reply<typeof request.operation>;
      const { port } = this.backend;
      return this.approval.withSession(
        request.sessionId,
        async (host) => {
          if (request.operation === 'response.blockedIps')
            return wiResponseBlockedIpsSchema.parse(await port.blockedIps()) satisfies Reply<
              typeof request.operation
            >;
          if (request.operation === 'response.quarantineList')
            return wiResponseQuarantineListSchema.parse(
              await port.quarantineList(),
            ) satisfies Reply<typeof request.operation>;
          if (request.operation === 'response.pickFile') {
            const picker = this.pickFile;
            invariant(
              picker && typeof port.pickFile === 'function',
              'WI_RESPONSE_UNAVAILABLE',
              '当前构建不能选择处置文件。',
            );
            const path = await picker();
            return (
              path ? wiResponseTargetSchema.parse(await port.pickFile(path, host)) : null
            ) satisfies Reply<typeof request.operation>;
          }
          const targets = wiResponseTargetsSchema.parse(await port.targets(host));
          return (
            request.includeWarnings
              ? {
                  targets,
                  warnings: wiResponseInventoryWarningsSchema.parse(port.targetWarnings?.() ?? []),
                }
              : targets
          ) satisfies Reply<typeof request.operation>;
        },
        request.operation === 'response.targets' || request.operation === 'response.pickFile',
      );
    }
    const parsed = wiModeRequestSchema.safeParse(raw);
    invariant(parsed.success, 'INVALID_REQUEST', '无效的模式请求。');
    const request = parsed.data;
    switch (request.operation) {
      case 'wiMode.get':
        return {
          mode: this.selected,
          responseAvailable: Boolean(this.approval),
          responseFilePickerAvailable: Boolean(
            this.pickFile && typeof this.backend?.port.pickFile === 'function',
          ),
        } satisfies Reply<typeof request.operation>;
      case 'wiMode.select':
        this.leave();
        this.selected = request.mode;
        return { mode: this.selected } satisfies Reply<typeof request.operation>;
      case 'wiMode.inspect':
        if (this.approval) return this.approval.inspect() satisfies Reply<typeof request.operation>;
        invariant(this.inspectOnly, 'WI_RESPONSE_UNAVAILABLE', '当前平台没有现场处置程序。');
        return this.inspectOnly() satisfies Reply<typeof request.operation>;
      case 'wiMode.enter': {
        invariant(this.approval, 'WI_RESPONSE_UNAVAILABLE', '现场处置程序未配置。');
        invariant(
          this.selected !== 'live-response',
          'WI_RESPONSE_SESSION',
          '请先退出当前处置会话。',
        );
        const sessionId = await this.approval.enter(request.confirmed);
        this.generation++;
        this.selected = 'live-response';
        return { mode: this.selected, sessionId } satisfies Reply<typeof request.operation>;
      }
    }
  }
}
