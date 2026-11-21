/** Synthetic candidate-shaped report through real application/SQLite; no native collection. */
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createApplication } from '@application';
import { syntheticReport } from '../tests/report-fixture';
const root = await mkdtemp(resolve('.work/candidate-report-'));
const app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
async function call(operation: string, args: any = {}) {
  const r = await app.invoke({ operation, ...args });
  assert(r.ok, JSON.stringify(r));
  return r.data as any;
}
try {
  const c = await call('cases.create', { name: 'SYNTHETIC CANDIDATE REPORT' });
  const report = {
    ...syntheticReport(),
    event_query_diagnostics: [
      {
        channel: 'Synthetic',
        xpath: '*',
        limit: 5,
        returned_count: 2,
        normal_end: false,
        limit_reached: false,
        issues: ['next: synthetic read failure (0x5)'],
      },
    ],
    errors: ['日志: Synthetic: next: synthetic read failure (0x5)'],
    log_gaps: ['SYNTHETIC: completeness unknown'],
  };
  const path = join(root, 'candidate-shaped.json'),
    raw = JSON.stringify(report);
  await writeFile(path, raw);
  const rec = await call('acquisition.import', { caseId: c.id, path });
  const args = { caseId: c.id, reportId: rec.id };
  assert.equal((await call('acquisition.raw', args)).raw, raw);
  const page = await call('acquisition.page', { ...args, section: 'errors' });
  assert.equal(page.total, 1);
  const snapshot = await call('delivery.prepare', { caseId: c.id });
  const reports = await call('delivery.page', {
    caseId: c.id,
    snapshotId: snapshot.snapshotId,
    section: 'reports',
  });
  const content = JSON.stringify(reports.items);
  assert(content.includes('partial'));
  assert(content.includes('synthetic read failure'));
  assert(!content.includes('event_query_diagnostics')); // raw remains referenced, not embedded
  assert.equal(await readFile(path, 'utf8'), raw);
  await writeFile(
    'artifacts/wi-candidate-report.json',
    JSON.stringify(
      {
        passed: true,
        syntheticOnly: true,
        rawDiagnosticPreserved: true,
        errorPageVisible: true,
        deliveryPartialWithError: true,
        nativeCandidateInvoked: false,
        newCollectionExecuted: false,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} finally {
  await app.close();
}
