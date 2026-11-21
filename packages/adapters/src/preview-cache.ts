/** Disposable preview copies only; never traverses evidence or unknown cache layouts. */
import { readdir, readFile, lstat, unlink, rmdir, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { invariant } from '@domain/errors';
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const runName = new RegExp(`^${uuid}$`, 'i'),
  copyName = new RegExp(`^${uuid}\\.preview$`, 'i');
const ownerName = 'owner.json';
function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code !== 'ESRCH';
  }
}
const initializations = new Map<string, Promise<void>>();
export async function initializePreviewCache(dataRoot: string, runId: string) {
  const path = resolve(dataRoot, 'rich-preview-cache'),
    key = process.platform === 'win32' ? path.toLowerCase() : path;
  const previous = initializations.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r)),
    tail = previous.then(() => gate);
  initializations.set(key, tail);
  await previous;
  try {
    return await initializePreviewCacheUnlocked(dataRoot, runId);
  } finally {
    release();
    if (initializations.get(key) === tail) initializations.delete(key);
  }
}
async function initializePreviewCacheUnlocked(dataRoot: string, runId: string) {
  const root = resolve(dataRoot, 'rich-preview-cache');
  await mkdir(root, { recursive: true });
  invariant(!(await lstat(root)).isSymbolicLink(), 'RICH_CACHE_PATH', '预览缓存目录不能是链接');
  for (const item of await readdir(root, { withFileTypes: true })) {
    if (!item.isDirectory() || !runName.test(item.name)) continue;
    try {
      const directory = resolve(root, item.name),
        rel = relative(root, directory);
      invariant(
        !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../'),
        'RICH_CACHE_PATH',
        '缓存目录越界',
      );
      let owner: { format?: number; pid?: number; runId?: string };
      try {
        const metadata = join(directory, ownerName),
          stat = await lstat(metadata);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024) continue;
        const parsed: unknown = JSON.parse(await readFile(metadata, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
        owner = parsed;
      } catch (error) {
        if ((error as { code?: string }).code === 'ENOENT' || error instanceof SyntaxError)
          continue;
        throw error;
      }
      if (
        owner.format !== 1 ||
        owner.runId !== item.name ||
        !Number.isSafeInteger(owner.pid) ||
        owner.pid! <= 0 ||
        alive(owner.pid!)
      )
        continue;
      const files = await readdir(directory, { withFileTypes: true });
      if (files.some((f) => !f.isFile() || (f.name !== ownerName && !copyName.test(f.name))))
        continue;
      // Narrow, nonrecursive deletion: a foreign file makes this run ineligible.
      for (const file of files)
        if (file.name !== ownerName) await unlink(join(directory, file.name));
      await unlink(join(directory, ownerName));
      await rmdir(directory);
    } catch (error) {
      // Another instance may have reclaimed the same terminated owner first.
      if ((error as { code?: string }).code !== 'ENOENT') throw error;
    }
  }
  invariant(runName.test(runId), 'RICH_CACHE_ID', '缓存身份无效');
  const directory = join(root, runId);
  await mkdir(directory);
  await writeFile(
    join(directory, ownerName),
    JSON.stringify({ format: 1, pid: process.pid, runId }),
    { flag: 'wx' },
  );
  return directory;
}
export async function removePreviewCacheOwner(directory: string) {
  await unlink(join(directory, ownerName));
  await rmdir(directory);
}
