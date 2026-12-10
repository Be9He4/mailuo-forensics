import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';
import { invariant } from '@domain/errors';
import { exportBookmarkList } from '@adapters/bookmark-output';

export const isInvestigationRequest = operationGroup(
  'assistant.settings',
  'assistant.configure',
  'assistant.get',
  'assistant.preview',
  'assistant.confirm',
  'assistant.generate',
  'assistant.cancel',
  'assistant.review',
  'investigation.get',
  'investigation.change',
  'investigation.locate',
  'reports.export',
  'bookmarks.list',
  'bookmarks.export',
  'bookmarks.save',
  'bookmarks.note',
  'bookmarks.remove',
  'bookmarks.locate',
);

export async function handleInvestigation(
  ctx: OperationContext,
  request: GroupRequest<typeof isInvestigationRequest>,
) {
  const { assistant, bookmarks, investigation, reports, repository, response, tasks } = ctx;
  let data;
  switch (request.operation) {
    case 'assistant.settings':
    case 'assistant.configure':
    case 'assistant.get':
    case 'assistant.preview':
    case 'assistant.confirm':
    case 'assistant.generate':
    case 'assistant.cancel':
    case 'assistant.review':
      data = (await assistant.invoke(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'investigation.get':
      data = (await investigation.get(
        request.caseId,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'investigation.change':
      if (request.change.kind === 'add' && 'evidenceId' in request.change.target)
        tasks.assertNoBatch(request.change.target.evidenceId);
      data = (await investigation.change(
        request.caseId,
        request.change,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'investigation.locate':
      data = (await investigation.locate(
        request.caseId,
        request.itemId,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'reports.export':
      invariant(
        response.mode === 'read-only-case',
        'REPORT_MODE_FORBIDDEN',
        '请在只读案件模式下生成报告',
      );
      data = (await reports.export(request)) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'bookmarks.list':
      data = bookmarks.list(request.caseId) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'bookmarks.export':
      data = (await exportBookmarkList(
        bookmarks.exportSelection(request.caseId, request.bookmarkIds),
        request.destination,
        repository.listEvidence(),
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'bookmarks.save':
      tasks.assertEvidenceIdle(request.evidenceId);
      data = (await bookmarks.save(request)) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'bookmarks.note':
      data = bookmarks.note(
        request.caseId,
        request.bookmarkId,
        request.note,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'bookmarks.remove':
      data = bookmarks.remove(
        request.caseId,
        request.bookmarkId,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'bookmarks.locate':
      tasks.assertEvidenceIdle(request.evidenceId);
      data = (await bookmarks.locate(
        request.caseId,
        request.evidenceId,
        request.bookmarkId,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    default:
      request satisfies never;
  }
  return data;
}
