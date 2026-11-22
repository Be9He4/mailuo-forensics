import type { BatchProgress, BatchResult, FileOperationRecord } from '@contracts';
import type { BatchOutputPort, NativeEvidencePort, WorkspaceRepository } from '@domain/ports';
import { AppError, errorMessage, invariant } from '@domain/errors';
import type { EvidenceService } from './service';
import type { FileOperationService } from './file-operations';
import { FileOperationSaveError } from './file-operations';
import type { TaskService } from '@modules/tasks/src/service';

export class BatchFileService {
  constructor(
    private evidence: EvidenceService,
    private files: FileOperationService,
    private native: NativeEvidencePort,
    private repository: WorkspaceRepository,
    private output: BatchOutputPort,
    private tasks: TaskService,
    private id: () => string,
    private now: () => string,
  ) {}

  start(evidenceId: string, paths: string[], destinationRoot?: string) {
    const source = this.evidence.require(evidenceId);
    invariant(source.kind === 'native', 'NOT_NATIVE', '批量操作仅用于原生检材');
    this.tasks.assertEvidenceIdle(evidenceId);
    const nodes = [...new Set(paths)];
    return this.tasks.startBatch(
      destinationRoot ? '批量核验导出' : '批量 SHA-256',
      source.caseId,
      evidenceId,
      nodes.length,
      async (batchId, signal, publish) => {
        const result: BatchResult = {
          state: 'failed',
          total: nodes.length,
          completed: 0,
          succeeded: 0,
          failed: 0,
          cancelled: 0,
          items: nodes.map((nodeId, index) => ({ index, nodeId, state: 'not-started' })),
        };
        const progress = (extra: Partial<BatchProgress> = {}) =>
          publish({
            total: result.total,
            completed: result.completed,
            succeeded: result.succeeded,
            failed: result.failed,
            cancelled: result.cancelled,
            destination: result.destination,
            ...extra,
          });
        try {
          const session = await this.native.sessionToken(evidenceId);
          if (destinationRoot && !signal.aborted)
            result.destination = await this.output.prepare(
              destinationRoot,
              batchId,
              this.repository.listEvidence(),
            );
          // Preserve selected metadata for the manifest, including later unstarted items.
          // Execution still obtains fresh context through the single-file service.
          for (const item of result.items) {
            if (signal.aborted) break;
            try {
              item.selection = await this.native.context(source, item.nodeId);
            } catch (error) {
              if (
                error instanceof AppError &&
                (error.code === 'SOURCE_CHANGED' || error.code.startsWith('ENGINE_'))
              )
                throw error;
            }
          }
          for (const item of result.items) {
            if (signal.aborted) break;
            invariant(
              (await this.native.sessionToken(evidenceId)) === session,
              'ENGINE_SESSION_CLOSED',
              '批次所属会话或视图已变化',
            );
            const display = item.selection?.displayPath ?? item.selection?.node.name ?? item.nodeId;
            progress({ currentPath: display, bytes: '0', bytesTotal: '0' });
            let record: FileOperationRecord;
            try {
              record = await this.files.run(
                this.id(),
                this.now(),
                evidenceId,
                item.nodeId,
                result.destination,
                signal,
                (bytes, total) => progress({ currentPath: display, bytes, bytesTotal: total }),
                {
                  batch: { id: batchId, index: item.index, total: nodes.length },
                  destinationFor: result.destination
                    ? (context) =>
                        this.output.destination(result.destination!, item.index, context.node.name)
                    : undefined,
                },
              );
            } catch (error) {
              item.state = 'failed';
              item.error = errorMessage(error);
              if (error instanceof FileOperationSaveError) {
                item.operation = error.record;
                item.historySaved = false;
              }
              result.completed++;
              result.failed++;
              throw error;
            }
            item.operation = record;
            item.historySaved = true;
            item.state = record.state;
            result.completed++;
            result[
              record.state === 'succeeded'
                ? 'succeeded'
                : record.state === 'cancelled'
                  ? 'cancelled'
                  : 'failed'
            ]++;
            progress();
            if (record.state === 'cancelled') break;
            if (
              record.errorCode === 'SOURCE_CHANGED' ||
              record.errorCode?.startsWith('ENGINE_') ||
              record.errorCode === 'INCOMPLETE_RESULT'
            ) {
              result.error = record.error;
              break;
            }
          }
          result.state =
            result.completed === result.total && result.cancelled === 0
              ? result.failed
                ? 'failed'
                : 'succeeded'
              : signal.aborted || result.cancelled
                ? 'cancelled'
                : 'failed';
          if (result.failed && !result.error) result.error = `${result.failed} 个文件失败`;
        } catch (error) {
          result.state = signal.aborted ? 'cancelled' : 'failed';
          result.error = errorMessage(error);
        }
        if (result.destination) {
          try {
            result.manifest = await this.output.manifest(
              result.destination,
              {
                batchId,
                evidenceId,
                sourcePath: source.sourcePath,
                finishedAt: this.now(),
                ...result,
              },
              this.repository.listEvidence(),
            );
          } catch (error) {
            result.state = 'failed';
            result.error = `文件结果已保留，批次清单保存失败：${errorMessage(error)}`;
          }
        }
        progress();
        return result;
      },
      destinationRoot ? 'batch-export' : 'batch-hash',
    );
  }
}
