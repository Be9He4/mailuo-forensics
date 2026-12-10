import { constants } from 'node:fs';
import { lstat, realpath, readdir, open } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path';
import { createHash } from 'node:crypto';
import type { DirectoryPort } from '@domain/ports';
import type { FilePage, FileRecord, Preview, SourceFingerprint } from '@contracts';
import { invariant } from '@domain/errors';

function inside(root: string, target: string): boolean {
  const path = relative(root, target);
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path));
}
function components(path: string): string[] {
  invariant(
    !path.includes('\0') &&
      !isAbsolute(path) &&
      !win32.isAbsolute(path) &&
      !/^[A-Za-z]:/.test(path),
    'UNSAFE_PATH',
    '需要检材内部相对路径',
  );
  const parts = path.split(/[\\/]/).filter((part) => part !== '' && part !== '.');
  invariant(!parts.includes('..'), 'UNSAFE_PATH', '路径不得越过检材根目录');
  return parts;
}

/** Read-only logical-directory adapter. This is a separate Node capability, not a disk-image parser. */
export class LocalDirectoryAdapter implements DirectoryPort {
  constructor(private readonly workspaceRoot: string) {}
  async register(
    path: string,
  ): Promise<{ root: string; name: string; sourceFingerprint: SourceFingerprint }> {
    const root = await realpath(resolve(path));
    const stat = await lstat(root, { bigint: true });
    invariant(stat.isDirectory(), 'NOT_DIRECTORY', '请选择文件夹检材');
    const workspace = await realpath(this.workspaceRoot);
    invariant(
      !inside(root, workspace) && !inside(workspace, root),
      'WORKSPACE_OVERLAP',
      '检材目录与工作目录不得相互包含',
    );
    return {
      root,
      name: basename(root) || root,
      sourceFingerprint: {
        path: root,
        kind: 'directory',
        device: stat.dev.toString(),
        fileId: stat.ino.toString(),
        capturedAt: new Date().toISOString(),
        origin: 'registered',
      },
    };
  }
  private async locate(root: string, path: string): Promise<string> {
    const actualRoot = await realpath(root);
    invariant(actualRoot === root, 'SOURCE_CHANGED', '检材根目录身份已变化，请重新登记');
    let target = root;
    for (const part of components(path)) {
      target = join(target, part);
      invariant(
        !(await lstat(target)).isSymbolicLink(),
        'SYMLINK_BLOCKED',
        '首版逻辑检材不跟随符号链接',
      );
    }
    invariant(inside(root, await realpath(target)), 'UNSAFE_PATH', '路径越过检材根目录');
    return target;
  }
  async list(root: string, path: string, page: number, pageSize: number): Promise<FilePage> {
    const target = await this.locate(root, path);
    const entries = await readdir(target, { withFileTypes: true });
    invariant(
      entries.length <= 200_000,
      'DIRECTORY_LIMIT',
      '此目录超过首版枚举上限，尚未实现流式目录索引',
    );
    entries.sort(
      (a, b) =>
        Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name, 'zh-CN'),
    );
    const items = await Promise.all(
      entries.slice(page * pageSize, (page + 1) * pageSize).map(async (entry) => {
        const itemPath = [...components(path), entry.name].join('/');
        const kind: FileRecord['kind'] = entry.isSymbolicLink()
          ? 'symlink'
          : entry.isDirectory()
            ? 'directory'
            : entry.isFile()
              ? 'file'
              : 'other';
        try {
          const stat = await lstat(join(target, entry.name), { bigint: true });
          return {
            name: entry.name,
            path: itemPath,
            kind,
            size: stat.size.toString(),
            modifiedAt: new Date(Number(stat.mtimeMs)).toISOString(),
            readable: kind !== 'symlink' && kind !== 'other',
            deleted: false,
          };
        } catch {
          return {
            name: entry.name,
            path: itemPath,
            kind,
            size: '0',
            modifiedAt: '',
            readable: false,
            deleted: false,
          };
        }
      }),
    );
    return { items, total: entries.length, page, pageSize, path: components(path).join('/') };
  }
  async reference(root: string, path: string) {
    const target = await this.locate(root, path);
    invariant((await lstat(target)).isFile(), 'NOT_FILE', '只能引用普通文件');
    const handle = await open(
      target,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    );
    try {
      const stat = await handle.stat({ bigint: true });
      const current = await lstat(await this.locate(root, path), { bigint: true });
      invariant(
        stat.isFile() &&
          current.isFile() &&
          current.ino === stat.ino &&
          current.dev === stat.dev &&
          current.size === stat.size &&
          current.mtimeNs === stat.mtimeNs,
        'SOURCE_CHANGED',
        '引用目标不是可确认的普通文件',
      );
      const node: FileRecord = {
        path,
        name: basename(target),
        kind: 'file',
        size: stat.size.toString(),
        modifiedAt: new Date(Number(stat.mtimeMs)).toISOString(),
        readable: true,
        deleted: false,
      };
      return {
        node,
        identity: JSON.stringify([stat.dev, stat.ino, stat.size, stat.mtimeNs].map(String)),
      };
    } finally {
      await handle.close();
    }
  }
  async preview(root: string, path: string, offset: string, length: number): Promise<Preview> {
    const position = BigInt(offset);
    invariant(
      position <= BigInt(Number.MAX_SAFE_INTEGER),
      'OFFSET_RANGE',
      '此逻辑文件适配器尚不支持超过安全整数范围的读取偏移',
    );
    const target = await this.locate(root, path);
    const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      invariant(inside(root, await realpath(target)), 'UNSAFE_PATH', '读取路径已发生变化');
      const before = await handle.stat({ bigint: true });
      invariant(before.isFile(), 'NOT_FILE', '只能预览普通文件');
      const wanted = Number(
        before.size > position
          ? before.size - position < BigInt(length)
            ? before.size - position
            : BigInt(length)
          : 0n,
      );
      const buffer = Buffer.alloc(wanted);
      let count = 0;
      while (count < wanted) {
        const result = await handle.read(buffer, count, wanted - count, Number(position) + count);
        invariant(result.bytesRead > 0, 'SHORT_READ', '源文件发生短读，预览未完成');
        count += result.bytesRead;
      }
      const after = await handle.stat({ bigint: true });
      invariant(
        before.size === after.size && before.mtimeNs === after.mtimeNs && before.ino === after.ino,
        'SOURCE_CHANGED',
        '读取期间源文件发生变化',
      );
      const binary = buffer.includes(0);
      return {
        path,
        size: before.size.toString(),
        offset,
        bytesRead: count,
        hex: buffer.toString('hex'),
        text: buffer.toString('utf8'),
        binary,
        truncated: position + BigInt(count) < before.size,
      };
    } finally {
      await handle.close();
    }
  }
  async hash(
    root: string,
    path: string,
    signal: AbortSignal,
    progress: (value: string, total: string) => void,
  ): Promise<string> {
    const target = await this.locate(root, path);
    const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      invariant(inside(root, await realpath(target)), 'UNSAFE_PATH', '读取路径已发生变化');
      const before = await handle.stat({ bigint: true });
      invariant(before.isFile(), 'NOT_FILE', '只能校验普通文件');
      const digest = createHash('sha256');
      let count = 0n;
      const stream = handle.createReadStream({
        highWaterMark: 1024 * 1024,
        autoClose: false,
        signal,
      });
      for await (const chunk of stream) {
        digest.update(chunk);
        count += BigInt(chunk.length);
        progress(count.toString(), before.size.toString());
      }
      const after = await handle.stat({ bigint: true });
      invariant(count === before.size, 'SHORT_READ', '读取字节数不完整，拒绝生成完整性校验值');
      invariant(
        before.size === after.size && before.mtimeNs === after.mtimeNs && before.ino === after.ino,
        'SOURCE_CHANGED',
        '校验期间源文件发生变化',
      );
      return digest.digest('hex');
    } finally {
      await handle.close().catch((error) => {
        if ((error as NodeJS.ErrnoException).code !== 'EBADF') throw error;
      });
    }
  }
}
