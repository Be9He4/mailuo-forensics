import assert from 'node:assert/strict';
import { readFile, readdir, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '@application';
import { auditDelivery } from './audit-delivery';
import { waitFileTask } from './verify-file-operations';
import { syntheticReport } from '../tests/report-fixture';

const receiptDir = process.argv[2] ?? 'artifacts';
const meta = JSON.parse(await readFile(join(receiptDir, 'wi-offline-private.json'), 'utf8'));
const diagnostics = [];
for (const name of (await readdir(meta.root)).filter((name) => /^native-\d+\.json$/.test(name))) {
  const result = JSON.parse(await readFile(join(meta.root, name), 'utf8'));
  assert.equal(result.kind, 'offline-event-verification');
  diagnostics.push(result.diagnostic);
}
assert(diagnostics.length >= 15);
const errors = diagnostics.flatMap((d) => d.issues.map((issue: string) => `离线 EVTX：${issue}`));
assert(errors.length >= 5);
const fixture = syntheticReport();
const report = {
  ...Object.fromEntries(
    Object.entries(fixture).map(([key, value]) => [key, Array.isArray(value) ? [] : value]),
  ),
  tool: 'WI 离线 EVTX 验证',
  verification_scope: 'offline-evtx',
  started: null,
  finished: null,
  host: { hostname: 'OFFLINE-EVTX', adapters: [] },
  errors,
  log_gaps: ['离线验证包含异常输入与数量上限用例'],
  event_query_diagnostics: diagnostics,
};
const run = await mkdtemp(join(meta.root, 'report-'));
const sources = join(run, 'sources');
await mkdir(sources);
const path = join(sources, 'offline-verification-report.json'),
  raw = JSON.stringify(report);
await writeFile(path, raw, { flag: 'wx' });
const workspace = join(run, 'workspace'),
  output = join(run, 'delivery-output');
await mkdir(output);
const app = await createApplication({ dataRoot: workspace, repoRoot: resolve('.') });
async function call(operation: string, args: any = {}) {
  const r = await app.invoke({ operation, ...args });
  assert(r.ok, r.ok ? '' : r.error.code);
  return r.data as any;
}
try {
  const c = await call('cases.create', { name: '离线 EVTX 验证' });
  const other = await call('cases.create', { name: '离线 EVTX 隔离对照' });
  const entry = await call('acquisition.import', { caseId: c.id, path });
  const ids = { caseId: c.id, reportId: entry.id };
  assert.equal((await call('acquisition.raw', ids)).raw, raw);
  const summary = await call('acquisition.summary', ids);
  assert(summary.offlineEventVerification);
  assert.deepEqual(summary.eventQueryDiagnostics, { state: 'present', count: diagnostics.length });
  assert.equal(
    (await call('acquisition.page', { ...ids, section: 'errors' })).total,
    errors.length,
  );
  assert(
    !(await app.invoke({ operation: 'acquisition.summary', reportId: entry.id, caseId: other.id }))
      .ok,
  );
  const snap = await call('delivery.prepare', { caseId: c.id });
  const rows = await call('delivery.page', {
    caseId: c.id,
    snapshotId: snap.snapshotId,
    section: 'reports',
  });
  assert.equal(rows.items[0].state, 'partial');
  assert.deepEqual(rows.items[0].data.errors, errors);
  const task = await call('delivery.export', {
    caseId: c.id,
    snapshotId: snap.snapshotId,
    destination: output,
  });
  const finished = await waitFileTask(app, task.id);
  assert.equal(finished.state, 'succeeded', finished.error);
  const delivery = JSON.parse(finished.result!).directory;
  const dbPath = join(workspace, 'workspace.sqlite');
  const audit = await auditDelivery(dbPath, delivery);
  assert(audit.passed);
  for (const name of ['summary.json', 'summary.html']) {
    const body = await readFile(join(delivery, name), 'utf8');
    assert(!body.includes('event_query_diagnostics') && !body.includes('<Event xmlns'));
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, 11);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM collection_jobs').get()!.n, 0);
  db.close();
  // Legacy-shaped control is public synthetic data; prior private reports remain untouched.
  const legacyPath = join(sources, 'legacy-control.json');
  await writeFile(legacyPath, JSON.stringify(fixture), { flag: 'wx' });
  const legacy = await call('acquisition.import', { caseId: c.id, path: legacyPath });
  assert.equal(
    (await call('acquisition.summary', { caseId: c.id, reportId: legacy.id })).eventQueryDiagnostics
      .state,
    'unknown',
  );
  await writeFile(
    join(receiptDir, 'wi-offline-report-work.json'),
    JSON.stringify({
      workspace,
      root: run,
      offlineReportId: entry.id,
      legacyReportId: legacy.id,
      errors: errors.length,
    }),
  );
  const result = {
    passed: true,
    diagnostics: diagnostics.length,
    errors: errors.length,
    partialSummary: true,
    rawPreserved: true,
    caseIsolation: true,
    legacyDiagnosticUnknown: true,
    schema: 11,
    newCollectionExecuted: false,
  };
  await writeFile(join(receiptDir, 'wi-offline-report.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  await app.close();
}
