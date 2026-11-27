import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { WindowsCollector } from '@adapters/collector';
import { createWindowsCollection } from '@adapters/wininspect-collection';
import { winInspectArtifact, winInspectRuntimePath } from '@adapters/wininspect-installation';
import { WinInspectWorker } from '@adapters/wininspect-worker';
import { verifyWinInspectWorkerArtifact } from '@adapters/wininspect-worker-probe';

const baseline = {
  offlineWorkerArtifact: { path: 'worker.exe', sha256: 'a'.repeat(64) },
  collectorArtifact: { path: 'legacy.exe', sha256: 'b'.repeat(64) },
};
const root = resolve('vm1b-fixture');
const options = {
  repoRoot: root,
  dataRoot: root,
  baseline,
  sources: () => [],
  platform: 'win32',
  arch: 'x64',
};

afterEach(() => vi.unstubAllEnvs());

it('selects the pinned Worker by default and requires an explicit legacy rollback', () => {
  vi.stubEnv('MAILUO_WI_COLLECTOR', undefined);
  expect(createWindowsCollection(options).port).toBeInstanceOf(WinInspectWorker);
  expect(createWindowsCollection(options).initial.id).toBe('wininspect-worker');
  vi.stubEnv('MAILUO_WI_COLLECTOR', 'legacy');
  expect(createWindowsCollection(options).port).toBeInstanceOf(WindowsCollector);
  expect(createWindowsCollection(options).initial.id).toBe('wininspect');
  expect(() => createWindowsCollection({ ...options, setting: 'automatic' })).toThrow(
    /MAILUO_WI_COLLECTOR/,
  );
});

it('resolves only packaged paths in loose or unpacked ASAR layouts', () => {
  expect(winInspectArtifact(root, baseline, 'offlineWorkerArtifact', true)).toEqual({
    path: join(root, 'dist', 'native', 'win32-x64', 'LovelyWinInspectWorker.exe'),
    sha256: baseline.offlineWorkerArtifact.sha256,
  });
  expect(winInspectRuntimePath(join(root, 'resources', 'app.asar'), 'collectorArtifact')).toBe(
    join(
      root,
      'resources',
      'app.asar.unpacked',
      'dist',
      'native',
      'win32-x64',
      'LovelyWinInspect.exe',
    ),
  );
});

it('rejects the wrong installed Worker without selecting legacy', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'wi-install-test-'));
  try {
    await writeFile(join(temp, 'worker.exe'), 'not the pinned executable');
    const artifact = winInspectArtifact(temp, baseline, 'offlineWorkerArtifact', false);
    await expect(verifyWinInspectWorkerArtifact(artifact)).rejects.toMatchObject({
      code: 'WI_WORKER_CHANGED',
    });
    expect(
      createWindowsCollection({ ...options, repoRoot: temp, setting: 'worker' }).port,
    ).toBeInstanceOf(WinInspectWorker);
  } finally {
    await rm(temp, { recursive: true });
  }
});
