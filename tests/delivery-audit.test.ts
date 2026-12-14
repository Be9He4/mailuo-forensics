import { it, expect } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { DeliveryService } from '@modules/delivery/src/service';
import { DeliveryOutputAdapter, deliveryHtml } from '@adapters/delivery-output';
import { TaskService } from '@modules/tasks/src/service';
import { auditDelivery } from '../scripts/audit-delivery';
import type { DeliverySnapshot } from '@contracts';
const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-delivery-oracle-')),
    workspace = join(root, 'workspace'),
    source = join(root, 'source');
  await mkdir(source);
  const repo = new SqliteWorkspaceRepository(workspace),
    caseId = randomUUID(),
    evidenceId = randomUUID();
  const time = '2026-10-30T01:00:00.123456789+08:00';
  repo.insertCase({ id: caseId, name: 'SYNTHETIC ORACLE', createdAt: time });
  repo.insertEvidence({
    id: evidenceId,
    caseId,
    name: 'SYNTHETIC SOURCE',
    sourcePath: source,
    createdAt: time,
    kind: 'native',
  });
  repo.insertEvidenceOperation({
    id: randomUUID(),
    caseId,
    evidenceId,
    mode: 'evidence-hash',
    scope: 'source-file',
    startedAt: time,
    finishedAt: time,
    sourcePath: source,
    baseline: {},
    result: {
      state: 'failed',
      algorithm: 'SHA-256',
      bytes: '18446744073709551615',
      error: 'SYNTHETIC SHORT READ',
    },
  });
  repo.insertFileOperation({
    id: randomUUID(),
    caseId,
    evidenceId,
    mode: 'hash',
    state: 'failed',
    startedAt: time,
    finishedAt: time,
    sourcePath: source,
    nodeId: 'synthetic-node',
    displayPath: '/synthetic.txt',
    error: 'SYNTHETIC FILE FAILURE',
    batch: { id: randomUUID(), index: 0, total: 1 },
    baseline: {},
  });
  const tasks = new TaskService(randomUUID, () => time);
  let snapshot: DeliverySnapshot | undefined;
  const service = new DeliveryService(
    repo,
    {
      async export(s) {
        snapshot = structuredClone(s);
        return 'captured';
      },
    },
    tasks,
    randomUUID,
    () => time,
    sha,
    { version: '0.9.4' },
  );
  const info = service.prepare(caseId);
  service.export(caseId, info.snapshotId, root);
  await tasks.close();
  const output = new DeliveryOutputAdapter(() => repo.listEvidence()),
    result = JSON.parse(
      await output.export(snapshot!, root, new AbortController().signal, () => {}),
    );
  repo.close();
  return { root, workspace, directory: result.directory as string };
}
async function rewriteSummary(directory: string, mutate: (s: any) => void) {
  const p = join(directory, 'summary.json'),
    summary = JSON.parse(await readFile(p, 'utf8'));
  mutate(summary);
  const bytes = JSON.stringify(summary, null, 2);
  await writeFile(p, bytes);
  // Recompute the output hash so a negative test cannot pass merely because of stale manifest bytes.
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  const file = manifest.files.find((f: any) => f.name === 'summary.json');
  file.sha256 = sha(bytes);
  file.bytes = String(Buffer.byteLength(bytes));
  const html = deliveryHtml(summary);
  await writeFile(join(directory, 'summary.html'), html);
  const htmlFile = manifest.files.find((f: any) => f.name === 'summary.html');
  htmlFile.sha256 = sha(html);
  htmlFile.bytes = String(Buffer.byteLength(html));
  await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest));
}
it('independently matches values, source state and exact integer strings', async () => {
  const f = await fixture();
  expect((await auditDelivery(join(f.workspace, 'workspace.sqlite'), f.directory)).passed).toBe(
    true,
  );
});
it('checks legacy 1.0.0 snapshots using their original SQL column order', async () => {
  const { workspace, directory } = await fixture();
  const path = join(workspace, 'workspace.sqlite');
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path, { readOnly: true });
  const hashes = new Map<string, string>();
  try {
    hashes.set(
      'cases',
      sha(JSON.stringify(db.prepare('SELECT id,name,createdAt FROM cases').get())),
    );
    hashes.set(
      'evidence',
      sha(
        JSON.stringify(
          db
            .prepare(
              'SELECT id,caseId,name,sourcePath,kind,createdAt,sourceFingerprint FROM evidence',
            )
            .get(),
        ),
      ),
    );
  } finally {
    db.close();
  }
  function legacy(ref: any) {
    if (!hashes.has(ref.table)) return;
    ref.encoding = 'sql-row-json-v1';
    ref.recordSha256 = hashes.get(ref.table);
  }
  await rewriteSummary(directory, (s) => {
    s.formatVersion = '1.0.0';
    for (const entry of Object.values(s.sections).flat() as any[]) {
      legacy(entry.reference);
      for (const field of ['archiveStatus', 'archivedAt', 'registrationStatus', 'detachedAt'])
        delete entry.data[field];
    }
  });
  const file = join(directory, 'manifest.json');
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  manifest.formatVersion = '1.0.0';
  manifest.references.forEach(legacy);
  await writeFile(file, JSON.stringify(manifest));
  expect((await auditDelivery(path, directory)).passed).toBe(true);
});

