import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';
import { csvOutputCheck } from '@adapters/csv-output-check';
import { checkedStreamTarget, verifiedStreamOutput } from '@adapters/stream-output';
import { lstat } from 'node:fs/promises';
import { nativeCsvResult, nativeRawResult } from '@contracts';
import { AppError } from '@domain/errors';

export const isSearchRequest = operationGroup(
  'searches.start',
  'searches.nativeHistory',
  'evidence.badRegions',
  'searches.delete',
  'searches.export',
  'evidence.exportRaw',
  'searches.history',
  'searches.historyPage',
  'searches.page',
  'searches.locate',
);

export async function handleSearch(
  ctx: OperationContext,
  request: GroupRequest<typeof isSearchRequest>,
  takeLease: () => (() => void) | undefined,
) {
  const { dataRoot, evidence, native, now, repository, searches, diskAdmission, tasks } = ctx;
  let data;
  switch (request.operation) {
    case 'searches.start': {
      tasks.assertNoBatch(request.evidenceId);
      data = searches.start(
        request.evidenceId,
        request.mode,
        request.query,
        request.encoding,
        request.volumeKey,
        request.mode === 'content' ? diskAdmission(request.evidenceId) : undefined,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    }
    case 'searches.nativeHistory':
    case 'evidence.badRegions':
      data = (await evidence.nativeExport(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'searches.delete':
      tasks.assertEvidenceIdle(request.evidenceId);
      data = (await evidence.nativeExport(
        request,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'searches.export':
    case 'evidence.exportRaw': {
      const record = evidence.require(request.evidenceId);
      if (record.kind !== 'native') throw new AppError('NOT_NATIVE', '此操作需要原生检材');
      tasks.assertEvidenceIdle(record.id);
      const raw = request.operation === 'evidence.exportRaw';
      const getView = () => native.sessionToken(record.id, { bindView: true });
      const token = await getView();
      const target = await checkedStreamTarget(
        request.destination,
        dataRoot,
        repository.listEvidence(),
      );
      tasks.assertEvidenceIdle(record.id);
      const task = tasks.start(
        raw ? '导出 RAW 镜像' : '导出搜索 CSV',
        async (signal, progress) => {
          let csv: ReturnType<typeof nativeCsvResult.parse> | undefined;
          let image: ReturnType<typeof nativeRawResult.parse> | undefined;
          const receipt = await verifiedStreamOutput(
            target,
            async (destination) => {
              signal.throwIfAborted();
              if (raw) {
                let writing = true;
                // JSONL doesn't emit progress for a blocking export; observe staged bytes.
                const timer = setInterval(() => {
                  void lstat(destination, { bigint: true }).then(
                    (info) => {
                      if (writing && info.isFile()) progress(info.size.toString(), '');
                    },
                    () => {},
                  );
                }, 300);
                try {
                  image = nativeRawResult.parse(
                    await evidence.nativeExport({ ...request, destination }, signal),
                  );
                  progress(image.bytesWritten, image.bytesWritten);
                  return image.bytesWritten;
                } finally {
                  writing = false;
                  clearInterval(timer);
                }
              }
              const result = await evidence.nativeExport({ ...request, destination }, signal);
              csv = nativeCsvResult.parse(result);
              return undefined;
            },
            async () => {
              if ((await getView()) !== token)
                throw new AppError('NATIVE_VIEW_CHANGED', '导出所属检材视图已切换');
              const current = await checkedStreamTarget(
                target,
                dataRoot,
                repository.listEvidence(),
              );
              if (current !== target) throw new AppError('UNSAFE_PATH', '导出目录已切换');
              signal.throwIfAborted();
            },
            now,
            raw ? undefined : csvOutputCheck(() => csv!.recordCount),
            signal,
          );
          if (image) {
            return JSON.stringify({
              ...image,
              ...receipt,
              mode: (raw ? request.mode : undefined) ?? 'source',
              readFaultPolicy: (raw ? request.readFaultPolicy : undefined) ?? 'zeroFillAndReport',
            });
          }
          const { outputPath: _, ...report } = csv!;
          return JSON.stringify({ ...report, ...receipt });
        },
        record.caseId,
        true,
        record.id,
        {
          disk: diskAdmission(record.id),
          journalKind: raw ? 'image-export' : 'search-export',
          cancellable: raw,
          outcome: (result) => (JSON.parse(result).readFaultsDetected ? 'partial' : 'succeeded'),
        },
      );
      const release = takeLease();
      void tasks.completion(task.id).then(release, release);
      data = task satisfies OperationResultMap[typeof request.operation];
      break;
    }
    case 'searches.history':
      data = searches.history(
        request.evidenceId,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'searches.historyPage':
      data = searches.historyPage(
        request.evidenceId,
        request.page,
        request.pageSize,
      ) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'searches.page':
      data = (await searches.page(
        request.searchId,
        request.cursor,
        request.pageSize,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'searches.locate':
      data = (await searches.locate(
        request.searchId,
        request.hit,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    default:
      request satisfies never;
  }
  return data;
}
