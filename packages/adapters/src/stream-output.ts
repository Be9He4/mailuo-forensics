import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, lstat, mkdtemp, rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { sourceU64, type EvidenceRecord, type StreamExportReceipt } from '@contracts';
import { AppError, invariant } from '@domain/errors';
import { checkedOutputPath } from './output-path';

export async function checkedStreamTarget(
  destination: string,
  workspace: string,
  sources: EvidenceRecord[],
) {
  invariant(
    !destination.includes('\0') && !/[\\/]$/.test(destination),
    'UNSAFE_PATH',
    '请选择普通文件路径',
  );
  const target = await checkedOutputPath(destination, sources);
  const workspacePath = await checkedOutputPath(join(workspace, 'output-boundary'), []);
  const rel = relative(dirname(workspacePath), target);
  invariant(
    rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel),
    'WORKSPACE_WRITE',
    '数据流导出不得位于工作区内',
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
): Promise<StreamExportReceipt> {
  await revalidate();
  const parent = dirname(target);
  const initial = await stat(parent, { bigint: true });
  const stage = await mkdtemp(join(parent, '.mailuo-stream-'));
  const staged = join(stage, 'payload');
  try {
    const bytes = sourceU64.parse(await write(staged));
    const info = await lstat(staged, { bigint: true });
    invariant(
      info.isFile() && info.size === BigInt(bytes),
      'OUTPUT_VERIFICATION',
      '导出文件大小与原生写入字节数不符',
    );
    const digest = createHash('sha256');
    let read = 0n;
    for await (const chunk of createReadStream(staged)) {
      digest.update(chunk);
      read += BigInt(chunk.length);
    }
    invariant(read === info.size, 'OUTPUT_VERIFICATION', '核验时读回的文件大小不符');
    const sha256 = digest.digest('hex');
    const verifiedAt = now();
    await revalidate();
    const current = await stat(parent, { bigint: true });
    invariant(
      current.dev === initial.dev && current.ino === initial.ino,
      'UNSAFE_PATH',
      '导出目录已更换，请重新选择目标',
    );
    try {
      await link(staged, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST')
        throw new AppError('OUTPUT_EXISTS', '导出目标已存在，不会覆盖');
      throw error;
    }
    return { destination: target, bytes, sha256, verifiedAt };
  } finally {
    try {
      await rm(stage, { recursive: true, force: true });
    } catch (error) {
      throw new AppError('OUTPUT_CLEANUP', `无法清理数据流导出暂存目录 ${stage}：${error}`);
    }
  }
}
