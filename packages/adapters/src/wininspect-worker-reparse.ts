import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { basename, dirname, join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { wiWorkerRelativePathSchema } from '@contracts';
import { AppError, errorMessage, invariant } from '@domain/errors';
import type { CheckReparsePoints } from './wininspect-worker-artifacts';

export const win32AttributesAsset = 'native/win32-x64/file-attributes.exe';
// Rebuilt and reviewed with file-attributes.c; the same pin is checked at staging and launch.
const sha256 = '592d0bfd373342485f1556cb7322cc16d5c394d1897ff80641ec1e6304f521cf';

export async function verifiedWin32AttributesAsset(path: string) {
  invariant((await lstat(path)).isFile(), 'WI_WORKER_PATH', 'Win32 属性工具须为普通文件');
  const bytes = await readFile(path);
  invariant(
    createHash('sha256').update(bytes).digest('hex') === sha256,
    'WI_WORKER_PATH',
    'Win32 属性工具 SHA-256 不匹配',
  );
  return bytes;
}

function nativeAssetPath() {
  if (typeof __dirname === 'string' && !import.meta.url) {
    // dist/main.cjs in a loose package; ASAR builds must ship this executable unpacked.
    const parent = dirname(__dirname);
    const dist =
      basename(parent) === 'app.asar' ? join(parent + '.unpacked', basename(__dirname)) : __dirname;
    return join(dist, win32AttributesAsset);
  }
  return fileURLToPath(new URL('../' + win32AttributesAsset, import.meta.url));
}

export async function verifyInstalledWin32Attributes() {
  return verifiedWin32AttributesAsset(nativeAssetPath());
}

function request(root: string, parts: readonly string[]) {
  const windowsRoot = root.replaceAll('/', '\\');
  invariant(
    /^(?:[a-z]:\\|\\\\)/i.test(windowsRoot) && !root.includes('\0'),
    'WI_WORKER_PATH',
    'Win32 属性检查需要绝对路径',
  );
  const base = win32.toNamespacedPath(win32.resolve(windowsRoot));
  invariant(
    /^\\\\\?\\(?:[a-z]:\\|UNC\\[^\\]+\\[^\\]+(?:\\|$))/i.test(base),
    'WI_WORKER_PATH',
    'Win32 属性检查需要盘符或 UNC 路径',
  );
  invariant(
    parts.every(
      (part) => !part.includes('/') && wiWorkerRelativePathSchema.safeParse(part).success,
    ),
    'WI_WORKER_PATH',
    'Win32 属性检查包含无效路径组件',
  );
  const path = parts.length ? base + (base.endsWith('\\') ? '' : '\\') + parts.join('\\') : base;
  // Use stdin, not the command line: UTF-16 spans the extended-path limit without quoting.
  invariant(path.length <= 32766, 'WI_WORKER_PATH', 'Win32 路径过长，无法核对文件属性');
  const packet = Buffer.alloc((path.length + 2) * 2);
  packet.writeUInt16LE(base.length);
  packet.write(path, 2, 'utf16le');
  return packet;
}

export const checkWin32ReparsePoints: CheckReparsePoints = async (root, parts) => {
  try {
    invariant(
      process.platform === 'win32' && process.arch === 'x64',
      'WI_WORKER_PATH',
      'Win32 属性工具仅支持 Windows x64',
    );
    const packet = request(root, parts);
    const exe = nativeAssetPath();
    await verifiedWin32AttributesAsset(exe);
    await new Promise<void>((resolve, reject) => {
      const child = execFile(
        exe,
        [],
        { shell: false, windowsHide: true, timeout: 5000, maxBuffer: 4096 },
        (error) => {
          if (!error) resolve();
          else if (error.code === 10)
            reject(new AppError('WI_WORKER_PATH', 'GetFileAttributesW：检测到重解析点 (0x400)'));
          else if (error.code === 11)
            reject(new AppError('WI_WORKER_PATH', 'GetFileAttributesW：INVALID_FILE_ATTRIBUTES'));
          else reject(error);
        },
      );
      // execFile reports a failed launch or early exit; the helper otherwise reads until EOF.
      child.stdin!.on('error', reject);
      child.stdin!.end(packet);
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('WI_WORKER_PATH', '无法核对 Win32 文件属性：' + errorMessage(error));
  }
};
