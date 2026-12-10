import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';
import { checkedStreamTarget, verifiedStreamOutput } from '@adapters/stream-output';
import { mactimeSummary, imageMultiDigest } from '@contracts';
import { AppError } from '@domain/errors';

export const isNativeFilesRequest = operationGroup(
  'evidence.multiHash',
  'indexes.delete',
  'evidence.dockerBuild',
  'ios.audit',
  'evidence.driveLetters',
  'evidence.info',
  'files.textPreview',
  'files.contentStat',
  'files.nativeMediaCreate',
  'files.nativeMediaRelease',
  'files.recognitionBuild',
  'files.qrScan',
  'files.ocrScan',
  'files.tree',
  'indexes.lookupMeta',
  'evidence.dockerStatus',
  'evidence.digestsSave',
  'evidence.fileTypesSave',
  'evidence.tagsEdit',
  'evidence.tagsReplace',
  'cases.nativeOptionsSave',
  'files.multiHash',
  'evidence.digestsList',
  'evidence.digestsGet',
  'evidence.fileTypesList',
  'evidence.fileTypesGet',
  'evidence.tagsList',
  'evidence.tagsGet',
  'cases.nativeOptionsList',
  'files.mactimeExport',
  'files.streams',
  'files.streamPreview',
  'files.dirStats',
  'files.ext4Journal',
  'files.ext4JournalBlocks',
  'files.streamExport',
);

