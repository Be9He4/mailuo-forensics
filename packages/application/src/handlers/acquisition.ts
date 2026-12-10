import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';
import { AppError } from '@domain/errors';

export const isAcquisitionRequest = operationGroup(
  'acquisition.collect',
  'acquisition.collection',
  'acquisition.collections',
  'acquisition.collectionLogs',
  'acquisition.importBundle',
  'acquisition.bundles',
  'acquisition.bundle',
  'acquisition.attachments',
  'acquisition.import',
  'acquisition.analyzeOffline',
  'acquisition.liveInspect',
  'acquisition.marks',
  'acquisition.exportSnapshot',
  'acquisition.summary',
  'acquisition.page',
  'acquisition.row',
  'acquisition.raw',
  'acquisition.get',
);

export async function handleAcquisition(
  ctx: OperationContext,
  request: GroupRequest<typeof isAcquisitionRequest>,
) {
  const {
    acquisition,
    bundles,
    collections,
    liveInspect,
    marks,
    offlineReports,
    repository,
    response,
    scope,
    tasks,
  } = ctx;
  let data;
  switch (request.operation) {
    case 'acquisition.collect': {
      if (response.mode === 'live-response')
        throw new AppError('WI_RESPONSE_MODE_FORBIDDEN', '请退出现场处置后再启动采集。');
      const job = collections.create(
        request.caseId,
        request.days,
        request.attachments,
        request.evtx,
      );
      data = tasks.startCollection(job, (signal, publish) =>
        collections.run(job, signal, publish),
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    }
    case 'acquisition.collection':
      data = collections.get(
        request.caseId,
        request.runId,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'acquisition.collections':
      data = repository.listCollectionJobs(
        request.caseId,
        request.page,
        request.pageSize,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'acquisition.collectionLogs':
      data = (await collections.logs(
        request.caseId,
        request.runId,
        request.stream,
        request.offset,
        request.length,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'acquisition.importBundle': {
      const record = bundles.create(request.caseId, request.path);
      data = tasks.startBundle(record.id, record.caseId, (signal, publish) =>
        bundles.run(record, signal, publish),
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    }
    case 'acquisition.bundles':
      data = repository.listBundles(
        request.caseId,
        request.reportId,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'acquisition.bundle':
      data = bundles.get(
        request.caseId,
        request.bundleId,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'acquisition.attachments':
      bundles.get(request.caseId, request.bundleId);
      data = repository.listAttachments(
        request.caseId,
        request.bundleId,
        request.page,
        request.pageSize,
        request.status,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'acquisition.import':
      data = (await acquisition.import(
        request.caseId,
        request.path,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'acquisition.analyzeOffline':
      data = (await offlineReports.run(request.caseId, request.reportId, {
        kind: 'analyze',
        referenceTime: request.referenceTime,
      })) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'acquisition.liveInspect':
      data = (await liveInspect.run(
        request.request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'acquisition.marks':
      data = (await marks.run(
        request.caseId,
        request.reportId,
        request.action,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'acquisition.exportSnapshot': {
      const { epoch } = scope();
      const caseMarks = request.includeCaseMarks
        ? await marks.run(request.caseId, request.reportId, { kind: 'list' })
        : undefined;
      data = (await offlineReports.run(request.caseId, request.reportId, {
        kind: 'export',
        format: request.format,
        destination: request.destination,
        ...(caseMarks ? { caseMarks } : {}),
      })) satisfies OperationResultMap[typeof request.operation];
      if (caseMarks && scope().epoch !== epoch)
        throw new AppError('WI_MARKS_STALE', '模式或案件已切换；导出结果未回显，请核对选定目录。');
      break;
    }
    case 'acquisition.summary':
      data = acquisition.reader.summary(
        request.caseId,
        request.reportId,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'acquisition.page':
      data = acquisition.reader.page(
        request.caseId,
        request.reportId,
        request.section,
        request.page,
        request.pageSize,
        request.query,
        request.severity,
        request.status,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'acquisition.row':
      data = acquisition.reader.row(
        request.caseId,
        request.reportId,
        request.section,
        request.index,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'acquisition.raw':
      data = acquisition.reader.raw(
        request.caseId,
        request.reportId,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'acquisition.get':
      data = acquisition.get(
        request.caseId,
        request.reportId,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    default:
      request satisfies never;
  }
  return data;
}
