import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';
import { nativeCaseSystemWrites } from '@contracts';
import { AppError } from '@domain/errors';

export const isCasesRequest = operationGroup(
  'cases.runtime',
  'cases.open',
  'cases.close',
  'cases.archive',
  'cases.restore',
  'cases.nativeOpen',
  'cases.nativeLock',
  'cases.nativeList',
  'system.pathsGet',
  'system.pathsReveal',
  'evidence.nativeImages',
  'cases.nativeEvidenceList',
  'cases.nativeEvidenceRemove',
  'cases.nativeRemove',
  'cases.nativeRename',
);

export async function handleCases(
  ctx: OperationContext,
  request: GroupRequest<typeof isCasesRequest>,
) {
  const {
    advanceCaseEpoch,
    archiving,
    cases,
    delivery,
    evidence,
    lifecycle,
    native,
    repository,
    requireActiveCase,
    response,
    tasks,
  } = ctx;
  let data;
  switch (request.operation) {
    case 'cases.runtime':
      data = (await lifecycle.runtime(
        request.caseId,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'cases.open':
      requireActiveCase(request.caseId);
      data = lifecycle.open(request.caseId) satisfies OperationResultMap[typeof request.operation];
      advanceCaseEpoch();
      break;
    case 'cases.close':
      requireActiveCase(request.caseId);
      response.leave();
      data = lifecycle.close(request.caseId) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'cases.archive': {
      const id = request.caseId;
      const record = cases.require(id);
      if (record.archivedAt) {
        data = record satisfies OperationResultMap[typeof request.operation];
        break;
      }
      requireActiveCase(id);
      response.leave();
      archiving.add(id);
      try {
        await tasks.completion(lifecycle.close(id).id);
        const state = await lifecycle.runtime(id);
        if (state.state !== 'closed')
          throw new AppError(
            'CASE_CLOSE_FAILED',
            state.resources
              .filter((r) => !r.released)
              .map((r) => `${r.resource}：${r.error ?? '未释放'}`)
              .join('；'),
          );
        data = cases.setArchived(id, true) satisfies OperationResultMap[typeof request.operation];
        delivery.invalidateCase(id);
      } finally {
        archiving.delete(id);
      }
      break;
    }
    case 'cases.restore': {
      const id = request.caseId;
      if (archiving.has(id)) throw new AppError('CASE_BUSY', '案件正在归档');
      const record = cases.require(id);
      if (!record.archivedAt) {
        data = record satisfies OperationResultMap[typeof request.operation];
        break;
      }
      data = cases.setArchived(id, false) satisfies OperationResultMap[typeof request.operation];
      lifecycle.open(id);
      delivery.invalidateCase(id);
      break;
    }
    case 'cases.nativeOpen':
      data = (await lifecycle.nativeOpen(
        request.caseId,
        request.evidenceId,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'cases.nativeLock':
      data = (await lifecycle.nativeLock(
        request.caseId,
        request.evidenceId,
        request.locked,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'cases.nativeList':
    case 'system.pathsGet':
    case 'system.pathsReveal':
      if (!native.nativeSystem) throw new AppError('UNSUPPORTED_OPERATION', '原生系统接口不可用');
      data = (await native.nativeSystem(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'evidence.nativeImages':
    case 'cases.nativeEvidenceList':
    case 'cases.nativeEvidenceRemove':
    case 'cases.nativeRemove':
    case 'cases.nativeRename': {
      const record = evidence.require(request.evidenceId);
      if (!native.nativeCaseSystem || record.kind !== 'native')
        throw new AppError('UNSUPPORTED_OPERATION', '本检材无法访问原生案件台账');
      if (nativeCaseSystemWrites.some((operation) => operation === request.operation))
        tasks.assertEvidenceIdle(record.id);
      const sources =
        request.operation === 'cases.nativeEvidenceList'
          ? repository
              .listEvidence()
              .filter((entry) => entry.caseId === record.caseId && entry.kind === 'native')
              .map((entry) => entry.sourcePath)
          : [];
      data = (await native.nativeCaseSystem(
        record,
        request,
        sources,
      )) satisfies OperationResultMap[typeof request.operation];
      if (
        request.operation === 'cases.nativeRemove' ||
        request.operation === 'cases.nativeEvidenceRemove'
      )
        await lifecycle.nativeRegistryChanged(record.caseId);
      break;
    }
    default:
      request satisfies never;
  }
  return data;
}
