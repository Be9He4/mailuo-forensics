import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';
import { protocolVersion } from '@contracts';
import { AppError } from '@domain/errors';

export const isWorkspaceRequest = operationGroup(
  'workspace.get',
  'workspace.bootstrap',
  'workspace.cases',
  'workspace.caseData',
  'tasks.list',
  'cases.create',
  'cases.rename',
  'evidence.addDirectory',
  'evidence.detach',
  'evidence.addNative',
  'evidence.closeNative',
  'timezones.get',
  'timezones.set',
  'files.get',
  'files.list',
  'files.richPrepare',
  'files.richRelease',
  'files.preview',
  'engines.probe',
);

export async function handleWorkspace(
  ctx: OperationContext,
  request: GroupRequest<typeof isWorkspaceRequest>,
) {
  const {
    baseline,
    capabilities,
    cases,
    dataRoot,
    delivery,
    engines,
    evidence,
    lifecycle,
    probe,
    repository,
    richPreview,
    tasks,
  } = ctx;
  let data;
  switch (request.operation) {
    case 'workspace.bootstrap':
      return {
        protocolVersion,
        capabilities,
        engines,
        environment: { platform: process.platform, node: process.versions.node, dataRoot },
        baseline,
      } satisfies OperationResultMap[typeof request.operation];
    case 'workspace.cases':
      return {
        caseStates: lifecycle.summaries(),
        cases: repository.listCases(),
        counts: repository.evidenceCounts(),
      } satisfies OperationResultMap[typeof request.operation];
    case 'workspace.caseData':
      cases.require(request.caseId);
      return {
        evidence: repository.listEvidence(request.caseId),
        acquisitions: repository.listAcquisitions(request.caseId),
      } satisfies OperationResultMap[typeof request.operation];
    case 'tasks.list':
      return tasks.list(false) satisfies OperationResultMap[typeof request.operation];
    case 'workspace.get': {
      const includeStatic = request.includeStatic !== false;
      data = {
        protocolVersion,
        caseStates: lifecycle.summaries(),
        cases: repository.listCases(),
        evidence: repository.listEvidence(),
        acquisitions: repository.listAcquisitions(),
        tasks: tasks.list(request.taskDetails),
        capabilities: includeStatic ? capabilities : [],
        engines,
        environment: { platform: process.platform, node: process.versions.node, dataRoot },
        baseline: includeStatic ? baseline : {},
      } satisfies OperationResultMap[typeof request.operation];
      break;
    }
    case 'cases.create':
      data = cases.create(request.name) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'cases.rename':
      data = cases.rename(
        request.caseId,
        request.name,
      ) satisfies OperationResultMap[typeof request.operation];
      delivery.invalidateCase(request.caseId);
      break;
    case 'evidence.addDirectory':
      cases.require(request.caseId);
      data = (await evidence.addDirectory(
        request.caseId,
        request.path,
      )) satisfies OperationResultMap[typeof request.operation];
      delivery.invalidateCase(request.caseId);
      break;
    case 'evidence.detach': {
      const record = evidence.require(request.evidenceId);
      if (record.caseId !== request.caseId) throw new AppError('CASE_EVIDENCE', '检材不属于此案件');
      tasks.assertEvidenceIdle(record.id);
      await richPreview.closeEvidence(record.caseId, record.id);
      data = (await evidence.detach(
        record.caseId,
        record.id,
      )) satisfies OperationResultMap[typeof request.operation];
      delivery.invalidateCase(record.caseId);
      break;
    }
    case 'evidence.addNative':
      cases.require(request.caseId);
      data = (await evidence.addNative(
        request.caseId,
        request.path,
      )) satisfies OperationResultMap[typeof request.operation];
      delivery.invalidateCase(request.caseId);
      break;
    case 'evidence.closeNative': {
      const stoppingBatch = tasks.stopBatch(request.evidenceId);
      if (stoppingBatch) await stoppingBatch;
      const record = evidence.require(request.evidenceId);
      try {
        await richPreview.closeEvidence(record.caseId, record.id);
      } finally {
        data = (await evidence.closeNative(
          request.evidenceId,
        )) satisfies OperationResultMap[typeof request.operation];
      }
      break;
    }
    case 'timezones.get':
      data = (await evidence.timezonesGet(
        request.evidenceId,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'timezones.set':
      tasks.assertEvidenceIdle(request.evidenceId);
      data = (await evidence.timezonesSet(
        request.evidenceId,
        request.zone,
        request.scope,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.get':
      data = (await evidence.fileMetadata(
        request.evidenceId,
        request.path,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.list':
      data = (await evidence.list(
        request.evidenceId,
        request.path,
        request.page,
        request.pageSize,
        request.cursor,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.richPrepare':
      data = richPreview.prepare(
        request.evidenceId,
        request.path,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.richRelease':
      await richPreview.release(request.caseId, request.previewId);
      data = null satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.preview':
      data = (await evidence.preview(
        request.evidenceId,
        request.path,
        request.offset,
        request.length,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'engines.probe':
      data = (await probe()) satisfies OperationResultMap[typeof request.operation];
      break;
    default:
      request satisfies never;
  }
  return data;
}
