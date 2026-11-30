import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import { join, parse, relative, sep } from 'node:path';
import { checkWin32ReparsePoints } from './wininspect-worker-reparse';
import { invariant } from '@domain/errors';
import { checkedWorkerDirectory, workerReadFlags } from './wininspect-worker-artifacts';

export async function privateDirectory(root: string, ...parts: string[]) {
  for (const part of parts) {
    invariant(/^[a-z0-9-]+$/i.test(part), 'DERIVED_PATH', '无效的派生目录标识');
    const next = join(root, part);
    await mkdir(next, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    invariant(!(await lstat(next)).isSymbolicLink(), 'DERIVED_PATH', '派生目录不得是链接');
    const check =
      process.platform === 'win32'
        ? async (path: string) => {
            const drive = parse(path).root;
            await checkWin32ReparsePoints(drive, relative(drive, path).split(sep).filter(Boolean));
          }
        : undefined;
    await checkedWorkerDirectory(next, check);
    root = next;
  }
  return root;
}
export async function ordinaryFile(path: string) {
  const stat = await lstat(path);
  invariant(stat.isFile() && stat.nlink === 1, 'DERIVED_PATH', '派生文件不是单链接普通文件');
  return stat;
}
export async function readDerived(path: string): Promise<unknown> {
  await ordinaryFile(path);
  const file = await open(path, workerReadFlags);
  try {
    const stat = await file.stat();
    invariant(
      stat.isFile() && stat.nlink <= 1 && stat.size <= 8 * 1024 * 1024,
      'DERIVED_PATH',
      '派生记录不安全或超过读取限额',
    );
    return JSON.parse(await file.readFile('utf8'));
  } finally {
    await file.close();
  }
}
export async function publishDerived(dir: string, name: string, data: unknown) {
  const temporary = join(dir, '.pending-' + randomUUID());
  try {
    const file = await open(temporary, 'wx', 0o600);
    try {
      await file.writeFile(JSON.stringify(data));
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, join(dir, name));
  } finally {
    await rm(temporary, { force: true });
  }
}
export const uuids = async (dir: string, suffix = '') =>
  (await readdir(dir)).filter(
    (name) =>
      name.endsWith(suffix) &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(
        name.slice(0, name.length - suffix.length),
      ),
  );
