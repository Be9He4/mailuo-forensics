import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';

export const isDeliveryRequest = operationGroup(
  'delivery.prepare',
  'delivery.page',
  'delivery.export',
);

export async function handleDelivery(
  ctx: OperationContext,
  request: GroupRequest<typeof isDeliveryRequest>,
) {
  const { delivery } = ctx;
  let data;
  switch (request.operation) {
    case 'delivery.prepare':
      data = delivery.prepare(
        request.caseId,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'delivery.page':
      data = delivery.page(
        request.caseId,
        request.snapshotId,
        request.section,
        request.page,
        request.pageSize,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'delivery.export':
      data = delivery.export(
        request.caseId,
        request.snapshotId,
        request.destination,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    default:
      request satisfies never;
  }
  return data;
}
