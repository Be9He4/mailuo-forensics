import { randomUUID } from 'node:crypto';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { idSchema, investigationDocument, type InvestigationDocument } from '@contracts';
import { AppError, errorMessage, invariant } from '@domain/errors';
import { parseLosslessJson } from '@domain/json';
import type { InvestigationStorePort } from '@domain/ports';
import {
  checkedWorkerDirectory,
  sameWorkerFile,
  workerReadFlags,
  type CheckReparsePoints,
} from './wininspect-worker-artifacts';
import { checkWin32ReparsePoints } from './wininspect-worker-reparse';

const maxBytes = 8 * 1024 * 1024;

export class WorkspaceInvestigationStore implements InvestigationStorePort {
  private pending: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly root: string,
    private readonly check: CheckReparsePoints | undefined = process.platform === 'win32'
      ? checkWin32ReparsePoints
      : undefined,
  ) {}

  private name(caseId: string) {
    invariant(idSchema.safeParse(caseId).success, 'INVESTIGATION_PATH', '无效的案件编号。');
    return 'investigation-' + caseId + '.json';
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
        'INVESTIGATION_PATH',
        '调查工作区必须是单链接普通文件。',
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
        error instanceof AppError ? 'INVESTIGATION_PATH' : 'INVESTIGATION_IO',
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
        doc: {
          version: 1,
          caseId,
          items: [],
          retiredItems: [],
          notes: [],
          tags: [],
          reports: [],
          view: { tab: 'basket' },
        } as InvestigationDocument,
      };
    invariant(before.size <= BigInt(maxBytes), 'INVESTIGATION_SIZE', '调查工作区文件超过 8 MiB。');
    const file = await open(join(this.root, name), workerReadFlags);
    try {
      const handle = await file.stat({ bigint: true });
      invariant(
        handle.isFile() && handle.nlink === 1n && sameWorkerFile(handle, before),
        'INVESTIGATION_PATH',
        '打开调查工作区时文件被替换。',
      );
      const bytes = Buffer.alloc(Number(before.size));
      for (let offset = 0; offset < bytes.length; ) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        invariant(bytesRead > 0, 'INVESTIGATION_CORRUPT', '调查工作区文件读取不完整。');
        offset += bytesRead;
      }
      const after = await this.stat(name);
      invariant(
        after &&
          sameWorkerFile(after, before) &&
          after.mtimeNs === before.mtimeNs &&
          after.size === before.size &&
          sameWorkerFile(root, await checkedWorkerDirectory(this.root, this.check)),
        'INVESTIGATION_PATH',
        '读取调查工作区时路径或文件发生变化。',
      );
      let value: unknown;
      try {
        value = parseLosslessJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes), true);
      } catch {
        throw new AppError('INVESTIGATION_CORRUPT', '调查工作区不是有效的 UTF-8 JSON。');
      }
      const parsed = investigationDocument.safeParse(value);
      invariant(
        parsed.success && parsed.data.caseId === caseId,
        'INVESTIGATION_CORRUPT',
        '调查工作区数据结构无效或案件编号不匹配。',
      );
      return { root, before, doc: parsed.data };
    } finally {
      await file.close();
    }
  }

  private enqueue<T>(action: () => Promise<T>) {
    const job = this.pending.then(() => this.guarded(action));
    this.pending = job.catch(() => {});
    return job;
  }

  read(caseId: string) {
    return this.enqueue(async () => (await this.load(caseId)).doc);
  }

  update(caseId: string, change: (doc: InvestigationDocument) => InvestigationDocument) {
    return this.enqueue(async () => {
      const name = this.name(caseId);
      const { root, before, doc } = await this.load(caseId);
      const next = change(doc);
      if (next === doc) return doc;
      const parsed = investigationDocument.safeParse(next);
      invariant(
        parsed.success && next.caseId === caseId,
        'INVESTIGATION_CORRUPT',
        '调查工作区数据结构无效。',
      );
      const bytes = Buffer.from(JSON.stringify(parsed.data));
      invariant(bytes.length <= maxBytes, 'INVESTIGATION_SIZE', '调查工作区文件超过 8 MiB。');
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
          'INVESTIGATION_PATH',
          '发布调查工作区时路径已改变。',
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
