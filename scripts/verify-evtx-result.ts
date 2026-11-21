/** Reuse the one authorized run; this script never launches collection. */
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { createApplication } from '@application';
import { waitFileTask } from './verify-file-operations';
import { auditDelivery } from './audit-delivery';
const meta = JSON.parse(await readFile('artifacts/collection-0.9.2-live-desktop.json', 'utf8'));
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const root = resolve('.work', meta.privateRunId),
  db = new DatabaseSync(join(root, 'workspace/workspace.sqlite'), { readOnly: true });
const sha = (s: Uint8Array | string) => createHash('sha256').update(s).digest('hex');
const bundle = JSON.parse(
  String(db.prepare('SELECT record FROM acquisition_bundles').get()!.record),
);
const report = db.prepare('SELECT record,raw FROM acquisitions').get()!;
const record = JSON.parse(String(report.record)),
  raw = JSON.parse(String(report.raw));
const channels = JSON.parse(
  (await readFile(join(root, 'evtx-channels-private.json'), 'utf8')).replace(/^\uFEFF/, ''),
);
assert.equal(db.prepare('SELECT count(*) AS n FROM collection_jobs').get()!.n, 1);
assert.equal(sha(String(report.raw)), record.sha256);
let evtxVerified = 0;
for (const r of db.prepare('SELECT record FROM acquisition_attachments').all()) {
  const a = JSON.parse(String(r.record));
  if (a.status === 'verified') {
    const source = await readFile(join(bundle.sourcePath, ...a.relativePath.split('/'))),
      copied = await readFile(a.destination);
    assert.equal(sha(source), sha(copied));
    assert.equal(sha(source), a.actualSha256);
    assert.equal(String(source.length), a.actualSize);
    if (a.relativePath.startsWith('evtx/')) {
      evtxVerified++;
      const c = channels.find(
        (c: any) =>
          c.channel.replaceAll('/', '_').replaceAll(' ', '_') + '.evtx' ===
          a.relativePath.split('/').at(-1),
      );
      assert(c?.readable);
      assert.equal(c.sha256, sha(copied));
      assert.equal(c.eventChannel, c.channel);
    }
  }
}
assert.equal(channels.length, 10);
for (const channel of channels.filter((c: any) => !c.exported))
  assert(
    bundle.exportWarnings.some((w: string) => w.startsWith(channel.channel + ':')),
    'missing channel must have explicit export warning',
  );
assert.equal(evtxVerified, channels.filter((c: any) => c.readable).length);
const auditRoot = await mkdtemp(join(root, 'audit-copy-'));
const copy = join(auditRoot, 'workspace.sqlite');
db.prepare('VACUUM INTO ?').run(copy);
db.close();
const app = await createApplication({ dataRoot: auditRoot, repoRoot: resolve('.') });
try {
  const call = async (r: any): Promise<any> => {
    const x = await app.invoke(r);
    assert(x.ok);
    return x.data;
  };
  const caseId = record.caseId,
    snap = await call({ operation: 'delivery.prepare', caseId });
  const task = await waitFileTask(
    app,
    (
      await call({
        operation: 'delivery.export',
        caseId,
        snapshotId: snap.snapshotId,
        destination: root,
      })
    ).id,
  );
  assert.equal(task.state, 'succeeded');
  const directory = JSON.parse(task.result!).directory;
  const audit = await auditDelivery(copy, directory);
  const summary = JSON.parse(await readFile(join(directory, 'summary.json'), 'utf8'));
  assert.deepEqual(summary.sections.reports[0].data.errors, raw.errors);
  assert.deepEqual(summary.sections.reports[0].data.logGapsSummary, raw.log_gaps);
  assert.deepEqual(summary.sections.bundles[0].data.exportWarnings, bundle.exportWarnings);
  await writeFile(
    join(root, `evtx-private-audit-${version}.json`),
    JSON.stringify(
      { channels, bundle, rawErrors: raw.errors, rawGaps: raw.log_gaps, directory, audit },
      null,
      2,
    ),
  );
  await writeFile(
    `artifacts/evtx-${version}-audit.json`,
    JSON.stringify(
      {
        passed: true,
        runs: 1,
        scope: 'one-day report; whole-channel EVTX',
        state: bundle.state,
        attemptedChannels: 10,
        readableChannels: evtxVerified,
        missingChannels: 10 - evtxVerified,
        exportWarnings: bundle.exportWarnings.length,
        errors: raw.errors.length,
        logGaps: raw.log_gaps.length,
        recordsAudited: audit.records,
        allChannelsAccepted: false,
        allCopiesRehashed: true,
        summaryRetainsAllIssues: true,
      },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({ passed: true, readableChannels: evtxVerified, state: bundle.state }),
  );
} finally {
  await app.close();
}
