/**
 * Linux/WSL, from the repository root:
 *   node --import tsx scripts/export-prebuilt-ext4-fixtures.ts
 * On Windows, expand the ZIP and set MAILUO_PREBUILT_EXT4_DIR to the directory
 * containing manifest.json. Run the original native and Electron commands.
 * Non-ext4 prerequisites (fixed CLI, vendored fixtures, Python, plugin build
 * tools and the U1–U4 UI detector) remain the same.
 */
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fixturePython } from './fixture-python';
import { makeInspectImage, makeDockerImage } from './lc-inspect-e4-fixtures';
import { makeE2Image } from './lc08-lc12-e2-fixtures';
import { makeE3Image } from './lc08-lc14-e3-fixtures';
import { makeExportImage } from './lc11-lc13-lc14-fixtures';
import { generatePluginImage } from './lc16-lc17-fixtures';
import { fixtureEntry, prebuiltExt4Env, type FixtureManifest } from './prebuilt-ext4';
import { makeU1Image, makeU2Image, makeU3Image, makeU4Image } from './ui-ext4-fixtures';

if (process.platform !== 'linux') throw new Error('Export the ext4 fixtures on Linux or WSL');
// Export always builds fresh, even when invoked from a shell configured to consume a bundle.
delete process.env[prebuiltExt4Env];

const generators = {
  'lc-inspect-e4/inspect.ext4': makeInspectImage,
  'lc-inspect-e4/docker-host.ext4': makeDockerImage,
  'lc08-lc12-e2/browse.ext4': makeE2Image,
  'lc08-lc14-e3/facts.ext4': makeE3Image, // Desktop copies it to other.ext4 in its own scratch dir.
  'lc11-lc13-lc14/sample.img': makeExportImage,
  'lc16-lc17/synthetic-linux.img': generatePluginImage,
  'ui-u1/fixture.ext4': makeU1Image,
  'ui-u2/fixture.ext4': makeU2Image,
  'ui-u3/dense.ext4': makeU3Image,
  'ui-u4/dense.ext4': makeU4Image,
};
const journals = {
  'lc08-lc12/journal.img': 'sources/journal.img',
  'lc08-lc12/no-journal.img': 'sources/no-journal.img',
  // Expected jbd2 sequence, filesystem block and journal offset for each history entry.
  'lc08-lc12/journal.json': 'oracle/journal.json',
};

const work = resolve('.work');
await mkdir(work, { recursive: true });
const staging = await mkdtemp(join(work, 'prebuilt-ext4-export-'));
const bundle = join(staging, 'bundle');
const treeRoot = join(staging, 'trees');
const archive = join(staging, 'bundle.zip');
const manifest: FixtureManifest = { version: 1, files: {} };
try {
  await mkdir(treeRoot);
  for (const [relative, generate] of Object.entries(generators)) {
    const destination = join(bundle, relative);
    await mkdir(dirname(destination), { recursive: true });
    await generate(destination, join(treeRoot, relative.replace('/', '-')));
    manifest.files[relative] = await fixtureEntry(destination, relative);
  }

  const journalRoot = await mkdtemp(join(work, 'lc08-lc12-export-'));
  try {
    execFileSync(
      fixturePython(),
      [resolve('scripts/make-lc08-lc12-fixtures.py'), journalRoot, '--ext4-only'],
      { stdio: 'inherit', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } },
    );
    await mkdir(join(bundle, 'lc08-lc12'));
    for (const [relative, source] of Object.entries(journals)) {
      const destination = join(bundle, relative);
      await cp(join(journalRoot, source), destination);
      manifest.files[relative] = await fixtureEntry(destination, relative);
    }
  } finally {
    await rm(journalRoot, { recursive: true, force: true });
  }

  await writeFile(join(bundle, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  execFileSync(
    fixturePython(),
    [
      '-c',
      'import sys, zipfile\nwith zipfile.ZipFile(sys.argv[1], "x", zipfile.ZIP_DEFLATED) as archive:\n    for path in sys.argv[2:]: archive.write(path, path)',
      archive,
      'manifest.json',
      ...Object.keys(manifest.files),
    ],
    { cwd: bundle, stdio: 'inherit' },
  );

  const destination = join(work, 'prebuilt-ext4-fixtures');
  await rm(destination, { recursive: true, force: true });
  await rename(bundle, destination);
  await rename(archive, destination + '.zip');
  console.log(
    `Exported ${Object.keys(generators).length + 2} images to ${destination} and ${destination}.zip`,
  );
} finally {
  await rm(staging, { recursive: true, force: true });
}
