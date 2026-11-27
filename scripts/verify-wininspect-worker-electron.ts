import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { win32AttributesAsset } from '../packages/adapters/src/wininspect-worker-reparse';

if (process.platform !== 'win32' || process.arch !== 'x64')
  throw new Error('This smoke requires Windows x64.');

await mkdir('.work', { recursive: true });
const run = await mkdtemp(resolve('.work/wi-w1-electron-'));
const app = join(run, '离线 App');
const dist = join(app, 'dist');
const exe = join(dist, win32AttributesAsset);
await mkdir(dirname(exe), { recursive: true });
await copyFile(resolve('dist', win32AttributesAsset), exe);
await writeFile(join(app, 'package.json'), JSON.stringify({ main: 'dist/main.cjs' }));
await build({
  entryPoints: ['tests/fixtures/wininspect-worker-electron.ts'],
  outfile: join(dist, 'main.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
  define: { 'import.meta.url': 'undefined' },
});

const electron = createRequire(import.meta.url)('electron') as string;
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const { stdout, stderr } = await promisify(execFile)(
  electron,
  [app, '--user-data-dir=' + join(run, 'profile')],
  { cwd: run, env, shell: false, windowsHide: true, timeout: 30000 },
);
console.log(stdout.trim());
if (stderr.trim()) console.error(stderr.trim());
