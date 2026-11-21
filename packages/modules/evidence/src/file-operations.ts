import type { FileOperationRecord, FileProgress } from '@contracts';
import type { NativeEvidencePort, WorkspaceRepository } from '@domain/ports';
import { AppError, errorMessage, invariant } from '@domain/errors';
import type { EvidenceService } from './service';

export class FileOperationSaveError extends AppError {
  constructor(
    public readonly record: FileOperationRecord,
    cause: unknown,
  ) {
    super(
      'RESULT_SAVE_FAILED',
      `${record.result?.destination ? `目标文件已生成：${record.result.destination}；` : ''}操作记录保存失败：${errorMessage(cause)}`,
    );
  }
}

export class FileOperationService {
  constructor(
    private readonly evidence: EvidenceService,
    private readonly repository: WorkspaceRepository,
    private readonly native: NativeEvidencePort,
    private readonly now: () => string,
    private readonly baseline: unknown,
  ) {}

  async run(
    id: string,
    startedAt: string,
    evidenceId: string,
    nodeId: string,
    destination: string | undefined,
    signal: AbortSignal,
    progress: FileProgress,
    options: {
      batch?: FileOperationRecord['batch'];
      destinationFor?: (context: NonNullable<FileOperationRecord['context']>) => string;
    } = {},
  ): Promise<FileOperationRecord> {
    const source = this.evidence.require(evidenceId);
    if (source.kind !== 'native') throw new AppError('NOT_NATIVE', '单文件导出入口仅用于原生检材');
    const record: FileOperationRecord = {
      id,
      caseId: source.caseId,
      evidenceId,
      mode: destination ? 'export' : 'hash',
      state: 'failed',
      startedAt,
      finishedAt: '',
      sourcePath: source.sourcePath,
      sourceFingerprint: source.sourceFingerprint,
      nodeId,
      displayPath: nodeId,
      destination,
      baseline: this.baseline,
      batch: options.batch,
    };
    try {
      const prepared = await this.evidence.prepared(evidenceId);
      record.sourceFingerprint = prepared.sourceFingerprint;
      record.context = await this.native.context(prepared, nodeId);
      invariant(
        record.context.node.kind === 'file',
        'NODE_CONTEXT',
        '批量与单文件操作只接受普通文件',
      );
      if (options.destinationFor) destination = options.destinationFor(record.context);
      record.destination = destination;
      record.displayPath = record.context.displayPath ?? record.context.node.name;
      record.result = destination
        ? await this.native.export(
            prepared,
            nodeId,
            destination,
            this.repository.listEvidence(),
            signal,
            progress,
          )
        : await this.native.hash(prepared, nodeId, signal, progress);
      record.destination = record.result.destination;
      record.displayPath = record.result.displayPath ?? record.displayPath;
      record.state = 'succeeded';
      if (record.result.outputVerified) record.verifiedAt = this.now();
    } catch (error) {
      record.state =
        error instanceof AppError && error.code === 'TASK_CANCELLED' ? 'cancelled' : 'failed';
      record.error = errorMessage(error);
      record.errorCode = error instanceof AppError ? error.code : 'IO_ERROR';
    }
    record.finishedAt = this.now();
    try {
      this.repository.insertFileOperation(record);
    } catch (error) {
      throw new FileOperationSaveError(record, error);
    }
    return record;
  }
}
