import { ExportLedger } from './export-ledger';
import type { BatchResult, DirectoryExportRecord } from '@contracts';
import type { DirectoryOutputPort, NativeEvidencePort, WorkspaceRepository } from '@domain/ports';
import { AppError, errorMessage, invariant } from '@domain/errors';
import type { EvidenceService } from './service';
import { FileOperationSaveError, type FileOperationService } from './file-operations';
import type { TaskService } from '@modules/tasks';

export class DirectoryExportService {
  constructor(
    private evidence: EvidenceService,
    private files: FileOperationService,
    private native: NativeEvidencePort,
    private repository: WorkspaceRepository,
    private output: DirectoryOutputPort,
    private tasks: TaskService,
    private id: () => string,
    private now: () => string,
    private baseline: unknown,
  ) {}

  start(evidenceId: string, nodeId: string, parent: string, legacyManifest = false) {
    const source = this.evidence.require(evidenceId);
    invariant(source.kind === 'native', 'NOT_NATIVE', '目录导出仅用于原生检材');
    return this.tasks.startBatch(
      '递归核验导出目录',
      source.caseId,
      evidenceId,
      0,
      async (id, signal, publish) => {
        const result: BatchResult = {
          state: 'failed',
          total: 0,
          completed: 0,
          succeeded: 0,
          failed: 0,
          cancelled: 0,
          items: [],
          directories: [],
          issues: [],
          enumerationComplete: false,
        };
        const record: DirectoryExportRecord = {
          id,
          caseId: source.caseId,
          evidenceId,
          mode: 'directory-export',
          startedAt: this.now(),
          finishedAt: '',
          sourcePath: source.sourcePath,
          sourceFingerprint: source.sourceFingerprint,
          nodeId,
          baseline: this.baseline,
          result,
        };
        const ledger = new ExportLedger(this.repository.exports, id, evidenceId, this.baseline);
        const progress = (currentPath?: string, bytes?: string, bytesTotal?: string) =>
          publish({
            total: result.total,
            completed: result.completed,
            succeeded: result.succeeded,
            failed: result.failed,
            cancelled: result.cancelled,
            destination: result.destination,
            manifest: result.manifest,
            currentPath,
            bytes,
            bytesTotal,
          });
        const fatal = (error: unknown) =>
          error instanceof AppError &&
          (error.code === 'SOURCE_CHANGED' ||
            error.code === 'EXPORT_INDEX' ||
            error.code.startsWith('ENGINE_') ||
            error.code === 'TASK_CANCELLED');
        const check = async () => {
          invariant(!signal.aborted, 'TASK_CANCELLED', '目录导出已取消');
          invariant(
            (await this.native.sessionToken(evidenceId)) === record.session,
            'ENGINE_SESSION_CLOSED',
            '目录导出所属会话或视图已变化',
          );
        };
        try {
          const prepared = await this.evidence.prepared(evidenceId);
          record.sourceFingerprint = prepared.sourceFingerprint;
          record.session = await this.native.sessionToken(evidenceId);
          await check();
          result.destination = await this.output.prepare(
            parent,
            id,
            this.repository.listEvidence(),
          );
          const content = this.output.child(result.destination, 'contents', new Set());
          await this.output.directory(content, this.repository.listEvidence());
          ledger.add('directories', { nodeId, relativePath: 'contents', name: '', deleted: false });
          const queue = [{ nodeId, target: content, relative: 'contents' }];
          const visited = new Set<string>();
          for (let index = 0; index < queue.length; index++) {
            const directory = queue[index];
            if (visited.has(directory.nodeId)) {
              ledger.add('issues', { nodeId: directory.nodeId, error: '重复目录节点，未跟随' });
              continue;
            }
            visited.add(directory.nodeId);
            const used = new Set<string>();
            const cursors = new Set<string>();
            let cursor: string | null = null;
            let page = 0;
            try {
              do {
                await check();
                progress(`枚举 ${directory.relative}`);
                const listing = await this.native.list(
                  prepared,
                  directory.nodeId,
                  page++,
                  500,
                  cursor,
                );
                await check();
                if (listing.truncated)
                  ledger.add('issues', {
                    nodeId: directory.nodeId,
                    error: '原生目录枚举达到上限，结果不完整',
                  });
                for (const node of listing.items) {
                  if (
                    (node.kind !== 'directory' && node.kind !== 'file') ||
                    /^part:\d+$/.test(node.path)
                  ) {
                    ledger.add('issues', {
                      nodeId: node.path,
                      error: '未跟随链接、特殊节点或其他分区',
                    });
                    continue;
                  }
                  const target = this.output.child(directory.target, node.name, used);
                  // Relative names are generated by the output adapter, not reconstructed from source paths.
                  const relative = `${directory.relative}/${target.slice(directory.target.length + 1)}`;
                  if (node.kind === 'directory') {
                    try {
                      await this.output.directory(target, this.repository.listEvidence());
                      ledger.add('directories', {
                        nodeId: node.path,
                        relativePath: relative,
                        name: node.name,
                        deleted: node.deleted,
                        node,
                      });
                      queue.push({ nodeId: node.path, target, relative });
                    } catch (error) {
                      ledger.add('issues', { nodeId: node.path, error: errorMessage(error) });
                    }
                  } else {
                    const item: BatchResult['items'][number] = {
                      index: ledger.counts.items,
                      nodeId: node.path,
                      state: 'not-started',
                      relativePath: relative,
                      selection: node.native
                        ? {
                            node,
                            source: node.native,
                            engine: listing.engine,
                            displayPath: relative,
                          }
                        : undefined,
                    };
                    ledger.add('items', item);
                  }
                }
                cursor = listing.nextCursor ?? null;
                invariant(!cursor || !cursors.has(cursor), 'INCOMPLETE_RESULT', '目录分页游标重复');
                if (cursor) cursors.add(cursor);
              } while (cursor);
            } catch (error) {
              if (fatal(error)) throw error;
              ledger.add('issues', { nodeId: directory.nodeId, error: errorMessage(error) });
            }
          }
          ledger.flush();
          result.enumerationComplete = ledger.counts.issues === 0;
          result.total = ledger.counts.items;
          progress('枚举完成，开始核验导出');
          for (const item of this.repository.exports.items(id)) {
            await check();
            try {
              const operation = await this.files.run(
                this.id(),
                this.now(),
                evidenceId,
                item.nodeId,
                this.output.fromRelative(result.destination, item.relativePath!),
                signal,
                (bytes, total) => progress(item.relativePath, bytes, total),
                { batch: { id, index: item.index, total: result.total } },
              );
              item.operation = operation;
              item.historySaved = true;
              item.state = operation.state;
              result.completed++;
              result[
                operation.state === 'succeeded'
                  ? 'succeeded'
                  : operation.state === 'cancelled'
                    ? 'cancelled'
                    : 'failed'
              ]++;
              progress();
              if (operation.state === 'cancelled')
                throw new AppError('TASK_CANCELLED', operation.error ?? '已取消');
              if (
                operation.errorCode &&
                (operation.errorCode === 'SOURCE_CHANGED' ||
                  operation.errorCode.startsWith('ENGINE_') ||
                  operation.errorCode === 'INCOMPLETE_RESULT')
              )
                throw new AppError(operation.errorCode, operation.error ?? '原生读取失败');
            } catch (error) {
              if (error instanceof FileOperationSaveError) {
                item.operation = error.record;
                item.historySaved = false;
                item.state = 'failed';
                item.error = errorMessage(error);
                ledger.fail(item);
                result.completed++;
                result.failed++;
              }
              throw error;
            }
          }
          result.state = result.failed || ledger.counts.issues ? 'failed' : 'succeeded';
          if (result.state === 'failed')
            result.error = `${result.failed} 个文件失败，${ledger.counts.issues} 项目录问题`;
        } catch (error) {
          result.state =
            signal.aborted || (error instanceof AppError && error.code === 'TASK_CANCELLED')
              ? 'cancelled'
              : 'failed';
          result.error = errorMessage(error);
        }
        result.total = ledger.counts.items;
        record.finishedAt = this.now();
        if (result.destination) {
          try {
            result.manifest = await this.output.manifest(
              result.destination,
              legacyManifest ? record : { ...record, formatVersion: '2.0' },
              this.repository.listEvidence(),
              ledger.sections(legacyManifest, true),
            );
          } catch (error) {
            result.state = 'failed';
            result.error = `导出结果已保留，清单保存失败：${errorMessage(error)}`;
          }
        }
        try {
          ledger.finish(result, record);
        } catch (error) {
          result.state = 'failed';
          result.error = `结果已保留，整次操作历史保存失败：${errorMessage(error)}`;
        }
        progress();
        return result;
      },
      'directory-export',
    );
  }
}
