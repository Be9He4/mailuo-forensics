import type { EvidenceHashRecord } from '@contracts';
import type { SourceHashPort, WorkspaceRepository, NativeEvidencePort } from '@domain/ports';
import { AppError, EvidenceHashError, errorMessage } from '@domain/errors';
import type { EvidenceService } from './service';
import type { DiskAdmission, TaskService } from '@modules/tasks';

export class EvidenceHashService {
  constructor(
    private evidence: EvidenceService,
    private sourceHash: SourceHashPort,
    private repository: WorkspaceRepository,
    private tasks: TaskService,
    private now: () => string,
    private baseline: unknown,
    private native: NativeEvidencePort,
  ) {}
  start(evidenceId: string, scope: 'source-file' | 'logical-disk', disk?: DiskAdmission) {
    const source = this.evidence.require(evidenceId);
    if (source.kind !== 'native') throw new AppError('NOT_NATIVE', '整检材哈希仅接入原生检材');
    return this.tasks.startEvidenceHash(
      source,
      scope,
      async (id, startedAt, signal, progress) => {
        const record: EvidenceHashRecord = {
          id,
          caseId: source.caseId,
          evidenceId,
          mode: 'evidence-hash',
          scope,
          startedAt,
          finishedAt: '',
          sourcePath: source.sourcePath,
          sourceFingerprint: source.sourceFingerprint,
          baseline: this.baseline,
          result: { state: 'failed', algorithm: 'SHA-256', bytes: '0' },
        };
        this.repository.beginEvidenceHash(record);
        try {
          const prepared = await this.evidence.prepared(evidenceId);
          record.sourceFingerprint = prepared.sourceFingerprint;
          const hash =
            scope === 'source-file'
              ? this.sourceHash.hash.bind(this.sourceHash)
              : this.native.hashLogical.bind(this.native);
          const result = await hash(prepared, signal, (bytes, total, stage) => {
            record.result.bytes = bytes;
            record.result.total = total;
            progress(bytes, total, stage);
          });
          Object.assign(record.result, result, { state: 'succeeded' });
        } catch (error) {
          record.result.state =
            error instanceof AppError && error.code === 'TASK_CANCELLED' ? 'cancelled' : 'failed';
          record.result.error = errorMessage(error);
          record.result.errorCode = error instanceof AppError ? error.code : 'IO_ERROR';
          if (error instanceof EvidenceHashError) {
            record.result.readFaults = error.readFaults;
            record.result.engine = error.engine;
          }
        }
        record.finishedAt = this.now();
        record.historySaved = true;
        try {
          this.repository.insertEvidenceOperation(record);
        } catch (error) {
          record.historySaved = false;
          record.result.state = 'failed';
          record.result.errorCode = 'RESULT_SAVE_FAILED';
          record.result.error = `哈希结果已保留，操作历史保存失败：${errorMessage(error)}`;
        }
        if (record.historySaved) {
          try {
            this.repository.clearPendingEvidenceHash(record.id);
          } catch {
            // History is authoritative. A later startup can retire the stale journal entry.
          }
        }
        return record;
      },
      disk,
    );
  }
}
