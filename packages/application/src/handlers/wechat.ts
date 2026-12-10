import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';

export const isWechatRequest = operationGroup(
  'wechat.scan',
  'wechat.prepare',
  'wechat.runs',
  'wechat.page',
  'wechat.attachment',
  'wechat.export',
  'wechat.add',
);

export async function handleWechat(
  ctx: OperationContext,
  request: GroupRequest<typeof isWechatRequest>,
) {
  const { investigation, tasks, wechat, wechatCopies } = ctx;
  let data;
  switch (request.operation) {
    case 'wechat.scan':
      tasks.assertEvidenceIdle(request.evidenceId);
      data = (await wechat.scan(
        request.evidenceId,
        new AbortController().signal,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'wechat.prepare':
      tasks.assertEvidenceIdle(request.evidenceId);
      data = (await wechat.prepare(
        request.evidenceId,
        request.scanId,
        request.nodeId,
        request.key,
        new AbortController().signal,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'wechat.runs':
      data = (await wechatCopies.runs(
        wechat.owns(request.evidenceId).id,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'wechat.page':
      data = (await wechatCopies.page(
        wechat.owns(request.evidenceId).id,
        request.runId,
        request.table,
        request.filter,
        request.page,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'wechat.attachment':
      tasks.assertEvidenceIdle(request.evidenceId);
      data = (await wechat.attachment(
        request.evidenceId,
        request.runId,
        request.sourceTable,
        request.rowId,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'wechat.export':
      data = (await wechatCopies.export(
        wechat.owns(request.evidenceId).id,
        request.runId,
        request.table,
        request.filter,
        request.format,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'wechat.add':
      data = (await investigation.addRecords(
        request.caseId,
        request.targets,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    default:
      request satisfies never;
  }
  return data;
}
