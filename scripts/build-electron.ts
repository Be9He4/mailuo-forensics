import { build } from 'esbuild';
import { copyFile, lstat, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  winInspectArtifact,
  winInspectRuntimePath,
} from '../packages/adapters/src/wininspect-installation';
import { verifyWinInspectWorkerArtifact } from '../packages/adapters/src/wininspect-worker-probe';
import {
  verifiedWin32AttributesAsset,
  win32AttributesAsset,
} from '../packages/adapters/src/wininspect-worker-reparse';

if (process.platform === 'win32' && process.arch === 'x64') {
  const asset = await verifiedWin32AttributesAsset('packages/adapters/' + win32AttributesAsset);
  const destination = 'dist/' + win32AttributesAsset;
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, asset);
  const root = resolve('.');
  const lock = JSON.parse(await readFile('baseline.lock.json', 'utf8'));
  for (const [key, supplied] of [
    ['offlineWorkerArtifact', process.env.MAILUO_WI_WORKER_ARTIFACT],
    ['collectorArtifact', process.env.MAILUO_WI_LEGACY_ARTIFACT],
    ['responseArtifact', process.env.MAILUO_WI_RESPONSE_ARTIFACT],
  ] as const) {
    const artifact = winInspectArtifact(root, lock, key, false);
    if (supplied) artifact.path = resolve(supplied);
    const path = winInspectRuntimePath(root, key);
    try {
      await verifyWinInspectWorkerArtifact(artifact);
    } catch (error) {
      if (
        supplied ||
        process.env.MAILUO_WI_REQUIRE_NATIVE === '1' ||
        (error as NodeJS.ErrnoException).code !== 'ENOENT'
      )
        throw error;
      // Source-only builds can run without native acquisition binaries. Never ship stale copies.
      await unlink(path).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw e;
      });
      console.warn('未配置 Windows 采集产物：' + artifact.path);
      continue;
    }
    await copyFile(artifact.path, path);
  }
}

const wechatName = process.platform === 'win32' ? 'mailuo-wechat-copy.exe' : 'mailuo-wechat-copy';
const wechatSource =
  process.env.MAILUO_WECHAT_COPY_BUILD ?? '.work/wechat-copy/release/' + wechatName;
const wechatTarget = 'dist/native/' + wechatName;
const helper = await lstat(wechatSource).catch((error: NodeJS.ErrnoException) => {
  if (error.code !== 'ENOENT' || process.env.MAILUO_WECHAT_COPY_BUILD) throw error;
  return undefined;
});
if (helper) {
  if (!helper.isFile() || helper.isSymbolicLink())
    throw new Error('微信副本解密工具必须是普通文件');
  await mkdir(dirname(wechatTarget), { recursive: true });
  await copyFile(wechatSource, wechatTarget);
  await copyFile(
    'packages/adapters/native/wechat-copy/NOTICE.md',
    'dist/native/wechat-copy-NOTICE.md',
  );
  await copyFile(
    'third-party/LovelyCarve/src-tauri/vendor/sqlite-core/LICENSE',
    'dist/native/wechat-copy-sqlite-core-LICENSE',
  );
} else {
  await unlink(wechatTarget).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

const correlationWorker = await build({
  entryPoints: ['packages/adapters/src/correlation-worker.ts'],
  write: false,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
});
await build({
  entryPoints: ['apps/desktop/electron/entry.ts'],
  sourcemap: 'external',
  outfile: 'dist/main.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
  // Source modules use import.meta.url; the CJS bundle locates native assets beside dist/main.cjs.
  define: {
    'import.meta.url': 'undefined',
    MAILUO_CORRELATION_WORKER: JSON.stringify(correlationWorker.outputFiles[0].text),
  },
  supported: { 'top-level-await': false },
});
await build({
  entryPoints: ['apps/desktop/electron/preload.ts'],
  sourcemap: 'external',
  outfile: 'dist/preload.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
});