export async function handleNativeFiles(
  ctx: OperationContext,
  request: GroupRequest<typeof isNativeFilesRequest>,
  takeLease: () => (() => void) | undefined,
) {
  const { dataRoot, evidence, lockSource, native, now, repository, diskAdmission, tasks } = ctx;
  let data;
  switch (request.operation) {
    case 'evidence.multiHash': {
      const record = evidence.require(request.evidenceId);
      if (record.kind !== 'native') throw new AppError('NOT_NATIVE', '整盘哈希需要原生镜像');
      tasks.assertEvidenceIdle(record.id);
      const token = await native.sessionToken(record.id, { bindView: true });
      tasks.assertEvidenceIdle(record.id);
      const task = tasks.start(
        '整盘多算法哈希',
        async () => {
          if ((await native.sessionToken(record.id, { bindView: true })) !== token)
            throw new AppError('NATIVE_VIEW_CHANGED', '哈希所属检材视图已切换');
          const result = imageMultiDigest.parse(await evidence.inspectTools(request));
          return JSON.stringify({ ...result, readFaultPolicy: request.readFaultPolicy });
        },
        record.caseId,
        true,
        record.id,
        {
          disk: diskAdmission(record.id),
          journalKind: 'image-multi-hash',
          cancellable: false,
          outcome: (result) =>
            imageMultiDigest.parse(JSON.parse(result)).readFaultsDetected ? 'partial' : 'succeeded',
        },
      );
      const release = takeLease();
      void tasks.completion(task.id).then(release, release);
      data = task satisfies OperationResultMap[typeof request.operation];
      break;
    }
    case 'indexes.delete':
    case 'evidence.dockerBuild':
      tasks.assertEvidenceIdle(request.evidenceId);
      data = (await evidence.inspectTools(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'ios.audit': {
      tasks.assertEvidenceIdle(request.evidenceId);
      const unlock = await lockSource(request.evidenceId);
      try {
        tasks.assertEvidenceIdle(request.evidenceId);
        data = (await evidence.inspectTools(
          request,
        )) satisfies OperationResultMap[typeof request.operation];
      } finally {
        unlock();
      }
      break;
    }
    case 'evidence.driveLetters':
      tasks.assertEvidenceIdle(request.evidenceId);
      data = (await evidence.inspectTools(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'evidence.info':
    case 'files.textPreview':
    case 'files.contentStat':
    case 'files.nativeMediaCreate':
    case 'files.nativeMediaRelease':
    case 'files.recognitionBuild':
    case 'files.qrScan':
    case 'files.ocrScan':
    case 'files.tree':
    case 'indexes.lookupMeta':
    case 'evidence.dockerStatus':
      data = (await evidence.inspectTools(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'evidence.digestsSave':
    case 'evidence.fileTypesSave':
    case 'evidence.tagsEdit':
    case 'evidence.tagsReplace':
    case 'cases.nativeOptionsSave':
      tasks.assertEvidenceIdle(request.evidenceId);
      data = (await evidence.caseFacts(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.multiHash':
    case 'evidence.digestsList':
    case 'evidence.digestsGet':
    case 'evidence.fileTypesList':
    case 'evidence.fileTypesGet':
    case 'evidence.tagsList':
    case 'evidence.tagsGet':
    case 'cases.nativeOptionsList':
      data = (await evidence.caseFacts(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.mactimeExport': {
      const record = evidence.requireBrowseTools(request.evidenceId);
      tasks.assertEvidenceIdle(record.id);
      const getView = () => native.sessionToken(record.id, { bindView: true });
      const token = await getView();
      const checkTarget = (path: string) =>
        checkedStreamTarget(path, dataRoot, repository.listEvidence());
      const target = await checkTarget(request.destination);
      const assertView = async () => {
        if ((await getView()) !== token)
          throw new AppError('NATIVE_VIEW_CHANGED', 'mactime 导出所属检材视图已切换');
      };
      tasks.assertEvidenceIdle(record.id);
      const task = tasks.start(
        '导出 mactime bodyfile',
        async (_, progress) => {
          let summary: ReturnType<typeof mactimeSummary.parse> | undefined;
          const receipt = await verifiedStreamOutput(
            target,
            async (destination) => {
              await assertView();
              summary = mactimeSummary.parse(
                await evidence.browseTools({ ...request, destination }),
              );
              if (summary.cancelled)
                throw new AppError('TASK_CANCELLED', '原生 mactime 导出已取消');
              progress(summary.bytesWritten, summary.bytesWritten);
              return summary.bytesWritten;
            },
            async () => {
              if ((await checkTarget(target)) !== target)
                throw new AppError('UNSAFE_PATH', '导出目录已切换');
              await assertView();
            },
            now,
          );
          return JSON.stringify({ ...summary!, ...receipt });
        },
        record.caseId,
        true,
        record.id,
        { disk: diskAdmission(record.id), journalKind: 'mactime-export', cancellable: false },
      );
      const release = takeLease();
      void tasks.completion(task.id).then(release, release);
      data = task satisfies OperationResultMap[typeof request.operation];
      break;
    }
    case 'files.streams':
    case 'files.streamPreview':
    case 'files.dirStats':
    case 'files.ext4Journal':
    case 'files.ext4JournalBlocks':
      data = (await evidence.filesystemForensics(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'files.streamExport': {
      const record = evidence.requireFilesystemForensics(request.evidenceId);
      tasks.assertEvidenceIdle(record.id);
      const token = await native.sessionToken(record.id, { bindView: true });
      const target = await checkedStreamTarget(
        request.destination,
        dataRoot,
        repository.listEvidence(),
      );
      const assertView = async () => {
        if ((await native.sessionToken(record.id, { bindView: true })) !== token)
          throw new AppError('NATIVE_VIEW_CHANGED', '命名数据流所属视图已切换');
      };
      tasks.assertEvidenceIdle(record.id);
      data = tasks.start(
        `导出命名数据流 · ${request.streamName}`,
        async () =>
          JSON.stringify(
            await verifiedStreamOutput(
              target,
              async (destination) => {
                await assertView();
                return evidence.filesystemForensics({ ...request, destination });
              },
              async () => {
                await assertView();
                const current = await checkedStreamTarget(
                  target,
                  dataRoot,
                  repository.listEvidence(),
                );
                if (current !== target) throw new AppError('UNSAFE_PATH', '导出目录已切换');
              },
              now,
            ),
          ),
        record.caseId,
        true,
        record.id,
        { journalKind: 'stream-export', cancellable: false },
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    }
    default:
      request satisfies never;
  }
  return data;
}
