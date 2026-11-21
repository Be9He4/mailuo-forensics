import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createApplication, type Application } from '@application';
import type { AppRequest, CaseRecord, EvidenceRecord } from '@contracts';

let root: string;
let app: Application;
const start = () =>
  createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mailuo-archive-'));
  app = await start();
});
afterEach(async () => {
  await app.close();
  await rm(root, { force: true, recursive: true });
});
async function call<T>(request: AppRequest): Promise<T> {
  const reply = await app.invoke(request);
  if (!reply.ok) throw new Error(reply.error.code + ': ' + reply.error.message);
  return reply.data as T;
}
it('persists removal and archiving without changing IDs, and rejects a replacement source', async () => {
  const path = join(root, 'original');
  await mkdir(path);
  await writeFile(join(path, 'sample.txt'), 'unchanged');
  const a = await call<CaseRecord>({ operation: 'cases.create', name: 'A' });
  const b = await call<CaseRecord>({ operation: 'cases.create', name: 'B' });
  const add = (caseId: string) =>
    call<EvidenceRecord>({ operation: 'evidence.addDirectory', caseId, path });
  const ea = await add(a.id),
    eb = await add(b.id);
  expect(ea.id).not.toBe(eb.id);
  await expect(
    app.invoke({ operation: 'evidence.detach', caseId: b.id, evidenceId: ea.id }),
  ).resolves.toMatchObject({
    ok: false,
    error: { code: 'CASE_EVIDENCE' },
  });
  const removed = await call<EvidenceRecord>({
    operation: 'evidence.detach',
    caseId: a.id,
    evidenceId: ea.id,
  });
  expect(removed.detachedAt).toBeTruthy();
  await expect(
    app.invoke({ operation: 'files.list', evidenceId: ea.id, path: '' }),
  ).resolves.toMatchObject({
    ok: false,
    error: { code: 'EVIDENCE_DETACHED' },
  });
  await expect(
    app.invoke({ operation: 'files.list', evidenceId: eb.id, path: '' }),
  ).resolves.toMatchObject({ ok: true });
  const archived = await call<CaseRecord>({ operation: 'cases.archive', caseId: a.id });
  expect(archived.archivedAt).toBeTruthy();
  await app.close();
  app = await start();
  await expect(app.invoke({ operation: 'cases.open', caseId: a.id })).resolves.toMatchObject({
    ok: false,
    error: { code: 'CASE_ARCHIVED' },
  });
  await expect(app.invoke({ operation: 'delivery.prepare', caseId: a.id })).resolves.toMatchObject({
    ok: true,
  });
  expect(await call<CaseRecord>({ operation: 'cases.restore', caseId: a.id })).toEqual(a);
  await rename(path, join(root, 'saved-source'));
  await expect(
    app.invoke({ operation: 'evidence.addDirectory', caseId: a.id, path }),
  ).resolves.toMatchObject({ ok: false });
  await mkdir(path);
  await expect(
    app.invoke({ operation: 'evidence.addDirectory', caseId: a.id, path }),
  ).resolves.toMatchObject({
    ok: false,
    error: { code: 'SOURCE_CHANGED' },
  });
  await rename(path, join(root, 'replacement'));
  await rename(join(root, 'saved-source'), path);
  expect(await add(a.id)).toEqual(ea);
  expect(await add(b.id)).toEqual(eb);
});
