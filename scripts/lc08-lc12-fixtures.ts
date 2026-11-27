import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fixturePython } from './fixture-python';

export async function makeFilesystemFixtures(label: string) {
  await mkdir('.work', { recursive: true });
  const root = await mkdtemp(resolve('.work', `lc08-lc12-${label}-`));
  execFileSync(fixturePython(), [resolve('scripts/make-lc08-lc12-fixtures.py'), root], {
    stdio: 'inherit',
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
  const sources = join(root, 'sources');
  const oracle = join(root, 'oracle');
  const output = join(root, 'output');
  const workspace = join(root, 'workspace');
  const direct = join(root, 'direct');
  await Promise.all([output, workspace, direct].map((path) => mkdir(path)));
  return {
    root,
    sources,
    oracle,
    output,
    workspace,
    direct,
    ads: join(sources, 'ads.img'),
    ext4: join(sources, 'journal.img'),
    noJournal: join(sources, 'no-journal.img'),
  };
}

export async function sha256(path: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function sourceHashes(directory: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const name of (await readdir(directory)).sort())
    result[name] = await sha256(join(directory, name));
  return result;
}