it('rejects omitted confirmed tool limitations even when both summaries and file hashes agree', async () => {
  const f = await fixture();
  await rewriteSummary(f.directory, (s) => {
    s.capabilityGaps = s.capabilityGaps.filter((g: string) => !g.includes('EvtNext'));
  });
  await expect(auditDelivery(join(f.workspace, 'workspace.sqlite'), f.directory)).rejects.toThrow(
    /missing confirmed collector limitation/,
  );
});
it.each(['source', 'state', 'bytes', 'scope', 'omitted'] as const)(
  'rejects a %s mutation even with a rehashed output manifest',
  async (mode) => {
    const f = await fixture();
    await rewriteSummary(f.directory, (s) => {
      const e = s.sections.physicalHashes[0];
      if (mode === 'source') e.data.sourcePath = 'C:\\SYNTHETIC-OTHER-SOURCE';
      if (mode === 'state') {
        e.state = 'succeeded';
        s.states.failed--;
        s.states.succeeded = 1;
      }
      if (mode === 'bytes') e.data.result.bytes = '18446744073709551614';
      if (mode === 'scope') e.data.hashScope = '原始逻辑磁盘字节（加密分区仍为密文）';
      if (mode === 'omitted') delete e.data.result.error;
    });
    await expect(
      auditDelivery(join(f.workspace, 'workspace.sqlite'), f.directory),
    ).rejects.toThrow();
  },
);
it('rejects a manifest reference hash that differs from the stored record', async () => {
  const f = await fixture(),
    path = join(f.directory, 'manifest.json'),
    m = JSON.parse(await readFile(path, 'utf8'));
  m.references[0].recordSha256 = '0'.repeat(64);
  await writeFile(path, JSON.stringify(m));
  await expect(auditDelivery(join(f.workspace, 'workspace.sqlite'), f.directory)).rejects.toThrow(
    /hash differs/,
  );
});
it('rejects different HTML data even when the HTML file hash is valid', async () => {
  const f = await fixture(),
    path = join(f.directory, 'summary.html'),
    mPath = join(f.directory, 'manifest.json');
  const html = (await readFile(path, 'utf8')).replace('SYNTHETIC SHORT READ', 'SYNTHETIC HTML LIE');
  await writeFile(path, html);
  const m = JSON.parse(await readFile(mPath, 'utf8')),
    file = m.files.find((v: any) => v.name === 'summary.html');
  file.sha256 = sha(html);
  file.bytes = String(Buffer.byteLength(html));
  await writeFile(mPath, JSON.stringify(m));
  await expect(auditDelivery(join(f.workspace, 'workspace.sqlite'), f.directory)).rejects.toThrow(
    /HTML entries/,
  );
});
it('rejects a manifest that omits a summary file', async () => {
  const f = await fixture(),
    path = join(f.directory, 'manifest.json'),
    m = JSON.parse(await readFile(path, 'utf8'));
  m.files = [];
  await writeFile(path, JSON.stringify(m));
  await expect(auditDelivery(join(f.workspace, 'workspace.sqlite'), f.directory)).rejects.toThrow(
    /manifest must list/,
  );
});
it.each(['saved-count', 'expected-count', 'member-state'] as const)(
  'rejects a wrong batch %s after both summaries are rehashed',
  async (mode) => {
    const f = await fixture();
    await rewriteSummary(f.directory, (s) => {
      const b = s.sections.batches[0];
      if (mode === 'saved-count') b.data.savedItems = 0;
      if (mode === 'expected-count') b.data.expectedItems = '18446744073709551615';
      if (mode === 'member-state') b.data.records[0].state = 'succeeded';
    });
    await expect(auditDelivery(join(f.workspace, 'workspace.sqlite'), f.directory)).rejects.toThrow(
      /batch/,
    );
  },
);

it('audits archived and detached statuses and resolves the baseline saved at operation time', async () => {
  const f = await fixture();
  const path = join(f.workspace, 'workspace.sqlite');
  const repo = new SqliteWorkspaceRepository(f.workspace);
  try {
    const source = repo.listEvidence()[0];
    const time = '2026-12-13T01:00:00Z';
    repo.setEvidenceDetachedAt(source.id, time);
    repo.setCaseArchivedAt(source.caseId, time);
    const tasks = new TaskService(randomUUID, () => time);
    const output = new DeliveryOutputAdapter(() => repo.listEvidence());
    const service = new DeliveryService(repo, output, tasks, randomUUID, () => time, sha, {
      version: '0.10.0',
    });
    const snapshot = service.prepare(source.caseId);
    expect(
      service.page(source.caseId, snapshot.snapshotId, 'evidence', 0, 10).items[0].data,
    ).toMatchObject({ registrationStatus: '已移除登记', detachedAt: time });
    const task = service.export(source.caseId, snapshot.snapshotId, f.root);
    await tasks.completion(task.id);
    const directory = join(f.root, 'mailuo-delivery-' + snapshot.snapshotId);
    expect(await readFile(join(directory, 'summary.html'), 'utf8')).toContain('已归档');
    expect((await auditDelivery(path, directory)).passed).toBe(true);
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(path);
    try {
      db.exec("UPDATE operation_baselines SET record='null'");
    } finally {
      db.close();
    }
    await expect(auditDelivery(path, directory)).rejects.toThrow('changed operation baseline');
    expect(() => repo.listFileOperations(source.caseId, source.id, 0, 1)).toThrow('基线');
  } finally {
    repo.close();
  }
});
