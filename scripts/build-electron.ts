import { build } from 'esbuild';
await build({
  entryPoints: ['apps/desktop/electron/main.ts'],
  outfile: 'dist/main.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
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
