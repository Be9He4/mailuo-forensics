/** SDK-owned offline assets, copied only into the generated build directory. */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import manifest from './release-manifest.json';
import { richAssetsProfile } from './rich-assets-profile';
const profile = richAssetsProfile();
const root = resolve('dist/renderer/file-viewer');
const sdk = JSON.parse(await readFile('node_modules/@file-viewer/vue3-full/package.json', 'utf8'));
if (sdk.version !== '3.1.2') throw new Error('File Viewer SDK differs from pinned renderer');
execFileSync(
  process.execPath,
  [
    resolve('node_modules/@file-viewer/vue3-full/scripts/copy-assets.mjs'),
    root,
    '--clean',
    '--confirm',
    ...(profile === 'full' ? [] : ['--renderers', manifest.coreViewerAssetGroups.join(',')]),
    '--json',
  ],
  { stdio: 'inherit' },
);
