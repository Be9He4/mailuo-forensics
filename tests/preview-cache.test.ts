import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  initializePreviewCache,
  removePreviewCacheOwner,
} from '../packages/adapters/src/preview-cache';
it('reclaims a terminated owner while preserving live owners and unknown content', async () => {
  const root = await mkdtemp(resolve('.work', 'preview-cache-test-')),
    cache = join(root, 'rich-preview-cache');
  await mkdir(cache);
  const exited = spawnSync(process.execPath, ['-e', 'process.exit(0)']);
  expect(exited.status).toBe(0);
  const dead = exited.pid,
    stale = randomUUID(),
    live = randomUUID(),
    foreign = randomUUID();
  for (const [runId, pid] of [
    [stale, dead],
    [live, process.pid],
    [foreign, dead],
  ] as const) {
    const directory = join(cache, runId);
    await mkdir(directory);
    await writeFile(join(directory, 'owner.json'), JSON.stringify({ format: 1, pid, runId }));
    await writeFile(join(directory, `${randomUUID()}.preview`), 'synthetic preview');
  }
  await writeFile(join(cache, foreign, 'preserve.txt'), 'foreign file');
  const unknown = join(cache, randomUUID());
  await mkdir(unknown);
  await writeFile(join(unknown, 'unmarked.preview'), 'preserve unmarked');
  const malformed = join(cache, randomUUID());
  await mkdir(malformed);
  await writeFile(join(malformed, 'owner.json'), 'null');
  const runId = randomUUID(),
    secondId = randomUUID();
  const [own, second] = await Promise.all([
    initializePreviewCache(root, runId),
    initializePreviewCache(root, secondId),
  ]);
  expect(await readdir(cache)).not.toContain(stale);
  expect(await readdir(cache)).toContain(live);
  expect(await readFile(join(cache, foreign, 'preserve.txt'), 'utf8')).toBe('foreign file');
  expect(await readFile(join(unknown, 'unmarked.preview'), 'utf8')).toBe('preserve unmarked');
  await removePreviewCacheOwner(own);
  await removePreviewCacheOwner(second);
  expect(await readdir(cache)).not.toContain(runId);
});
