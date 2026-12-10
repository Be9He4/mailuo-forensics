import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';
import { invariant } from '@domain/errors';

export const isMemoryRequest = operationGroup(
  'memory.engines',
  'memory.list',
  'memory.register',
  'memory.start',
  'memory.export',
  'memory.cancel',
  'memory.page',
);

export async function handleMemory(
  ctx: OperationContext,
  request: GroupRequest<typeof isMemoryRequest>,
) {
  const { memory, response } = ctx;
  let data;
  switch (request.operation) {
    case 'memory.engines':
      data = (await memory.engines()) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'memory.list':
      data = (await memory.list(
        request.caseId,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'memory.register':
    case 'memory.start':
    case 'memory.export':
      invariant(
        response.mode === 'read-only-case',
        'MEMORY_MODE_FORBIDDEN',
        '请在只读案件模式下使用离线内存分析',
      );
      data = (
        request.operation === 'memory.register'
          ? await memory.register(request.caseId, request.path, request.raw)
          : request.operation === 'memory.start'
            ? await memory.start(request.caseId, request.imageId, request.input)
            : await memory.export(
                request.caseId,
                request.runId,
                request.destination,
                request.format,
              )
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'memory.cancel':
      data = (await memory.cancel(
        request.caseId,
        request.runId,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'memory.page':
      data = (await memory.page(
        request.caseId,
        request.runId,
        request.page,
        request.pageSize,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    default:
      request satisfies never;
  }
  return data;
}
