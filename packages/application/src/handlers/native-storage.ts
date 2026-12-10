import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';
import { type RecoveryScan, type RecoveryExport } from '@contracts';
import { AppError } from '@domain/errors';
import { checkedOutputDirectory, checkedOutputPath } from '@adapters/output-path';

export const isNativeStorageRequest = operationGroup(
  'disks.list',
  'mounts.create',
  'mounts.delete',
  'mounts.list',
  'mounts.share',
  'mounts.unshare',
  'mounts.pointsGet',
  'mounts.pointsList',
  'mounts.pointsCreate',
  'recovery.history',
  'recovery.pause',
  'recovery.resume',
  'recovery.delete',
  'recovery.options',
  'recovery.scan',
  'recovery.page',
  'recovery.preview',
  'recovery.export',
  'timeline.status',
  'timeline.build',
  'timeline.page',
  'timeline.types',
  'timeline.buckets',
  'timeline.range',
  'timeline.export',
  'timeline.locate',
  'timeline.usn',
);

export async function handleNativeStorage(
  ctx: OperationContext,
  request: GroupRequest<typeof isNativeStorageRequest>,
) {
  const { evidence, lockSource, native, repository, diskAdmission, tasks, windowsMounts } = ctx;
  let data;
  switch (request.operation) {
    case 'disks.list':
      data = (await windowsMounts.disks()) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'mounts.create':
    case 'mounts.delete':
    case 'mounts.list':
    case 'mounts.share':
    case 'mounts.unshare':
    case 'mounts.pointsGet':
    case 'mounts.pointsList':
    case 'mounts.pointsCreate':
      data = (await windowsMounts.run(
        evidence.require(request.evidenceId),
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'recovery.history':
    case 'recovery.pause':
    case 'recovery.resume':
    case 'recovery.delete':
    case 'recovery.options':
    case 'recovery.scan':
    case 'recovery.page':
    case 'recovery.preview':
    case 'recovery.export': {
      const record = evidence.require(request.evidenceId);
      const recovery = native.recovery?.bind(native);
      if (record.kind !== 'native' || !recovery)
        throw new AppError('RECOVERY_UNSUPPORTED', '此检材不能使用文件恢复');
      if (!['recovery.history', 'recovery.pause', 'recovery.resume'].includes(request.operation))
        tasks.assertEvidenceIdle(record.id);
      if (request.operation === 'recovery.scan' || request.operation === 'recovery.export') {
        const action =
          request.operation === 'recovery.export'
            ? {
                ...request,
                destination: await checkedOutputDirectory(
                  request.destination,
                  repository.listEvidence(),
                ),
              }
            : request;
        tasks.assertEvidenceIdle(record.id);
        data = tasks.start(
          action.operation === 'recovery.export'
            ? '导出恢复候选'
            : action.mode === 'ntfs'
              ? '扫描 NTFS 删除文件'
              : '按签名雕刻文件',
          async (signal, progress) =>
            JSON.stringify(await recovery(record, action, signal, progress)),
          record.caseId,
          action.operation === 'recovery.export',
          record.id,
          {
            disk: diskAdmission(record.id),
            journalKind: action.operation === 'recovery.scan' ? 'recovery-scan' : 'recovery-export',
            cancellable: action.operation === 'recovery.scan',
            outcome: (result) => {
              const observed = JSON.parse(result) as RecoveryScan | RecoveryExport;
              if ('recovered' in observed && !observed.recovered) return 'failed';
              return observed.warnings.length ? 'partial' : 'succeeded';
            },
          },
        ) satisfies OperationResultMap[typeof request.operation];
      } else if (request.operation === 'recovery.preview') {
        const unlock = await lockSource(record.id);
        try {
          tasks.assertEvidenceIdle(record.id);
          data = (await recovery(
            record,
            request,
          )) satisfies OperationResultMap[typeof request.operation];
        } finally {
          unlock();
        }
      } else {
        data = (await recovery(
          record,
          request,
        )) satisfies OperationResultMap[typeof request.operation];
      }
      break;
    }
    case 'timeline.status':
    case 'timeline.build':
    case 'timeline.page':
    case 'timeline.types':
    case 'timeline.buckets':
    case 'timeline.range':
    case 'timeline.export':
    case 'timeline.locate':
    case 'timeline.usn': {
      const record = evidence.require(request.evidenceId);
      if (record.kind !== 'native' || !native.timeline)
        throw new AppError('TIMELINE_UNSUPPORTED', '此检材不能使用 NTFS 时间线');
      if (request.operation === 'timeline.build' || request.operation === 'timeline.export') {
        tasks.assertEvidenceIdle(record.id);
        const action =
          request.operation === 'timeline.export'
            ? {
                ...request,
                destination: await checkedOutputPath(
                  request.destination,
                  repository.listEvidence(),
                ),
              }
            : request;
        data = tasks.start(
          request.operation === 'timeline.build' ? '建立 NTFS 时间线' : '导出 NTFS 时间线',
          async (signal) => JSON.stringify(await native.timeline!(record, action, signal)),
          record.caseId,
          true,
          record.id,
          { cancellable: false },
        ) satisfies OperationResultMap[typeof request.operation];
      } else {
        tasks.assertEvidenceIdle(record.id);
        data = (await native.timeline(
          record,
          request,
        )) satisfies OperationResultMap[typeof request.operation];
      }
      break;
    }
    default:
      request satisfies never;
  }
  return data;
}
