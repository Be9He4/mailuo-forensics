import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';

export const isPreviewRequest = operationGroup(
  'bcp.catalog',
  'bcp.rows',
  'files.csv',
  'files.realmSchema',
  'files.realmRows',
  'files.sqliteSchema',
  'files.sqliteRows',
  'files.sqliteRecovery',
);

export async function handlePreview(
  ctx: OperationContext,
  request: GroupRequest<typeof isPreviewRequest>,
) {
  const { evidence, lockSource } = ctx;
  let data;
  switch (request.operation) {
    case 'bcp.catalog':
      data = (await evidence.bcp(request.evidenceId, {
        kind: 'catalog',
      })) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'bcp.rows':
      data = (await evidence.bcp(request.evidenceId, {
        kind: 'rows',
        snapshotId: request.snapshotId,
        code: request.code,
        cursor: request.cursor,
      })) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.csv':
      data = (await evidence.csv(
        request.evidenceId,
        request.path,
        request.delimiter,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.realmSchema':
      data = (await evidence.realm(request.evidenceId, request.path, {
        kind: 'schema',
      })) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.realmRows':
      data = (await evidence.realm(request.evidenceId, request.path, {
        ...request,
        kind: 'rows',
      })) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.sqliteSchema':
      data = (await evidence.sqlite(request.evidenceId, request.path, {
        kind: 'schema',
        key: request.key,
        formatHint: request.formatHint,
      })) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.sqliteRows':
      data = (await evidence.sqlite(request.evidenceId, request.path, {
        ...request,
        kind: 'rows',
      })) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.sqliteRecovery': {
      const release = await lockSource(request.evidenceId);
      try {
        data = (await evidence.sqlite(request.evidenceId, request.path, {
          kind: 'recovery',
          key: request.key,
          formatHint: request.formatHint,
        })) satisfies OperationResultMap[typeof request.operation];
      } finally {
        release();
      }
      break;
    }
    default:
      request satisfies never;
  }
  return data;
}
