import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { link, lstat, mkdtemp, open, realpath, rm, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { sourceU64, type EvidenceRecord, type StreamExportReceipt } from '@contracts';
import { AppError, errorMessage, invariant } from '@domain/errors';
import { checkedOutputPath } from './output-path';

export async function checkedStreamTarget(
  destination: string,
  workspace: string,
  sources: EvidenceRecord[],
) {
  invariant(
    !/[\x00-\x1f\x7f-\x9f]/.test(destination) && !/[\\/]$/.test(destination),
    'UNSAFE_PATH',
    '请选择普通文件路径',
  );
  const target = await checkedOutputPath(destination, sources);
  const workspacePath = await checkedOutputPath(join(workspace, 'output-boundary'), []);
  const rel = relative(dirname(workspacePath), target);
  invariant(
    rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel),
    'WORKSPACE_WRITE',
    '导出目标不得位于工作区内',
  );
  await lstat(target).then(
    () => {
      throw new AppError('OUTPUT_EXISTS', '导出目标已存在，不会覆盖');
    },
    (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    },
  );
  return target;
}

/** Stage on the destination filesystem; publish a verified file without replacing any entry. */
export async function verifiedStreamOutput(
  target: string,
  write: (staged: string) => Promise<unknown>,
  revalidate: () => Promise<void>,
  now: () => string,
  contentCheck?: { chunk(bytes: Buffer): void; finish(): void },
  signal?: AbortSignal,
): Promise<StreamExportReceipt> {
  const parent = dirname(target);
  // Pin the Linux directory through validation, native writing and publication.
  // The child receives an absolute descriptor path, not a new ancestor lookup.
  const handle =
    process.platform === 'linux'
      ? await open(parent, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
      : undefined;
  let primary: { error: unknown } | undefined;
  let published = false;
  const reportCleanup = (detail: string) => {
    if (!primary) {
      throw new AppError(
        'OUTPUT_CLEANUP',
        published ? `目标文件已发布到 ${target}；${detail}` : detail,
      );
    }
    const { error } = primary;
    if (error instanceof Error && error.name !== 'AbortError') {
      error.message += `；${detail}`;
    } else {
      throw new AppError('OUTPUT_CLEANUP', `${errorMessage(error)}；${detail}`);
    }
  };
  try {
    const pinned = handle ? `/proc/${process.pid}/fd/${handle.fd}` : parent;
    const initial = await stat(pinned, { bigint: true });
    const checkParent = async () => {
      const current = await stat(parent, { bigint: true });
      invariant(
        current.dev === initial.dev && current.ino === initial.ino,
        'UNSAFE_PATH',
        '导出目录已更换，请重新选择目标',
      );
    };
    await revalidate();
    await checkParent();
    const stage = await mkdtemp(join(pinned, '.mailuo-stream-'));
    const staged = join(stage, 'payload');
    try {
      const expected = await write(staged);
      const bytes = expected === undefined && contentCheck ? undefined : sourceU64.parse(expected);
      const info = await lstat(staged, { bigint: true });
      invariant(
        info.isFile() && (bytes === undefined || info.size === BigInt(bytes)),
        'OUTPUT_VERIFICATION',
        '导出文件大小与原生写入字节数不符',
      );
      const digest = createHash('sha256');
      let read = 0n;
      for await (const chunk of createReadStream(staged)) {
        signal?.throwIfAborted();
        digest.update(chunk);
        contentCheck?.chunk(chunk);
        read += BigInt(chunk.length);
      }
      invariant(read === info.size, 'OUTPUT_VERIFICATION', '核验时读回的文件大小不符');
      contentCheck?.finish();
      const sha256 = digest.digest('hex');
      const verifiedAt = now();
      await revalidate();
      const final = await lstat(staged, { bigint: true });
      await checkParent();
      try {
        invariant(
          final.dev === info.dev && final.ino === info.ino && final.size === info.size,
          'OUTPUT_VERIFICATION',
          '暂存文件已变更',
        );
        signal?.throwIfAborted();
        await link(staged, join(pinned, basename(target)));
        published = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST')
          throw new AppError('OUTPUT_EXISTS', '导出目标已存在，不会覆盖');
        throw error;
      }
      return { destination: target, bytes: read.toString(), sha256, verifiedAt };
    } catch (error) {
      primary = { error };
      throw error;
    } finally {
      try {
        await rm(stage, { recursive: true, force: true });
      } catch (error) {
        const path = await realpath(stage).catch(() => join(parent, basename(stage)));
        reportCleanup(`无法清理导出暂存目录 ${path}：${errorMessage(error)}`);
      }
    }
  } catch (error) {
    primary = { error };
    throw error;
  } finally {
    try {
      await handle?.close();
    } catch (error) {
      reportCleanup(`无法释放导出目录句柄 ${parent}：${errorMessage(error)}`);
    }
  }
}
