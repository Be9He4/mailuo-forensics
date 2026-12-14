import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';
import { AppError } from '@domain/errors';

export const isFileOperationsRequest = operationGroup(
  'files.hash',
  'files.operationSummaries',
  'evidence.operationSummaries',
  'files.operationDetail',
  'evidence.operationDetail',
  'exports.items',
  'files.export',
  'evidence.hash',
  'files.exportDirectory',
  'evidence.operations',
  'files.batchHash',
  'files.batchExport',
  'files.operations',
  'tasks.get',
  'tasks.cancel',
);

export async function handleFileOperations(
  ctx: OperationContext,
  request: GroupRequest<typeof isFileOperationsRequest>,
) {
  const {
    batches,
    cases,
    directoryExports,
    evidence,
    evidenceHashes,
    fileOperations,
    native,
    repository,
    diskAdmission,
    tasks,
  } = ctx;
  let data;
  switch (request.operation) {
    case 'files.operationSummaries':
    case 'evidence.operationSummaries':
    case 'files.operationDetail':
    case 'evidence.operationDetail':
    case 'exports.items': {
      const record = repository.getEvidence(request.evidenceId);
      if (!record) throw new AppError('EVIDENCE_NOT_FOUND', '未找到检材');
      return repository.exports.history(record, request);
    }
    case 'files.hash': {
      const record = evidence.require(request.evidenceId);
      if (record.kind === 'native') {
        const context = await native.context(record, request.path);
        data = tasks.startFile(
          `SHA-256 · ${context.displayPath ?? context.node.name}`,
          record.caseId,
          request.evidenceId,
          (id, startedAt, signal, progress) =>
            fileOperations.run(
              id,
              startedAt,
              request.evidenceId,
              request.path,
              undefined,
              signal,
              progress,
            ),
          'file-hash',
        ) satisfies OperationResultMap[typeof request.operation];
      } else
        data = tasks.start(
          `SHA-256 · ${request.path}`,
          (signal, progress) => evidence.hash(request.evidenceId, request.path, signal, progress),
          record.caseId,
          false,
          record.id,
          { journalKind: 'file-hash' },
        ) satisfies OperationResultMap[typeof request.operation];
      break;
    }
    case 'files.export': {
      const record = evidence.require(request.evidenceId);
      if (record.kind !== 'native')
        throw new AppError('NOT_NATIVE', '此增量的文件导出仅接入原生检材');
      const context = await native.context(record, request.path);
      data = tasks.startFile(
        `导出 · ${context.displayPath ?? context.node.name}`,
        record.caseId,
        record.id,
        (id, startedAt, signal, progress) =>
          fileOperations.run(
            id,
            startedAt,
            record.id,
            request.path,
            request.destination,
            signal,
            progress,
          ),
        'file-export',
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    }
    case 'evidence.hash':
      tasks.assertEvidenceIdle(request.evidenceId);
      data = evidenceHashes.start(
        request.evidenceId,
        request.scope,
        diskAdmission(request.evidenceId),
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.exportDirectory':
      data = directoryExports.start(
        request.evidenceId,
        request.path,
        request.destinationRoot,
        request.legacyManifest,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'evidence.operations':
      evidence.require(request.evidenceId);
      data = repository.listEvidenceOperations(
        request.evidenceId,
        request.page,
        request.pageSize,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.batchHash':
      data = batches.start(
        request.evidenceId,
        request.paths,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.batchExport':
      data = batches.start(
        request.evidenceId,
        request.paths,
        request.destinationRoot,
        request.legacyManifest,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.operations':
      cases.require(request.caseId);
      if (request.evidenceId && evidence.require(request.evidenceId).caseId !== request.caseId)
        throw new AppError('EVIDENCE_NOT_FOUND', '检材不属于当前案件');
      data = repository.listFileOperations(
        request.caseId,
        request.evidenceId,
        request.page,
        request.pageSize,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'tasks.get':
      data = tasks.get(request.taskId) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'tasks.cancel':
      data = tasks.cancel(request.taskId) satisfies OperationResultMap[typeof request.operation];
      break;
    default:
      request satisfies never;
  }
  return data;
}
