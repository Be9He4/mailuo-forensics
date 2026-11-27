import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fixturePython } from './fixture-python';

export async function makeStructuredFixtures(label: 'native' | 'desktop') {
  await mkdir('.work', { recursive: true });
  const root = await mkdtemp(resolve('.work', `lc10-structured-${label}-`));
  const fixtures = join(root, 'fixtures');
  const run = spawnSync(fixturePython(), ['scripts/synthetic-lc10-structured.py', fixtures], {
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.error?.message ?? run.stderr);
  return {
    root,
    source: join(fixtures, 'source'),
    plaintext: join(fixtures, 'plaintext'),
    workspace: join(root, 'workspace'),
  };
}
