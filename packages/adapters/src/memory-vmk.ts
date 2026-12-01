import { z } from 'zod';
import {
  derivedImage,
  memoryMaxRows,
  type EvidenceRecord,
  type MemoryEngineDescriptor,
} from '@contracts';
import { errorMessage, invariant } from '@domain/errors';
import { assertRaidCryptoFile, cryptoTimeout, scanNativeVmks } from './native-raid-crypto';
import { checkedNativeReply as checked } from './native-reply';
import type { LovelyCarveSession } from './lovelycarve';
import type { MemoryVmk } from './memory-analysis';
import { memoryPathOverlap, withMemoryFile } from './memory-probe';

const versionSchema = z.object({ version: z.string().min(1) });

export function memoryVmkAdapter(
  sessionFactory: () => LovelyCarveSession,
  disk: (caseId: string, id: string) => EvidenceRecord,
  roots: () => string[],
  acquire: (paths: string[], signal: AbortSignal) => Promise<() => void>,
): MemoryVmk {
  const describe = async (session: LovelyCarveSession) => {
    const raw = await session.request('system get');
    const version = checked(versionSchema, raw).version;
    // Require advertised LC-107, not only a successful generic CLI handshake.
    const commands = checked(
      z.array(z.object({ command: z.string() })),
      await session.request('cli search', { query: 'bitlocker vmks scan' }),
    );
    invariant(
      commands.some(({ command }) => command === 'lovelycarve-cli bitlocker vmks scan'),
      'MEMORY_ENGINE_UNAVAILABLE',
      '原生 CLI 未声明 LC-107 VMK 扫描。',
    );
    return version;
  };
  return {
    async describe(): Promise<MemoryEngineDescriptor> {
      const session = sessionFactory();
      try {
        const version = await describe(session);
        return {
          id: 'lovelycarve-lc107',
          state: 'available',
          version,
          symbols: 'not-required',
          plugins: ['vmk-scan'],
          detail: 'LC-107 已声明；需另选本案已登记的 BitLocker 磁盘检材与分区。',
        };
      } catch (error) {
        return {
          id: 'lovelycarve-lc107',
          state: 'unavailable',
          version: null,
          symbols: 'not-required',
          plugins: [],
          detail: 'LC-107 不可用：' + errorMessage(error),
        };
      } finally {
        await session.close();
      }
    },
    async scan(image, path, target, signal) {
      const record = disk(image.caseId, target.diskEvidenceId);
      assertRaidCryptoFile(record, image.caseId);
      invariant(
        !memoryPathOverlap(image.path, record.sourcePath),
        'MEMORY_VMK_TARGET',
        '目标磁盘必须与内存镜像分开登记',
      );
      const release = await acquire([image.path, record.sourcePath], signal);
      try {
        return await withMemoryFile(
          record.sourcePath,
          roots(),
          undefined,
          signal,
          async (file, _size, diskPath) => {
            const info = await file.stat({ bigint: true });
            const fp = record.sourceFingerprint!;
            invariant(
              fp.device === String(info.dev) &&
                fp.fileId === String(info.ino) &&
                fp.size === String(info.size) &&
                fp.mtimeNs === String(info.mtimeNs),
              'MEMORY_VMK_TARGET',
              '目标磁盘文件与登记指纹不符',
            );
            const session = sessionFactory();
            let stopping: Promise<void> | undefined;
            const abort = () => {
              stopping = session.stopRequest();
              void stopping.catch(() => {});
            };
            signal.addEventListener('abort', abort, { once: true });
            try {
              signal.throwIfAborted();
              const engineVersion = await describe(session);
              const opened = checked(
                derivedImage,
                await session.request('images open', { path: diskPath }),
              );
              invariant(
                opened.partitions.some(
                  (p) => p.id === target.partitionId && p.kind.toLowerCase() === 'bitlocker',
                ),
                'MEMORY_VMK_TARGET',
                '目标磁盘分区不是已识别的 BitLocker 分区',
              );
              const result = await scanNativeVmks(
                (args) =>
                  session.request(
                    'bitlocker vmks scan',
                    { ...args, imageId: opened.id },
                    cryptoTimeout,
                  ),
                target.partitionId,
                path,
              );
              const partial = result.candidates.length > memoryMaxRows;
              return {
                engineVersion,
                partial,
                warnings: partial ? [`仅保存前 ${memoryMaxRows} 条 VMK 候选定位。`] : [],
                rows: result.candidates.slice(0, memoryMaxRows).map((row) => {
                  invariant(
                    BigInt(row.offset) < BigInt(image.size),
                    'ENGINE_SCHEMA',
                    'LC-107 候选偏移超出镜像',
                  );
                  return {
                    title: 'BitLocker VMK 候选 · ' + row.offset,
                    fileOffset: row.offset,
                    byteLength: '1',
                    limitation: 'LC-107 候选起点，未保存密钥材料；候选不代表卷已解锁。',
                    fields: {
                      offset: row.offset,
                      typeFlag: row.typeFlag,
                      keyType: row.keyType,
                      partitionId: result.partitionId,
                      diskEvidenceId: record.id,
                    },
                  };
                }),
              };
            } finally {
              signal.removeEventListener('abort', abort);
              await (stopping ?? session.close());
            }
          },
        );
      } finally {
        release();
      }
    },
  };
}
