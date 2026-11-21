/** Existing 0.9.0 private case only. SQLite read-only source -> standalone copy -> summary; no new collection. */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createApplication } from '@application';
import { waitFileTask } from './verify-file-operations';
import { auditDelivery } from './audit-delivery';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const live = JSON.parse(await readFile('artifacts/collection-0.9.0-live-desktop.json', 'utf8'));
const original = resolve('.work', live.privateRunId, 'workspace', 'workspace.sqlite');
const root = await mkdtemp(resolve('.work', `delivery-${version}-private-`));
await mkdir(join(root, 'workspace'));
await mkdir(join(root, 'output'));
const db = new DatabaseSync(original, { readOnly: true });
const ledger = (database: DatabaseSync) =>
  createHash('sha256')
    .update(
      JSON.stringify(
        [
          'cases',
          'evidence',
          'file_operations',
          'evidence_operations',
          'search_runs',
          'acquisitions',
          'collection_jobs',
          'acquisition_runs',
          'acquisition_bundles',
          'acquisition_attachments',
        ].map((t) => [t, database.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()]),
      ),
    )
    .digest('hex');
const before = ledger(db);
const caseId = String(db.prepare('SELECT caseId FROM collection_jobs LIMIT 1').get()!.caseId);
db.prepare('VACUUM INTO ?').run(join(root, 'workspace', 'workspace.sqlite'));
const app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
const call = async (operation: string, args: any = {}): Promise<any> => {
  const r = await app.invoke({ operation, ...args });
  assert(r.ok, r.ok ? '' : r.error.code);
  return r.data;
};
try {
  const info = await call('delivery.prepare', { caseId });
  const task = await waitFileTask(
    app,
    (
      await call('delivery.export', {
        caseId,
        snapshotId: info.snapshotId,
        destination: join(root, 'output'),
      })
    ).id,
  );
  assert.equal(task.state, 'succeeded');
  const directory = JSON.parse(task.result!).directory,
    summary = JSON.parse(await readFile(join(directory, 'summary.json'), 'utf8'));
  const audit = await auditDelivery(original, directory);
  assert.equal(summary.sections.reports.length, 2);
  const jobs = summary.sections.collections.filter(
    (r: any) => r.reference.table === 'collection_jobs',
  );
  assert.equal(jobs.length, 2);
  for (const r of summary.sections.reports) {
    assert.equal(r.data.errors.length, 5);
    assert.equal(r.data.logGapsSummary.length, 2);
  }
  for (const job of jobs) {
    assert(summary.sections.reports.some((r: any) => r.data.id === job.data.reportId));
    if (job.data.bundleId)
      assert(summary.sections.bundles.some((b: any) => b.data.id === job.data.bundleId));
  }
  assert(summary.sections.attachments.length > 0);
  assert.equal(ledger(db), before);
  // Private paths/identities are stored only under the private working directory.
  await writeFile(
    join(root, 'private-audit.json'),
    JSON.stringify({ original, directory, audit, originalRowsUnchanged: true }, null, 2),
  );
  await writeFile(
    `artifacts/delivery-${version}-private.json`,
    JSON.stringify(
      {
        passed: true,
        privateRunId: root.split(/[\\/]/).at(-1),
        runs: 2,
        reports: 2,
        perReport: { errors: 5, logGaps: 2 },
        attachments: summary.sections.attachments.length,
        referencesAudited: audit.records,
        newCollectionExecuted: false,
        originalRowsUnchanged: true,
        checks: [
          'read-only original SQLite; VACUUM INTO private work copy',
          'both original errors/log gaps and report/bundle/job associations audited independently',
          'actual summary and audit remain private',
        ],
      },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({ passed: true, newCollectionExecuted: false, originalRowsUnchanged: true }),
  );
} finally {
  await app.close();
  db.close();
}
