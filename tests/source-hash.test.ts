import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { truncateSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { AppError } from '@domain/errors';
import { SourceHashAdapter } from '@adapters/source-hash';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { createApplication, type Application } from '@application';
import type { EvidenceRecord } from '@contracts';
/** Native parsing is bypassed only in this unit fixture; file hashing and SQLite are real. */
class Controlled extends NativeEvidenceAdapter {
  override async open() {}
}
let root: string, source: string, app: Application, e: EvidenceRecord;
async function invoke(operation: string, args: any = {}): Promise<any> {
  const r = await app.invoke({ operation, ...args } as any);
  if (!r.ok) throw new Error(r.error.message);
  return r.data;
}
async function wait(id: string) {
  let t: any;
  await expect
    .poll(async () => {
      t = (await invoke('workspace.get')).tasks.find((t: any) => t.id === id);
      return t.state;
    })
    .toMatch(/^(succeeded|failed|cancelled)$/);
  return t;
}
async function start() {
  return invoke('evidence.hash', { evidenceId: e.id, scope: 'source-file' });
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mailuo-source-hash-'));
  source = join(root, 'source.img');
  await writeFile(source, Buffer.alloc(9 * 1024 ** 2, 41));
  app = await createApplication({
    dataRoot: join(root, 'workspace'),
    repoRoot: resolve('.'),
    nativePort: new Controlled(join(root, 'workspace'), 'controlled-only'),
  });
  const c = await invoke('cases.create', { name: 'Physical hash unit' });
  e = await invoke('evidence.addNative', { caseId: c.id, path: source });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await app.close();
  await rm(root, { recursive: true, force: true });
});
it('hashes exact physical bytes with progress and persists explicit scope after restart', async () => {
  const t = await wait((await start()).id);
  expect(t.state).toBe('succeeded');
  const expected = createHash('sha256')
    .update(await readFile(source))
    .digest('hex');
  expect(t.result).toBe(expected);
  expect(t.progress).toBe(String(9 * 1024 ** 2));
  expect(t.evidenceOperation.scope).toBe('source-file');
  expect(t.evidenceOperation.result.algorithm).toBe('SHA-256');
  await app.close();
  app = await createApplication({
    dataRoot: join(root, 'workspace'),
    repoRoot: resolve('.'),
    nativePort: new Controlled(join(root, 'workspace'), 'controlled-only'),
  });
  const record = (await invoke('evidence.operations', { evidenceId: e.id })).items[0];
  expect(record.result.sha256).toBe(expected);
  expect(record.sourceFingerprint).toEqual(e.sourceFingerprint);
  expect(record.finishedAt).toBeTruthy();
});
it('changed source after restart fails without replacing stored fingerprint or old hash', async () => {
  const t = await wait((await start()).id);
  await app.close();
  await writeFile(source, Buffer.alloc(4096, 42));
  app = await createApplication({
    dataRoot: join(root, 'workspace'),
    repoRoot: resolve('.'),
    nativePort: new Controlled(join(root, 'workspace'), 'controlled-only'),
  });
  const changed = await wait((await start()).id);
  expect(changed.state).toBe('failed');
  expect(changed.evidenceOperation.result.errorCode).toBe('SOURCE_CHANGED');
  expect(changed.result).toBeUndefined();
  const w = await invoke('workspace.get');
  expect(w.evidence[0].sourceFingerprint).toEqual(e.sourceFingerprint);
  const history = await invoke('evidence.operations', { evidenceId: e.id });
  expect(history.items.find((r: any) => r.id === t.id).result.sha256).toBe(t.result);
});
it('returns no full hash when cancelled during actual streaming', async () => {
  const controller = new AbortController();
  const progress: string[] = [];
  await expect(
    new SourceHashAdapter().hash(e, controller.signal, (bytes) => {
      progress.push(bytes);
      if (BigInt(bytes) > 0n) controller.abort();
    }),
  ).rejects.toMatchObject({ code: 'TASK_CANCELLED' });
  expect(progress).toContain('4194304');
});
it('detects real short reads after concurrent truncation', async () => {
  let changed = false;
  await expect(
    new SourceHashAdapter().hash(e, new AbortController().signal, (bytes) => {
      if (!changed && BigInt(bytes) > 0n) {
        changed = true;
        truncateSync(source, 0);
      }
    }),
  ).rejects.toMatchObject({ code: 'INCOMPLETE_RESULT' });
});
it('detects same-size modifications after final read without reporting content verification', async () => {
  let changed = false;
  await expect(
    new SourceHashAdapter().hash(e, new AbortController().signal, (bytes, total) => {
      if (!changed && bytes === total) {
        changed = true;
        writeFileSync(source, Buffer.alloc(Number(total), 43));
      }
    }),
  ).rejects.toMatchObject({ code: 'SOURCE_CHANGED' });
});
it('rejects folder and unsupported segmented-file scope', async () => {
  await expect(
    new SourceHashAdapter().hash(
      { ...e, sourceFingerprint: { ...e.sourceFingerprint!, kind: 'directory' } },
      new AbortController().signal,
      () => {},
    ),
  ).rejects.toMatchObject({ code: 'HASH_SCOPE' });
  await expect(
    new SourceHashAdapter().hash(
      { ...e, sourcePath: join(root, 'evidence.E01') },
      new AbortController().signal,
      () => {},
    ),
  ).rejects.toMatchObject({ code: 'HASH_SCOPE' });
});
it('blocks concurrent batch/view work and release cancels the owned physical hash', async () => {
  let ready!: () => void;
  const entered = new Promise<void>((r) => {
    ready = r;
  });
  vi.spyOn(SourceHashAdapter.prototype, 'hash').mockImplementation(async (_e, signal) => {
    ready();
    await new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }));
    throw new AppError('TASK_CANCELLED', 'cancelled');
  });
  const t = await start();
  await entered;
  await expect(invoke('files.batchHash', { evidenceId: e.id, paths: ['fake'] })).rejects.toThrow(
    /长任务/,
  );
  await invoke('evidence.closeNative', { evidenceId: e.id });
  const result = await wait(t.id);
  expect(result.state).toBe('cancelled');
});
it('exposes computed hash when terminal SQLite history write fails', async () => {
  vi.spyOn(SqliteWorkspaceRepository.prototype, 'insertEvidenceOperation').mockImplementation(
    () => {
      throw new Error('controlled disk fault');
    },
  );
  const t = await wait((await start()).id);
  expect(t.state).toBe('failed');
  expect(t.evidenceOperation.historySaved).toBe(false);
  expect(t.result).toMatch(/^[a-f0-9]{64}$/);
  expect(t.evidenceOperation.result.errorCode).toBe('RESULT_SAVE_FAILED');
});
