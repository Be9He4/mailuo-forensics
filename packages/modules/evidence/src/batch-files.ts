import { ExportLedger } from './export-ledger';
import type { BatchProgress, BatchResult, FileOperationRecord } from '@contracts';
import type { BatchOutputPort, NativeEvidencePort, WorkspaceRepository } from '@domain/ports';
import { AppError, errorMessage, invariant } from '@domain/errors';
import type { EvidenceService } from './service';
import type { FileOperationService } from './file-operations';
import { FileOperationSaveError } from './file-operations';
import type { TaskService } from '@modules/tasks';

export class BatchFileService {
  constructor(
    private evidence: EvidenceService,
    private files: FileOperationService,
    private native: NativeEvidencePort,
    private repository: WorkspaceRepository,
    private output: BatchOutputPort,
    private baseline: unknown,
    private tasks: TaskService,
    private id: () => string,
    private now: () => string,
  ) {}

  start(evidenceId: string, paths: string[], destinationRoot?: string, legacyManifest = false) {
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
          items: [],
        };
        const ledger = new ExportLedger(
          this.repository.exports,
          batchId,
          evidenceId,
          this.baseline,
        );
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
          for (const [index, nodeId] of nodes.entries()) {
            ledger.add('items', { index, nodeId, state: 'not-started' });
            if (index % 500 === 499) await new Promise<void>((resolve) => setTimeout(resolve, 0));
          }
          ledger.flush();
          const session = await this.native.sessionToken(evidenceId);
          if (destinationRoot && !signal.aborted)
            result.destination = await this.output.prepare(
              destinationRoot,
              batchId,
              this.repository.listEvidence(),
            );
          const selections: BatchResult['items'] = [];
          const saveSelections = () => {
            if (!selections.length) return;
            this.repository.exports.append(
              batchId,
              'items',
              selections[0].index,
              selections.splice(0),
            );
          };
          try {
            // Preserve selected metadata for the manifest, including later unstarted items.
            // Execution still obtains fresh context through the single-file service.
            for (const item of this.repository.exports.items(batchId)) {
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
              selections.push(item);
              if (selections.length === 500) saveSelections();
            }
          } finally {
            saveSelections();
          }
          for (const item of this.repository.exports.items(batchId)) {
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
              ledger.fail(item);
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
                ...(legacyManifest ? {} : { formatVersion: '2.0', baseline: this.baseline }),
                evidenceId,
                sourcePath: source.sourcePath,
                finishedAt: this.now(),
                ...result,
              },
              this.repository.listEvidence(),
              ledger.sections(legacyManifest, false),
            );
          } catch (error) {
            result.state = 'failed';
            result.error = `文件结果已保留，批次清单保存失败：${errorMessage(error)}`;
          }
        }
        try {
          ledger.finish(result);
        } catch (error) {
          result.state = 'failed';
          result.error = [result.error, '批次终态保存失败：' + errorMessage(error)]
            .filter(Boolean)
            .join('；');
        }
        progress();
        return result;
      },
      destinationRoot ? 'batch-export' : 'batch-hash',
    );
  }
}
