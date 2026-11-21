import { open, realpath, lstat } from 'node:fs/promises';
import { extname } from 'node:path';
import { createHash } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import type { EvidenceRecord, FileProgress } from '@contracts';
import type { SourceHashPort } from '@domain/ports';
import { invariant } from '@domain/errors';

/** Physical source-file bytes; no container decoding or unlocked partition mixing. */
export class SourceHashAdapter implements SourceHashPort {
  async hash(source: EvidenceRecord, signal: AbortSignal, progress: FileProgress) {
    const expected = source.sourceFingerprint;
    invariant(expected?.kind === 'file', 'HASH_SCOPE', '源文件哈希仅用于单个 RAW／VHDX 普通文件');
    invariant(
      ['.raw', '.img', '.dd', '.vhdx'].includes(extname(source.sourcePath).toLowerCase()),
      'HASH_SCOPE',
      '本轮源文件哈希仅接入单文件 RAW／VHDX',
    );
    const match = (stat: BigIntStats) =>
      invariant(
        stat.isFile() &&
          stat.dev.toString() === expected.device &&
          stat.ino.toString() === expected.fileId &&
          stat.size.toString() === expected.size &&
          stat.mtimeNs.toString() === expected.mtimeNs,
        'SOURCE_CHANGED',
        '检材源已变化，请恢复原源或以新路径登记',
      );
    const checkPath = async () => {
      invariant(
        (await realpath(source.sourcePath)) === expected.path,
        'SOURCE_CHANGED',
        '检材规范源路径已变化',
      );
      match(await lstat(source.sourcePath, { bigint: true }));
    };
    await checkPath();
    const handle = await open(source.sourcePath, 'r');
    let bytes = 0n;
    const hash = createHash('sha256');
    try {
      const before = await handle.stat({ bigint: true });
      match(before);
      const total = before.size.toString();
      progress('0', total, '读取物理源文件');
      const buffer = Buffer.alloc(4 * 1024 ** 2);
      while (bytes < before.size) {
        invariant(!signal.aborted, 'TASK_CANCELLED', '源文件哈希已取消');
        const length = Number(
          before.size - bytes > BigInt(buffer.length) ? BigInt(buffer.length) : before.size - bytes,
        );
        const { bytesRead } = await handle.read(buffer, 0, length, null);
        invariant(bytesRead === length, 'INCOMPLETE_RESULT', '源文件短读，未产生完整哈希');
        hash.update(buffer.subarray(0, bytesRead));
        bytes += BigInt(bytesRead);
        progress(bytes.toString(), total, '读取物理源文件');
      }
      invariant(!signal.aborted, 'TASK_CANCELLED', '源文件哈希已取消');
      match(await handle.stat({ bigint: true }));
      await checkPath();
      return { sha256: hash.digest('hex'), bytes: bytes.toString(), total };
    } finally {
      await handle.close();
    }
  }
}
