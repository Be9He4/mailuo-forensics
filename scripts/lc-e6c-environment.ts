import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const e6cRepo = resolve('.');
const cliSha256 = 'ad766684f403923ab8521fa1d9a12c88d07e6fb97def47d5d227e61256a66e1a';

export async function e6cEnvironment(label: 'native' | 'desktop') {
  assert.equal(process.platform, 'win32');
  const cliPath = join(
    e6cRepo,
    '.work/windows-lc-release-20261127/target/x86_64-pc-windows-msvc/release/lovelycarve-cli.exe',
  );
  assert.equal(
    createHash('sha256')
      .update(await readFile(cliPath))
      .digest('hex'),
    cliSha256,
  );
  const logRoot = join(e6cRepo, '.work/windows-lc-e6c-20261127');
  await mkdir(logRoot, { recursive: true });
  const log = await mkdtemp(join(logRoot, label + '-'));
  const root = await mkdtemp(join(tmpdir(), 'mailuo-e6c-' + label + '-'));
  console.log(JSON.stringify({ log, root, cliPath, cliSha256 }));
  return { log, root, cliPath, cliSha256 };
}
