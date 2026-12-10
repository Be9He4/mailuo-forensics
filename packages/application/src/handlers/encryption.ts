import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';

export const isEncryptionRequest = operationGroup(
  'bitlocker.status',
  'bitlocker.select',
  'bitlocker.unlock',
  'ios.status',
  'ios.view',
  'ios.unlock',
);

export async function handleEncryption(
  ctx: OperationContext,
  request: GroupRequest<typeof isEncryptionRequest>,
) {
  const { bitlocker, ios } = ctx;
  let data;
  switch (request.operation) {
    case 'bitlocker.status':
      data = (await bitlocker.status(
        request.evidenceId,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'bitlocker.select':
      data = (await bitlocker.select(
        request.evidenceId,
        request.partitionId,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'bitlocker.unlock':
      data = (await bitlocker.start(
        request.evidenceId,
        request.partitionId,
        request.recoveryPassword,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'ios.status':
      data = (await ios.status(
        request.evidenceId,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'ios.view':
      data = (await ios.view(
        request.evidenceId,
        request.view,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'ios.unlock':
      data = (await ios.start(
        request.evidenceId,
        request.password,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    default:
      request satisfies never;
  }
  return data;
}
