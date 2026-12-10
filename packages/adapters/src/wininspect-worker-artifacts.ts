import { constants } from 'node:fs';
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import {
  wiWorkerDiagnosticsSchema,
  wiWorkerRelativePathSchema,
  type WiWorkerFileRef,
} from '@contracts';
import { AppError, errorMessage, invariant } from '@domain/errors';
import { parseLosslessJson } from '@domain/json';
import { parseWiWorkerJson } from './wininspect-worker-stream';

const maxFileBytes = 32n * 1024n * 1024n;
export const workerReadFlags =
  constants.O_RDONLY |
  (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK);

// Check the root and all relative components for reparse tags not exposed by Node lstat.
export type CheckReparsePoints = (root: string, parts: readonly string[]) => Promise<void>;

async function checkWindowsAttributes(
  check: CheckReparsePoints | undefined,
  root: string,
  parts: readonly string[],
) {
  try {
    await check?.(root, parts);
  } catch (e) {
    if (e instanceof AppError && e.code === 'WI_WORKER_PATH') throw e;
    throw new AppError(
      'WI_WORKER_PATH',
      '路径包含 Windows 重解析点或无法核对文件属性：' + errorMessage(e),
    );
  }
}

export function sameWorkerFile(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino;
}

export async function checkedWorkerDirectory(path: string, check?: CheckReparsePoints) {
  await checkWindowsAttributes(check, path, []);
  const stat = await lstat(path, { bigint: true });
  invariant(
    stat.isDirectory() && !stat.isSymbolicLink() && !relative(path, await realpath(path)),
    'WI_WORKER_PATH',
    '运行目录必须是普通目录，不接受链接',
  );
  return stat;
}

async function resolveArtifact(
  root: string,
  name: string,
  check?: CheckReparsePoints,
  directory = false,
) {
  invariant(wiWorkerRelativePathSchema.safeParse(name).success, 'WI_WORKER_PATH', '文件引用越界');
  const parts = name.split('/');
  invariant(
    !['stdout.log', 'stderr.log'].includes(parts[0].toLowerCase()),
    'WI_WORKER_PATH',
    '结果引用不得使用采集日志路径',
  );
  await checkWindowsAttributes(check, root, parts);
  let path = root;
  const rootStat = await lstat(root);
  invariant(
    rootStat.isDirectory() && !rootStat.isSymbolicLink() && !relative(root, await realpath(root)),
    'WI_WORKER_PATH',
    '运行目录已变化',
  );
  let info: BigIntStats;
  for (let i = 0; i < parts.length; i++) {
    path = join(path, parts[i]);
    info = await lstat(path, { bigint: true });
    invariant(
      !info.isSymbolicLink() &&
        (i < parts.length - 1 || directory ? info.isDirectory() : info.isFile()),
      'WI_WORKER_PATH',
      '文件引用须指向普通文件或目录，路径不得含链接',
    );
  }
  const actual = await realpath(path);
  const rel = relative(root, actual);
  invariant(
    rel &&
      !isAbsolute(rel) &&
      rel !== '..' &&
      !rel.startsWith('..' + sep) &&
      !relative(actual, path),
    'WI_WORKER_PATH',
    '文件真实路径越界或经过重解析',
  );
  return { path, info: info! };
}

async function verifiedArtifact(
  root: string,
  ref: WiWorkerFileRef,
  readText: boolean,
  check?: CheckReparsePoints,
) {
  const { path, info } = await resolveArtifact(root, ref.relativePath, check);
  let handle: FileHandle | undefined;
  try {
    handle = await open(path, workerReadFlags);
    const before = await handle.stat({ bigint: true });
    invariant(
      before.isFile() && sameWorkerFile(info, before),
      'WI_WORKER_PATH',
      '文件在打开时被替换',
    );
    invariant(
      before.size > 0n &&
        before.size <= (readText ? maxFileBytes : BigInt(Number.MAX_SAFE_INTEGER)),
      'WI_WORKER_SIZE',
      readText ? '结果文件必须大于 0 且不超过 32 MiB' : '结果文件大小超出可校验范围',
    );
    invariant(
      before.size === BigInt(ref.sizeBytes),
      'WI_WORKER_SIZE',
      '结果文件大小与终态声明不符',
    );
    const size = Number(before.size);
    const bytes = Buffer.alloc(readText ? size : 128 * 1024);
    const hash = createHash('sha256');
    for (let offset = 0; offset < size; ) {
      const start = readText ? offset : 0;
      const { bytesRead } = await handle.read(
        bytes,
        start,
        Math.min(bytes.length - start, size - offset),
        offset,
      );
      invariant(bytesRead > 0, 'WI_WORKER_CHANGED', '结果文件读取不完整');
      hash.update(bytes.subarray(start, start + bytesRead));
      offset += bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    const latest = await resolveArtifact(root, ref.relativePath, check);
    invariant(
      before.size === after.size &&
        before.mtimeNs === after.mtimeNs &&
        sameWorkerFile(after, latest.info) &&
        after.size === latest.info.size &&
        after.mtimeNs === latest.info.mtimeNs,
      'WI_WORKER_CHANGED',
      '结果文件在读取时发生变化',
    );
    const sha256 = hash.digest('hex');
    invariant(sha256 === ref.sha256, 'WI_WORKER_SHA256', '结果文件 SHA-256 与终态声明不符');
    const raw = readText
      ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
      : undefined;
    return { raw, sha256, name: basename(path), sourcePath: path };
  } finally {
    await handle?.close();
  }
}

async function readArtifact(root: string, ref: WiWorkerFileRef, check?: CheckReparsePoints) {
  const content = await verifiedArtifact(root, ref, true, check);
  return { ...content, raw: content.raw! };
}

export async function verifyWorkerFile(
  root: string,
  ref: WiWorkerFileRef,
  readText: boolean,
  check?: CheckReparsePoints,
) {
  return checkedArtifact(
    '离线产物',
    async () => (await verifiedArtifact(root, ref, readText, check)).raw,
  );
}

async function checkedArtifact<T>(label: string, operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (e) {
    throw new AppError(
      e instanceof AppError ? e.code : 'WI_WORKER_ARTIFACT',
      label + '：' + errorMessage(e),
    );
  }
}

export function readWorkerReport(root: string, ref: WiWorkerFileRef, check?: CheckReparsePoints) {
  return checkedArtifact('Worker 报告', async () => {
    const file = await readArtifact(root, ref, check);
    const parsed = parseLosslessJson(file.raw.replace(/^\uFEFF/, ''));
    invariant(
      parsed && typeof parsed === 'object' && !Array.isArray(parsed),
      'WI_WORKER_ARTIFACT',
      '报告必须是 JSON 对象',
    );
    return file;
  });
}

export function readWorkerDiagnostics(
  root: string,
  ref: WiWorkerFileRef,
  runId: string,
  check?: CheckReparsePoints,
) {
  return checkedArtifact('Worker 诊断旁车', async () => {
    const file = await readArtifact(root, ref, check);
    const validated = wiWorkerDiagnosticsSchema.safeParse(parseWiWorkerJson(file.raw));
    invariant(validated.success, 'WI_WORKER_PROTOCOL', '诊断旁车字段无效');
    invariant(validated.data.runId === runId, 'WI_WORKER_PROTOCOL', '诊断旁车 runId 不匹配');
    return validated.data;
  });
}

export function resolveWorkerBundle(root: string, name: string, check?: CheckReparsePoints) {
  return checkedArtifact(
    'Worker 附件包',
    async () => (await resolveArtifact(root, name, check, true)).path,
  );
}
