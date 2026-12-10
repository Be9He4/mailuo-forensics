import { randomUUID } from 'node:crypto';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { idSchema } from '@contracts';
import type { ZodType } from 'zod';
import { AppError, errorMessage, invariant } from '@domain/errors';
import { parseLosslessJson } from '@domain/json';
import {
  checkedWorkerDirectory,
  sameWorkerFile,
  workerReadFlags,
  type CheckReparsePoints,
} from './wininspect-worker-artifacts';
import { checkWin32ReparsePoints } from './wininspect-worker-reparse';

const maxBytes = 8 * 1024 * 1024;

export class AtomicCaseDocument<T extends { caseId: string }> {
  private pending: Promise<void> = Promise.resolve();
  constructor(
    private readonly root: string,
    private readonly options: {
      prefix: string;
      code: string;
      label: string;
      schema: ZodType<T>;
      empty: (caseId: string) => T;
    },
    private readonly check: CheckReparsePoints | undefined = process.platform === 'win32'
      ? checkWin32ReparsePoints
      : undefined,
  ) {}

  private name(caseId: string) {
    invariant(idSchema.safeParse(caseId).success, this.options.code + '_PATH', '无效的案件编号。');
    return this.options.prefix + '-' + caseId + '.json';
  }

  private async stat(name: string) {
    const stat = await lstat(join(this.root, name), { bigint: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      },
    );
    if (stat) {
      invariant(
        stat.isFile() && stat.nlink === 1n,
        this.options.code + '_PATH',
        `${this.options.label}必须是单链接普通文件。`,
      );
      await this.check?.(this.root, [name]);
    }
    return stat;
  }

  private async guarded<T>(action: () => Promise<T>) {
    try {
      return await action();
    } catch (error) {
      if (error instanceof AppError && error.code !== 'WI_WORKER_PATH') throw error;
      throw new AppError(
        error instanceof AppError ? this.options.code + '_PATH' : this.options.code + '_IO',
        errorMessage(error),
      );
    }
  }

  private async load(caseId: string) {
    const name = this.name(caseId);
    const root = await checkedWorkerDirectory(this.root, this.check);
    const before = await this.stat(name);
    if (!before)
      return {
        root,
        before,
        doc: this.options.empty(caseId),
      };
    invariant(
      before.size <= BigInt(maxBytes),
      this.options.code + '_SIZE',
      `${this.options.label}文件超过 8 MiB。`,
    );
    const file = await open(join(this.root, name), workerReadFlags);
    try {
      const handle = await file.stat({ bigint: true });
      invariant(
        handle.isFile() && handle.nlink === 1n && sameWorkerFile(handle, before),
        this.options.code + '_PATH',
        `打开${this.options.label}时文件被替换。`,
      );
      const bytes = Buffer.alloc(Number(before.size));
      for (let offset = 0; offset < bytes.length; ) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        invariant(
          bytesRead > 0,
          this.options.code + '_CORRUPT',
          `${this.options.label}文件读取不完整。`,
        );
        offset += bytesRead;
      }
      const after = await this.stat(name);
      invariant(
        after &&
          sameWorkerFile(after, before) &&
          after.mtimeNs === before.mtimeNs &&
          after.size === before.size &&
          sameWorkerFile(root, await checkedWorkerDirectory(this.root, this.check)),
        this.options.code + '_PATH',
        `读取${this.options.label}时路径或文件发生变化。`,
      );
      let value: unknown;
      try {
        value = parseLosslessJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes), true);
      } catch {
        throw new AppError(
          this.options.code + '_CORRUPT',
          `${this.options.label}不是有效的 UTF-8 JSON。`,
        );
      }
      const parsed = this.options.schema.safeParse(value);
      invariant(
        parsed.success && parsed.data.caseId === caseId,
        this.options.code + '_CORRUPT',
        `${this.options.label}数据结构无效或案件编号不匹配。`,
      );
      return { root, before, doc: parsed.data };
    } finally {
      await file.close();
    }
  }

  private enqueue<T>(action: () => Promise<T>) {
    const job = this.pending.then(() => this.guarded(action));
    // Serialize the next operation without retaining this caller's document/result.
    this.pending = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }

  read(caseId: string) {
    return this.enqueue(async () => (await this.load(caseId)).doc);
  }

  update(caseId: string, change: (doc: T) => T | Promise<T>) {
    return this.enqueue(async () => {
      const name = this.name(caseId);
      const { root, before, doc } = await this.load(caseId);
      const next = await change(doc);
      if (next === doc) return doc;
      const parsed = this.options.schema.safeParse(next);
      invariant(
        parsed.success && next.caseId === caseId,
        this.options.code + '_CORRUPT',
        `${this.options.label}数据结构无效。`,
      );
      const bytes = Buffer.from(JSON.stringify(parsed.data));
      invariant(
        bytes.length <= maxBytes,
        this.options.code + '_SIZE',
        `${this.options.label}文件超过 8 MiB。`,
      );
      const tempName = name + '.' + randomUUID() + '.tmp';
      const temp = join(this.root, tempName);
      const file = await open(temp, 'wx', 0o600);
      try {
        let temporary;
        try {
          await file.writeFile(bytes);
          await file.sync();
          temporary = await file.stat({ bigint: true });
        } finally {
          await file.close();
        }
        const current = await this.stat(name);
        const actualTemp = await this.stat(tempName);
        invariant(
          actualTemp &&
            sameWorkerFile(temporary, actualTemp) &&
            sameWorkerFile(root, await checkedWorkerDirectory(this.root, this.check)) &&
            (before
              ? current &&
                sameWorkerFile(before, current) &&
                before.mtimeNs === current.mtimeNs &&
                before.size === current.size
              : !current),
          this.options.code + '_PATH',
          `发布${this.options.label}时路径已改变。`,
        );
        await rename(temp, join(this.root, name));
      } finally {
        const currentRoot = await checkedWorkerDirectory(this.root, this.check).catch(
          () => undefined,
        );
        if (currentRoot && sameWorkerFile(root, currentRoot)) await unlink(temp).catch(() => {});
      }
      return parsed.data;
    });
  }
}
