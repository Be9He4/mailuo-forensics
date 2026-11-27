import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  verifiedWin32AttributesAsset,
  win32AttributesAsset,
} from '../packages/adapters/src/wininspect-worker-reparse';

if (process.platform === 'win32' && process.arch === 'x64') {
  const asset = await verifiedWin32AttributesAsset('packages/adapters/' + win32AttributesAsset);
  const destination = 'dist/' + win32AttributesAsset;
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, asset);
}

await build({
  entryPoints: ['apps/desktop/electron/main.ts'],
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
