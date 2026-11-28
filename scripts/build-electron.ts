import { build } from 'esbuild';
import { copyFile, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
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

await build({
  entryPoints: ['apps/desktop/electron/entry.ts'],
  outfile: 'dist/main.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
  // Source modules use import.meta.url; the CJS bundle locates native assets beside dist/main.cjs.
  define: { 'import.meta.url': 'undefined' },
  supported: { 'top-level-await': false },
});
await build({
  entryPoints: ['apps/desktop/electron/preload.ts'],
  outfile: 'dist/preload.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
});
