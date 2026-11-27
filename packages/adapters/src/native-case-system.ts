/** Only the application-owned root may be passed to host-path commands. */
import { lstat, readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { z } from 'zod';
import { controlledPathInfo, nativeCaseRegistry, type NativeSystemRequest } from '@contracts';
import { AppError, invariant } from '@domain/errors';
import { checkedNativeReply } from './native-reply';
import { pluginDataHome } from './native-plugins-analysis';
import type { LovelyCarveSession } from './lovelycarve';

type Send = Pick<LovelyCarveSession, 'request'>;
const errno = (e: unknown) => (e as NodeJS.ErrnoException).code;

async function pathStat(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if (errno(error) === 'ENOENT') return undefined;
    if (errno(error) === 'EACCES' || errno(error) === 'EPERM')
      throw new AppError('PATH_PERMISSION', `无权访问路径：${path}`);
    throw error;
  }
}

export async function workspacePath(
  root: string,
  userRelative: string,
  options?: { inspectLink?: boolean },
) {
  const segments = userRelative ? userRelative.split('/') : [];
  invariant(
    segments.every(
      (part) =>
        part &&
        part !== '.' &&
        part !== '..' &&
        !/[\\:\0]/.test(part) &&
        !/[. ]$/.test(part) &&
        !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(part),
    ),
    'PATH_OUTSIDE_WORKSPACE',
    '仅允许工作区相对路径，禁止设备名、绝对路径与上级路径',
  );
  const base = await realpath(root);
  let path = base;
  for (const [index, segment] of segments.entries()) {
    path = join(path, segment);
    const stat = await pathStat(path);
    if (options?.inspectLink && index === segments.length - 1) break;
    invariant(
      !stat?.isSymbolicLink(),
      'PATH_OUTSIDE_WORKSPACE',
      '不跟随工作目录中的符号链接或联接',
    );
    if (stat) {
      const resolved = relative(base, await realpath(path));
      invariant(
        resolved && !isAbsolute(resolved) && resolved !== '..' && !resolved.startsWith('..' + sep),
        'PATH_OUTSIDE_WORKSPACE',
        '路径实际位置不在工作区',
      );
    }
  }
  // Use the canonical root for host commands; an app-owned case may keep its original registry spelling.
  return path;
}

const registryFile = z.object({
  schema_version: z.literal(1),
  cases: z.array(
    z.object({
      dir: z.string(),
      case_number: z.string(),
      name: z.string(),
      created_at: z.string(),
      opened_at: z.string(),
    }),
  ),
});
const uuidSegment = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function caseRegistry(root: string, session: Send) {
  invariant(
    process.platform === 'linux' || process.platform === 'win32',
    'CASE_REGISTRY_UNSUPPORTED',
    '此平台未验证原生登记簿的工作区隔离方式',
  );
  const path = await workspacePath(
    root,
    relative(root, join(pluginDataHome(root), 'app.lovelycarve', 'case_index.json'))
      .split(sep)
      .join('/'),
  );
  const metadata = await pathStat(path);
  if (metadata) {
    invariant(metadata.isFile(), 'CASE_REGISTRY_INVALID', '原生案件登记簿不是普通文件');
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(path, 'utf8'));
    } catch (e) {
      if (errno(e) === 'EACCES' || errno(e) === 'EPERM')
        throw new AppError('PATH_PERMISSION', '无权限读取原生案件登记簿');
      throw new AppError('CASE_REGISTRY_INVALID', '无法读取原生案件登记簿');
    }
    const registry = checkedNativeReply(registryFile, raw);
    for (const row of registry.cases) {
      const parts = relative(root, row.dir).split(sep);
      invariant(
        isAbsolute(row.dir) &&
          parts.length === 3 &&
          parts[0] === 'native-cases' &&
          uuidSegment.test(parts[1]!) &&
          uuidSegment.test(parts[2]!),
        'PATH_OUTSIDE_WORKSPACE',
        '原生登记簿包含非工作区自管案件；已停止读取',
      );
      await workspacePath(root, [...parts, 'case.db'].join('/'));
    }
  }
  return checkedNativeReply(nativeCaseRegistry, await session.request('cases list'));
}

export async function sourceState(path: string, registered: readonly string[]) {
  if (!registered.includes(path)) return 'unverified';
  const metadata = await pathStat(path);
  if (!metadata) return 'missing';
  if (metadata.isSymbolicLink() || (await realpath(dirname(path))) !== dirname(path))
    return 'unverified';
  return 'present';
}

export async function runNativeSystem(
  root: string,
  session: Send,
  request: Exclude<NativeSystemRequest, { operation: 'cases.nativeList' }>,
  desktopReveal: boolean,
) {
  if (request.operation === 'system.pathsGet') {
    const path = await workspacePath(root, request.path, { inspectLink: true });
    const result = checkedNativeReply(
      controlledPathInfo,
      await session.request('system paths get', { path }),
    );
    return { path, ...result };
  }
  const path = await workspacePath(root, '');
  const target = await pathStat(path);
  invariant(target?.isDirectory(), 'PATH_NOT_FOUND', '受控工作区目录不存在');
  // The pinned Linux CLI reports success as soon as xdg-open spawns, even if it later fails.
  invariant(
    desktopReveal && process.platform === 'win32',
    'REVEAL_UNSUPPORTED',
    '此环境无法确认文件管理器定位；请复制工作区路径。',
  );
  try {
    await session.request('system paths reveal', { path, select: false });
  } catch (error) {
    // Fixed CLI uses the same code for a missing target and a missing shell binary.
    if (
      error instanceof AppError &&
      error.code === 'notFound' &&
      error.message.startsWith('reveal ')
    )
      throw new AppError('REVEAL_UNSUPPORTED', error.message);
    throw error;
  }
  return { target: 'workspace', submitted: true } as const;
}

export function mapCaseSystemError(error: unknown): never {
  if (error instanceof AppError) {
    const text = error.message;
    if (/no active case/i.test(text)) throw new AppError('CASE_NOT_OPEN', text);
    if (
      /case is locked|already in use|lock (?:is held|exists)|already opened|already open/i.test(
        text,
      )
    )
      throw new AppError('CASE_LOCKED', text);
    if (error.code === 'notFound') throw new AppError('PATH_NOT_FOUND', text);
    if (/permission denied|access is denied/i.test(text) || error.code === 'permissionDenied')
      throw new AppError('PATH_PERMISSION', text);
  } else if (['EACCES', 'EPERM'].includes(errno(error) ?? '')) {
    throw new AppError('PATH_PERMISSION', error instanceof Error ? error.message : String(error));
  }
  throw error;
}
