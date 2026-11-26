import type { EvidenceRecord } from '@contracts';
import type { RichPreviewPort } from '@domain/ports';
import { AppError } from '@domain/errors';
import type { TaskService } from '@modules/tasks/src/service';
export class RichPreviewService {
  private leases = new Map<string, { caseId: string; evidenceId: string; taskId: string }>();
  constructor(
    private port: RichPreviewPort,
    private tasks: TaskService,
    private requireEvidence: (id: string) => EvidenceRecord,
    private id: () => string,
  ) {}
  prepare(evidenceId: string, nodeId: string) {
    const e = this.requireEvidence(evidenceId);
    if (e.kind !== 'native')
      throw new AppError('UNSUPPORTED_OPERATION', '原类型预览需要原生检材入口');
    this.tasks.assertEvidenceIdle(evidenceId);
    if (this.leases.size >= 4)
      throw new AppError('RICH_PREVIEW_LIMIT', '同时预览数量已达上限，请关闭旧预览');
    const id = this.id();
    const task = this.tasks.start(
      '原类型预览准备',
      async (signal, progress) => {
        try {
          const info = await this.port.open(id, e, nodeId, signal, progress);
          signal.throwIfAborted();
          return JSON.stringify(info);
        } catch (error) {
          await this.port.release(id);
          this.leases.delete(id);
          // The fixed export job acknowledges cancellation with TASK_CANCELLED.
          // Only normalize it after the copy is removed and cancellation was requested.
          if (error instanceof AppError && error.code === 'TASK_CANCELLED') signal.throwIfAborted();
          throw error;
        }
      },
      e.caseId,
      false,
      e.id,
    );
    this.leases.set(id, { caseId: e.caseId, evidenceId, taskId: task.id });
    return { ...task, previewId: id };
  }
  async release(caseId: string, id: string) {
    const lease = this.leases.get(id);
    if (!lease) return;
    if (lease.caseId !== caseId) throw new AppError('RICH_PREVIEW_CASE', '预览不属于此案件');
    this.tasks.cancel(lease.taskId);
    await this.port.release(id);
    this.leases.delete(id);
  }
  asset(id: string, range: string | null, method: string) {
    return this.port.asset(id, range, method);
  }
  async close() {
    for (const [id, l] of this.leases) await this.release(l.caseId, id);
    await this.port.close();
  }
  async closeCase(caseId: string) {
    const results = await Promise.allSettled(
      [...this.leases]
        .filter(([, l]) => l.caseId === caseId)
        .map(([id]) => this.release(caseId, id)),
    );
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length)
      throw new AggregateError(
        failed.map((r) => (r as PromiseRejectedResult).reason),
        '预览副本未全部释放',
      );
  }
  async closeEvidence(caseId: string, evidenceId: string) {
    for (const [id, lease] of this.leases)
      if (lease.caseId === caseId && lease.evidenceId === evidenceId)
        await this.release(caseId, id);
  }
}
