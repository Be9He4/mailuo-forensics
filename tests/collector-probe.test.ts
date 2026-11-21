import { it, expect } from 'vitest';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { probeCollector } from '@adapters/collector-probe';
it('checks platform, missing binary, hash and version without invoking collection', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-probe-'));
  let calls = 0;
  const version = async () => {
    calls++;
    return 'LovelyWinInspect 0.1.1';
  };
  expect((await probeCollector(root, 'linux', version)).state).toBe('unsupported');
  expect((await probeCollector(root, 'win32', version)).state).toBe('unavailable');
  await writeFile(
    join(root, 'baseline.lock.json'),
    JSON.stringify({ collectorArtifact: { path: 'exe', sha256: 'bad' } }),
  );
  expect((await probeCollector(root, 'win32', version)).state).toBe('unavailable');
  expect(calls).toBe(0);
  await writeFile(join(root, 'exe'), 'synthetic');
  expect((await probeCollector(root, 'win32', version)).detail).toContain('不匹配');
  expect(calls).toBe(0);
  await writeFile(
    join(root, 'baseline.lock.json'),
    JSON.stringify({
      collectorArtifact: {
        path: 'exe',
        sha256: createHash('sha256').update('synthetic').digest('hex'),
      },
    }),
  );
  expect((await probeCollector(root, 'win32', version)).state).toBe('available');
  expect(calls).toBe(1);
  expect(
    (
      await probeCollector(root, 'win32', async () => {
        throw new Error('version failure');
      })
    ).state,
  ).toBe('unavailable');
  expect((await probeCollector(root, 'win32', async () => 'invalid')).state).toBe('unavailable');
});
