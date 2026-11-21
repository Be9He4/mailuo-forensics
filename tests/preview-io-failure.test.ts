import { it, expect } from 'vitest';
import { mkdtemp, writeFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { RichPreviewAdapter } from '../packages/adapters/src/rich-preview';
import type { NativeEvidencePort } from '@domain/ports';
import type { EvidenceRecord } from '@contracts';
it('cleans an actual partial copy after controlled ENOSPC and permits another lease', async () => {
  const root = await mkdtemp(resolve('.work', 'preview-io-failure-')),
    e = { id: randomUUID(), caseId: randomUUID(), kind: 'native' } as EvidenceRecord;
  let fail = true,
    declared = '3221225472',
    attempts = 0;
  const native = {
    context: async () => ({ node: { size: declared, name: 'known.mp4' } }),
    export: async (_e: unknown, _n: unknown, path: string) => {
      attempts++;
      await writeFile(path, 'copy');
      if (fail) throw Object.assign(new Error('controlled ENOSPC'), { code: 'ENOSPC' });
      return {
        outputVerified: true,
        bytes: '4',
        sha256: createHash('sha256').update('copy').digest('hex'),
        node: { size: '4', name: 'known.mp4', modifiedAt: '2026-10-30T00:00:00Z' },
        source: {},
      };
    },
  } as unknown as NativeEvidencePort;
  const adapter = new RichPreviewAdapter(root, native, () => []),
    failedId = randomUUID();
  await expect(
    adapter.open(failedId, e, 'node', new AbortController().signal, () => {}),
  ).rejects.toThrow('ENOSPC');
  expect((await adapter.asset(failedId, null, 'GET')).status).toBe(404);
  for (const run of await readdir(join(root, 'rich-preview-cache')))
    expect(await readdir(join(root, 'rich-preview-cache', run))).toEqual(['owner.json']);
  // A leaked 3GiB reservation would reject this second attempt before its I/O.
  await expect(
    adapter.open(randomUUID(), e, 'node', new AbortController().signal, () => {}),
  ).rejects.toThrow('ENOSPC');
  expect(attempts).toBe(2);
  fail = false;
  declared = '4';
  const readyId = randomUUID();
  await adapter.open(readyId, e, 'node', new AbortController().signal, () => {});
  expect(
    await new Response((await adapter.asset(readyId, null, 'GET')).body as BodyInit).text(),
  ).toBe('copy');
  await adapter.close();
  expect(await readdir(join(root, 'rich-preview-cache'))).toEqual([]);
});
it('removes a partially written copy when preparation is cancelled', async () => {
  const root = await mkdtemp(resolve('.work', 'preview-cancel-')),
    e = { id: randomUUID(), caseId: randomUUID(), kind: 'native' } as EvidenceRecord;
  let start!: () => void;
  const started = new Promise<void>((r) => (start = r));
  const native = {
    context: async () => ({ node: { size: '1024', name: 'known.mp4' } }),
    export: async (_e: unknown, _n: unknown, path: string, _s: unknown, signal: AbortSignal) => {
      await writeFile(path, 'partial');
      start();
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      );
    },
  } as unknown as NativeEvidencePort;
  const adapter = new RichPreviewAdapter(root, native, () => []),
    id = randomUUID(),
    controller = new AbortController(),
    promise = adapter.open(id, e, 'node', controller.signal, () => {});
  await started;
  controller.abort();
  await expect(promise).rejects.toThrow();
  expect((await adapter.asset(id, null, 'GET')).status).toBe(404);
  await adapter.close();
  expect(await readdir(join(root, 'rich-preview-cache'))).toEqual([]);
});
