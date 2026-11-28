import { constants } from 'node:fs';
import { lstat, open, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError, invariant } from '@domain/errors';
import type { ResponseAuditFile } from '@modules/response/src/audit-store';
import {
  checkedWorkerDirectory,
  sameWorkerFile,
  type CheckReparsePoints,
} from './wininspect-worker-artifacts';
import { checkWin32ReparsePoints } from './wininspect-worker-reparse';

const name = 'response-audit.jsonl';
const maxBytes = 32 * 1024 * 1024;
const noFollow = process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK;

export class WorkspaceResponseAuditFile implements ResponseAuditFile {
  readonly source: string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly root: string,
    private readonly check: CheckReparsePoints | undefined = process.platform === 'win32'
      ? checkWin32ReparsePoints
      : undefined,
  ) {
    this.source = join(root, name);
  }

  private async checkedOpen(write: boolean): Promise<FileHandle | null> {
    const dir = await checkedWorkerDirectory(this.root, this.check);
    let before;
    try {
      before = await lstat(this.source, { bigint: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (!write) return null;
    }
    if (before) {
      invariant(
        before.isFile() && !before.isSymbolicLink() && before.nlink === 1n,
        'WI_RESPONSE_AUDIT_PATH',
        '处置审计必须是单链接普通文件。',
      );
      await this.check?.(this.root, [name]);
    }
    const flags = write
      ? constants.O_RDWR | constants.O_APPEND | (before ? 0 : constants.O_CREAT | constants.O_EXCL)
      : constants.O_RDONLY;
    const handle = await open(this.source, flags | noFollow, 0o600);
    try {
      const current = await handle.stat({ bigint: true });
      const linked = await lstat(this.source, { bigint: true });
      invariant(
        current.isFile() &&
          current.nlink === 1n &&
          linked.isFile() &&
          sameWorkerFile(current, linked) &&
          (!before || sameWorkerFile(current, before)) &&
          sameWorkerFile(dir, await checkedWorkerDirectory(this.root, this.check)),
        'WI_RESPONSE_AUDIT_PATH',
        '审计路径在打开时发生变化。',
      );
      await this.check?.(this.root, [name]);
      return handle;
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  appendLine(line: string): Promise<void> {
    const job = this.queue.then(async () => {
      const bytes = Buffer.from(line);
      invariant(bytes.length <= maxBytes, 'WI_RESPONSE_AUDIT_SIZE', '审计记录超出大小限制。');
      const handle = (await this.checkedOpen(true))!;
      try {
        const { size } = await handle.stat();
        invariant(
          size + bytes.length <= maxBytes,
          'WI_RESPONSE_AUDIT_SIZE',
          '处置审计已达大小上限。',
        );
        if (size) {
          const last = Buffer.alloc(1);
          const { bytesRead } = await handle.read(last, 0, 1, size - 1);
          invariant(
            bytesRead === 1 && last[0] === 10,
            'WI_RESPONSE_AUDIT_CORRUPT',
            '处置审计末行不完整，保留原文件供核查。',
          );
        }
        const { bytesWritten } = await handle.write(bytes);
        invariant(
          bytesWritten === bytes.length,
          'WI_RESPONSE_AUDIT_SHORT_WRITE',
          '审计记录未写完整。',
        );
        await handle.sync();
        const linked = await lstat(this.source, { bigint: true });
        invariant(
          linked.isFile() &&
            linked.nlink === 1n &&
            sameWorkerFile(linked, await handle.stat({ bigint: true })),
          'WI_RESPONSE_AUDIT_PATH',
          '审计路径在写入时发生变化。',
        );
      } finally {
        await handle.close();
      }
    });
    this.queue = job.catch(() => undefined);
    return job;
  }

  async readText(): Promise<string | null> {
    await this.queue;
    const handle = await this.checkedOpen(false);
    if (!handle) return null;
    try {
      const before = await handle.stat({ bigint: true });
      invariant(
        before.size <= BigInt(maxBytes),
        'WI_RESPONSE_AUDIT_SIZE',
        '处置审计超出读取上限。',
      );
      const bytes = Buffer.alloc(Number(before.size));
      for (let offset = 0; offset < bytes.length; ) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
        invariant(bytesRead > 0, 'WI_RESPONSE_AUDIT_CHANGED', '处置审计在读取时发生变化。');
        offset += bytesRead;
      }
      const after = await handle.stat({ bigint: true });
      const linked = await lstat(this.source, { bigint: true });
      invariant(
        before.size === after.size &&
          before.mtimeNs === after.mtimeNs &&
          linked.isFile() &&
          linked.nlink === 1n &&
          sameWorkerFile(after, linked),
        'WI_RESPONSE_AUDIT_CHANGED',
        '处置审计在读取时发生变化。',
      );
      try {
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      } catch {
        throw new AppError('WI_RESPONSE_AUDIT_CORRUPT', '处置审计不是有效 UTF-8。');
      }
    } finally {
      await handle.close();
    }
  }
}
