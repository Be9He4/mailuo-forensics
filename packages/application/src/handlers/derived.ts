import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';
import { raidCryptoSourceIds } from '@adapters/native-raid-crypto';
import { checkedStreamTarget, verifiedStreamOutput } from '@adapters/stream-output';
import { lstat } from 'node:fs/promises';
import { AppError } from '@domain/errors';

export const isDerivedRequest = operationGroup(
  'evidence.derivedViews',
  'evidence.selectDerivedView',
  'filevault.inspect',
  'encryptedVolumes.unlock',
  'shadowCopies.list',
  'shadowCopies.open',
  'bitlocker.scanVmks',
  'bitlocker.unlockVmk',
  'raid.detect',
  'raid.assemble',
  'bitlocker.exportDecrypted',
);

export async function handleDerived(
  ctx: OperationContext,
  request: GroupRequest<typeof isDerivedRequest>,
  takeLease: () => (() => void) | undefined,
) {
  const {
    dataRoot,
    evidence,
    isClosed,
    lifecycle,
    native,
    now,
    repository,
    sequentialReads,
    diskAdmission,
    tasks,
  } = ctx;
  let data;
  switch (request.operation) {
    case 'evidence.derivedViews':
      data = (await evidence.raidCrypto(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'evidence.selectDerivedView':
      tasks.assertEvidenceIdle(request.evidenceId);
      data = (await evidence.raidCrypto(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'filevault.inspect':
    case 'encryptedVolumes.unlock':
    case 'shadowCopies.list':
    case 'shadowCopies.open':
    case 'bitlocker.scanVmks':
    case 'bitlocker.unlockVmk':
    case 'raid.detect':
    case 'raid.assemble': {
      const primary = evidence.require(request.evidenceId);
      const sourceIds = raidCryptoSourceIds(request);
      const members = [...new Set(sourceIds)].map((id) =>
        evidence.requireRaidCryptoSource(primary.caseId, id),
      );
      const locks: (() => void)[] = [];
      try {
        tasks.assertEvidenceIdle(primary.id);
        for (const member of members) {
          if (member.id !== primary.id)
            locks.push(lifecycle.enter(primary.caseId, member.id, true));
          tasks.assertEvidenceIdle(member.id);
        }
        const reader = await sequentialReads.tryAcquireSources(
          [primary, ...members].map((record) => record.sourcePath),
        );
        locks.push(reader);
        if (isClosed()) throw new AppError('WORKSPACE_CLOSED', '工作区已关闭');
        data = (await evidence.raidCrypto(
          request,
          sourceIds,
        )) satisfies OperationResultMap[typeof request.operation];
      } finally {
        locks.reverse().forEach((release) => release());
      }
      break;
    }
    case 'bitlocker.exportDecrypted': {
      const record = evidence.require(request.evidenceId);
      tasks.assertEvidenceIdle(record.id);
      await evidence.raidCrypto(request);
      const getView = () => native.sessionToken(record.id, { bindView: true });
      const token = await getView();
      const target = await checkedStreamTarget(
        request.destination,
        dataRoot,
        repository.listEvidence(),
      );
      tasks.assertEvidenceIdle(record.id);
      const task = tasks.start(
        '导出 BitLocker 明文镜像',
        async (signal, progress) => {
          const receipt = await verifiedStreamOutput(
            target,
            async (destination) => {
              signal.throwIfAborted();
              let writing = true;
              const timer = setInterval(() => {
                void lstat(destination, { bigint: true }).then(
                  (info) => {
                    if (writing && info.isFile()) progress(info.size.toString(), '');
                  },
                  () => {},
                );
              }, 300);
              try {
                const bytes = await evidence.raidCrypto({ ...request, destination }, [], signal);
                if (typeof bytes !== 'string')
                  throw new AppError('ENGINE_SCHEMA', '原生未返回导出字节数');
                progress(bytes, bytes);
                return bytes;
              } finally {
                writing = false;
                clearInterval(timer);
              }
            },
            async () => {
              if ((await getView()) !== token)
                throw new AppError('NATIVE_VIEW_CHANGED', '导出所属检材视图已切换');
              if (
                (await checkedStreamTarget(target, dataRoot, repository.listEvidence())) !== target
              )
                throw new AppError('UNSAFE_PATH', '导出目录已切换');
              signal.throwIfAborted();
            },
            now,
            undefined,
            signal,
          );
          return JSON.stringify({ ...receipt, partitionId: request.partitionId });
        },
        record.caseId,
        true,
        record.id,
        { disk: diskAdmission(record.id), journalKind: 'bitlocker-export', cancellable: true },
      );
      const release = takeLease();
      void tasks.completion(task.id).then(release, release);
      data = task satisfies OperationResultMap[typeof request.operation];
      break;
    }
    default:
      request satisfies never;
  }
  return data;
}
