import { randomUUID } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
  idSchema,
  memoryIndex,
  memoryResult,
  memoryRunRecord,
  type MemoryIndex,
  type MemoryResult,
  type MemoryRunRecord,
} from '@contracts';
import { AppError, errorMessage, invariant } from '@domain/errors';
import { parseLosslessJson } from '@domain/json';
import type { MemoryStorePort } from '@domain/ports';
import {
  checkedWorkerDirectory,
  sameWorkerFile,
  workerReadFlags,
} from './wininspect-worker-artifacts';
import { checkWin32ReparsePoints } from './wininspect-worker-reparse';

const maxBytes = 32 * 1024 * 1024;
const same = (a: BigIntStats, b: BigIntStats) =>
  sameWorkerFile(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;

export class WorkspaceMemoryStore implements MemoryStorePort {
  private pending: Promise<void> = Promise.resolve();
  private readonly check = process.platform === 'win32' ? checkWin32ReparsePoints : undefined;

  constructor(private readonly root: string) {}

  private name(caseId: string, runId?: string) {
    invariant(
      idSchema.safeParse(caseId).success && (!runId || idSchema.safeParse(runId).success),
      'MEMORY_STORE_PATH',
      '无效的内存工作区标识',
    );
    return `memory-${caseId}${runId ? '-run-' + runId : ''}.json`;
  }

  private async stat(name: string) {
    const result = await lstat(join(this.root, name), { bigint: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      },
    );
    if (result) {
      invariant(
        result.isFile() && result.nlink === 1n,
        'MEMORY_STORE_PATH',
        '内存工作区须为单链接普通文件',
      );
      await this.check?.(this.root, [name]);
    }
    return result;
  }

  private async load(name: string) {
    const root = await checkedWorkerDirectory(this.root, this.check);
    const before = await this.stat(name);
    if (!before) return { root, before, data: undefined };
    invariant(before.size <= BigInt(maxBytes), 'MEMORY_STORE_SIZE', '内存工作区文件超过 32 MiB');
    const file = await open(join(this.root, name), workerReadFlags);
    try {
      invariant(
        same(before, await file.stat({ bigint: true })),
        'MEMORY_STORE_PATH',
        '内存工作区文件已替换',
      );
      const bytes = Buffer.alloc(Number(before.size));
      for (let n = 0; n < bytes.length; ) {
        const { bytesRead } = await file.read(bytes, n, bytes.length - n, n);
        invariant(bytesRead, 'MEMORY_STORE_CORRUPT', '内存工作区文件读取不完整');
        n += bytesRead;
      }
      const after = await this.stat(name);
      invariant(
        after &&
          same(before, after) &&
          sameWorkerFile(root, await checkedWorkerDirectory(this.root, this.check)),
        'MEMORY_STORE_PATH',
        '读取时内存工作区路径已改变',
      );
      try {
        return {
          root,
          before,
          data: parseLosslessJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
        };
      } catch {
        throw new AppError('MEMORY_STORE_CORRUPT', '内存工作区文件不是有效的 UTF-8 JSON');
      }
    } finally {
      await file.close();
    }
  }

  private async write(name: string, value: unknown, root: BigIntStats, before?: BigIntStats) {
    const bytes = Buffer.from(JSON.stringify(value));
    invariant(bytes.length <= maxBytes, 'MEMORY_STORE_SIZE', '内存工作区文件超过 32 MiB');
    const tempName = name + '.' + randomUUID() + '.tmp';
    const temp = join(this.root, tempName);
    const handle = await open(temp, 'wx', 0o600);
    try {
      let tempIdentity;
      try {
        await handle.writeFile(bytes);
        await handle.sync();
        tempIdentity = await handle.stat({ bigint: true });
      } finally {
        await handle.close();
      }
      const current = await this.stat(name);
      const temporary = await this.stat(tempName);
      invariant(
        temporary &&
          same(tempIdentity, temporary) &&
          sameWorkerFile(root, await checkedWorkerDirectory(this.root, this.check)) &&
          (before ? current && same(before, current) : !current),
        'MEMORY_STORE_PATH',
        '发布时内存工作区路径已改变',
      );
      await rename(temp, join(this.root, name));
    } finally {
      const current = await checkedWorkerDirectory(this.root, this.check).catch(() => undefined);
      if (current && sameWorkerFile(root, current)) await unlink(temp).catch(() => {});
    }
  }

  private enqueue<T>(work: () => Promise<T>) {
    const job = this.pending.then(work).catch((error: unknown) => {
      if (error instanceof AppError && error.code !== 'WI_WORKER_PATH') throw error;
      throw new AppError(
        error instanceof AppError ? 'MEMORY_STORE_PATH' : 'MEMORY_STORE_IO',
        errorMessage(error),
      );
    });
    // Serialize the next operation without retaining this caller's document/result.
    this.pending = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }

  read(caseId: string) {
    return this.update(caseId, (doc) => doc);
  }

  update(caseId: string, change: (doc: MemoryIndex) => MemoryIndex) {
    return this.enqueue(async () => {
      const name = this.name(caseId);
      const { root, before, data } = await this.load(name);
      const parse = (value: unknown) => {
        const parsed = memoryIndex.safeParse(value);
        invariant(
          parsed.success && parsed.data.caseId === caseId,
          'MEMORY_STORE_CORRUPT',
          '内存工作区索引结构无效或案件编号不匹配',
        );
        return parsed.data;
      };
      const old = before ? parse(data) : { version: 1 as const, caseId, images: [], runs: [] };
      const next = change(old);
      if (old === next) return old;
      const parsed = parse(next);
      await this.write(name, parsed, root, before);
      return parsed;
    });
  }

  writeResult(result: MemoryResult) {
    return this.enqueue(async () => {
      const { run } = result;
      const name = this.name(run.caseId, run.id);
      const root = await checkedWorkerDirectory(this.root, this.check);
      const parsed = memoryResult.safeParse(result);
      invariant(parsed.success, 'MEMORY_STORE_CORRUPT', '内存分析产物不符合结果契约');
      await this.write(name, parsed.data, root);
    });
  }

  readResult(run: MemoryRunRecord) {
    return this.enqueue(async () => {
      const { data } = await this.load(this.name(run.caseId, run.id));
      const parsed = memoryResult.safeParse(data);
      const saved = parsed.success ? parsed.data.run : undefined;
      invariant(
        parsed.success &&
          saved &&
          JSON.stringify(memoryRunRecord.parse(run)) === JSON.stringify(saved),
        'MEMORY_STORE_CORRUPT',
        '内存分析产物缺失、损坏或不匹配运行索引',
      );
      return parsed.data;
    });
  }
}
