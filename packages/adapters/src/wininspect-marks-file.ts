import { randomUUID } from 'node:crypto';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { idSchema, wiMarksDocument, wiMarksMaxBytes, type WiMarksDocument } from '@contracts';
import { AppError, errorMessage, invariant } from '@domain/errors';
import { parseLosslessJson } from '@domain/json';
import type { CaseMarksPort } from '@modules/acquisition/src/marks';
import {
  checkedWorkerDirectory,
  sameWorkerFile,
  workerReadFlags,
  type CheckReparsePoints,
} from './wininspect-worker-artifacts';
import { checkWin32ReparsePoints } from './wininspect-worker-reparse';

export class WorkspaceCaseMarks implements CaseMarksPort {
  private pending: Promise<void> = Promise.resolve();
  constructor(
    private readonly root: string,
    private readonly check: CheckReparsePoints | undefined = process.platform === 'win32'
      ? checkWin32ReparsePoints
      : undefined,
  ) {}

  private name(caseId: string, reportId: string) {
    invariant(
      idSchema.safeParse(caseId).success && idSchema.safeParse(reportId).success,
      'WI_MARKS_PATH',
      '标注路径要求有效的案件和报告编号。',
    );
    return 'wi-marks-' + caseId + '-' + reportId + '.json';
  }

  private async stat(name: string) {
    const stat = await lstat(join(this.root, name), { bigint: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      },
    );
    if (stat) {
      invariant(stat.isFile() && stat.nlink === 1n, 'WI_MARKS_PATH', '标注必须是单链接普通文件。');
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
        error instanceof AppError ? 'WI_MARKS_PATH' : 'WI_MARKS_IO',
        errorMessage(error),
      );
    }
  }

  private async load(name: string, sha: string) {
    const root = await checkedWorkerDirectory(this.root, this.check);
    const before = await this.stat(name);
    if (!before)
      return {
        root,
        before,
        doc: { version: '1.0.0', sourceReportSha256: sha, marks: [] } as WiMarksDocument,
      };
    invariant(before.size <= BigInt(wiMarksMaxBytes), 'WI_MARKS_SIZE', '标注文件超过 4 MiB。');
    const file = await open(join(this.root, name), workerReadFlags);
    try {
      const handle = await file.stat({ bigint: true });
      invariant(
        handle.isFile() && handle.nlink === 1n && sameWorkerFile(handle, before),
        'WI_MARKS_PATH',
        '打开标注时文件被替换。',
      );
      const bytes = Buffer.alloc(Number(before.size));
      for (let offset = 0; offset < bytes.length; ) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        invariant(bytesRead > 0, 'WI_MARKS_CORRUPT', '标注文件读取不完整。');
        offset += bytesRead;
      }
      const after = await this.stat(name);
      invariant(
        after &&
          sameWorkerFile(after, before) &&
          after.mtimeNs === before.mtimeNs &&
          after.size === before.size &&
          sameWorkerFile(root, await checkedWorkerDirectory(this.root, this.check)),
        'WI_MARKS_PATH',
        '读取标注时路径或文件发生变化。',
      );
      let value: unknown;
      try {
        value = parseLosslessJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes), true);
      } catch {
        throw new AppError('WI_MARKS_CORRUPT', '标注不是有效的 UTF-8 JSON。');
      }
      const parsed = wiMarksDocument.safeParse(value);
      invariant(
        parsed.success && parsed.data.sourceReportSha256 === sha,
        'WI_MARKS_CORRUPT',
        '标注数据结构或绑定的原报告 SHA-256 不匹配。',
      );
      return { root, before, doc: parsed.data };
    } finally {
      await file.close();
    }
  }

  async read(caseId: string, reportId: string, sha: string) {
    await this.pending;
    return this.guarded(async () => (await this.load(this.name(caseId, reportId), sha)).doc);
  }

  update(
    caseId: string,
    reportId: string,
    sha: string,
    change: (doc: WiMarksDocument) => WiMarksDocument,
    beforePublish: () => void,
  ) {
    const job = this.pending.then(() =>
      this.guarded(async () => {
        const name = this.name(caseId, reportId);
        const { root, before, doc } = await this.load(name, sha);
        const next = change(doc);
        invariant(next.marks.length <= 500, 'WI_MARKS_SIZE', '每份报告最多保存 500 条案件标注。');
        const parsed = wiMarksDocument.safeParse(next);
        invariant(
          parsed.success && next.sourceReportSha256 === sha,
          'WI_MARKS_CORRUPT',
          '标注数据结构无效。',
        );
        const bytes = Buffer.from(JSON.stringify(next));
        invariant(bytes.length <= wiMarksMaxBytes, 'WI_MARKS_SIZE', '标注文件超过 4 MiB。');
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
            'WI_MARKS_PATH',
            '发布标注时路径已改变。',
          );
          beforePublish();
          await rename(temp, join(this.root, name));
        } finally {
          const currentRoot = await checkedWorkerDirectory(this.root, this.check).catch(
            () => undefined,
          );
          if (currentRoot && sameWorkerFile(root, currentRoot)) await unlink(temp).catch(() => {});
        }
        return next;
      }),
    );
    // Serialize the next operation without retaining this caller's document/result.
    this.pending = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }
}
