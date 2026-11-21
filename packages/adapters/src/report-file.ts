import { open } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import type { ReportPort } from '@domain/ports';
import { invariant } from '@domain/errors';

export class ReportFileAdapter implements ReportPort {
  async read(path: string) {
    const handle = await open(path, 'r');
    try {
      const before = await handle.stat({ bigint: true });
      invariant(
        before.isFile() && before.size <= 32n * 1024n * 1024n,
        'REPORT_SIZE',
        '导入报告须为不超过 32 MiB 的普通 JSON 文件',
      );
      const bytes = Buffer.alloc(Number(before.size));
      let offset = 0;
      while (offset < bytes.length) {
        const read = await handle.read(bytes, offset, bytes.length - offset, offset);
        invariant(read.bytesRead > 0, 'SHORT_READ', '报告读取不完整');
        offset += read.bytesRead;
      }
      const after = await handle.stat({ bigint: true });
      invariant(
        BigInt(bytes.length) === before.size &&
          before.mtimeNs === after.mtimeNs &&
          before.size === after.size,
        'SOURCE_CHANGED',
        '报告在读取时发生变化',
      );
      return {
        raw: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
        name: basename(path),
        sourcePath: resolve(path),
        sha256: createHash('sha256').update(bytes).digest('hex'),
      };
    } finally {
      await handle.close();
    }
  }
}
