/** P1-09 current-host checks through the application and fixed resident CLI. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises';
import { arch, release } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '@application';
import type { AppRequest, CaseRecord, DeliveryInfo, EvidenceRecord, TaskRecord } from '@contracts';
import { makeBundle } from '../tests/bundle-fixture';
import { syntheticReport } from '../tests/report-fixture';
import { auditDelivery } from './audit-delivery';
import { findFile, waitFileTask } from './verify-file-operations';

assert.equal(process.platform, 'win32');
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const digest = async (path: string) => sha(await readFile(path));
const cli = 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe';
const baseline = 'artifacts/csv-0.10.0-baseline-hashes.json';
const pins: { Path: string; Hash: string }[] = JSON.parse(await readFile(baseline, 'utf8'));
const pin = pins.find((row) => resolve(row.Path).toLowerCase() === resolve(cli).toLowerCase());
assert.equal(await digest(cli), pin?.Hash.toLowerCase());
const paths = [
  cli,
  baseline,
  'package.json',
  'pnpm-lock.yaml',
  'scripts/verify-output-gate.ts',
  'scripts/verify-file-operations.ts',
  'scripts/audit-delivery.ts',
  'tests/bundle-fixture.ts',
  'tests/report-fixture.ts',
  'packages/application/src/index.ts',
  'packages/adapters/src/output-path.ts',
  'packages/adapters/src/native-evidence.ts',
  'packages/adapters/src/lovelycarve.ts',
  'packages/adapters/src/batch-output.ts',
  'packages/adapters/src/directory-output.ts',
  'packages/adapters/src/delivery-output.ts',
  'packages/modules/evidence/src/file-operations.ts',
  'packages/modules/evidence/src/batch-files.ts',
  'packages/modules/evidence/src/directory-export.ts',
  'packages/modules/delivery/src/service.ts',
  'packages/adapters/src/sqlite.ts',
];
const inputs = await Promise.all(paths.map(async (path) => ({ path, sha256: await digest(path) })));
const root = await mkdtemp(resolve('.work', 'output-gate-'));
const source = join(root, 'evidence');
const reports = join(root, 'reports');
const bundle = join(root, 'bundle');
const alias = join(root, 'evidence-alias');
const output = join(root, 'output');
const workspace = join(root, 'workspace');
const sqlite = join(workspace, 'workspace.sqlite');
await Promise.all([mkdir(source), mkdir(reports), mkdir(output)]);
await symlink(source, alias, 'junction');
const known = join(source, 'known.txt');
const report = join(reports, 'report.json');
await writeFile(known, 'OWNED OUTPUT BOUNDARY FIXTURE\n');
await writeFile(report, JSON.stringify(syntheticReport()));
const bundleFiles = await makeBundle(bundle);
const files = [known, report, ...Array.from(bundleFiles.keys(), (name) => join(bundle, name))];
const protectedHashes = await Promise.all(files.map(digest));
const inventory = async () =>
  Promise.all(
    [source, reports, bundle].map(async (dir) => (await readdir(dir, { recursive: true })).sort()),
  );
const protectedEntries = await inventory();
const app = await createApplication({
  dataRoot: workspace,
  repoRoot: resolve('.'),
  cliPath: resolve(cli),
});
const call = async <T>(request: AppRequest): Promise<T> => {
  const response = await app.invoke(request);
  assert(response.ok, response.ok ? '' : response.error.message);
  return response.data as T;
};
const run = async (request: AppRequest) => waitFileTask(app, (await call<TaskRecord>(request)).id);
async function rejectSource(request: AppRequest) {
  const result = await run(request);
  assert.equal(result.state, 'failed');
  assert.match(result.error!, /证据源/);
  assert.equal(result.result, undefined);
  return result;
}

try {
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'Owned output fixture',
  });
  const { id: evidenceId } = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId,
    path: source,
  });
  const { path } = await findFile(app, evidenceId, 'known.txt');
  const single = { operation: 'files.export', evidenceId, path } as const;
  const nativeRefusals = [
    await rejectSource({ ...single, destination: join(alias, 'new.txt') }),
    await rejectSource({
      operation: 'files.batchExport',
      evidenceId,
      paths: [path],
      destinationRoot: source,
    }),
    await rejectSource({
      operation: 'files.exportDirectory',
      evidenceId,
      path: '',
      destinationRoot: source,
    }),
  ];
  await call({ operation: 'acquisition.import', caseId, path: report });
  assert.equal(
    (await run({ operation: 'acquisition.importBundle', caseId, path: bundle })).state,
    'succeeded',
  );
  const { snapshotId } = await call<DeliveryInfo>({ operation: 'delivery.prepare', caseId });
  const delivery = { operation: 'delivery.export', caseId, snapshotId } as const;
  for (const destination of [alias, reports, bundle])
    await rejectSource({ ...delivery, destination });

  const destination = join(output, 'known.txt');
  const goodFile = await run({ ...single, destination });
  assert.equal(goodFile.state, 'succeeded', goodFile.error);
  assert.equal(goodFile.fileOperation?.result?.outputVerified, true);
  const originalFile = await stat(destination);
  const conflict = await run({ ...single, destination });
  assert.equal(conflict.state, 'failed');
  assert.equal(conflict.fileOperation?.result, undefined);
  assert.equal(await digest(destination), protectedHashes[0]);
  assert.equal((await stat(destination)).mtimeMs, originalFile.mtimeMs);

  const latest = await call<DeliveryInfo>({ operation: 'delivery.prepare', caseId });
  const summaryRequest = { ...delivery, snapshotId: latest.snapshotId, destination: output };
  const goodSummary = await run(summaryRequest);
  assert.equal(goodSummary.state, 'succeeded', goodSummary.error);
  const { directory } = JSON.parse(goodSummary.result!);
  const before = await digest(join(directory, 'manifest.json'));
  const repeat = await run(summaryRequest);
  assert.equal(repeat.state, 'failed');
  assert.equal(repeat.result, undefined);
  assert.equal(await digest(join(directory, 'manifest.json')), before);
  await auditDelivery(sqlite, directory);

  const db = new DatabaseSync(sqlite, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, 10);
    const row = db.prepare('SELECT caseId, evidenceId, record FROM file_operations WHERE id=?');
    for (const task of [nativeRefusals[0], goodFile, conflict]) {
      const saved = row.get(task.id);
      assert.equal(saved?.caseId, caseId);
      assert.equal(saved?.evidenceId, evidenceId);
      assert.equal(JSON.parse(String(saved?.record)).state, task.state);
    }
  } finally {
    db.close();
  }

  assert.deepEqual(await inventory(), protectedEntries);
  assert.deepEqual(await Promise.all(files.map(digest)), protectedHashes);
  for (const input of inputs) assert.equal(await digest(input.path), input.sha256);
  const target = {
    kind: 'baseline',
    id: 'mailuo-output-fixed-cli',
    sha256: sha(JSON.stringify(inputs)),
  };
  const environment = {
    platform: process.platform,
    build: release(),
    architecture: arch(),
    node: process.version,
    mode: 'owned-windows-output-and-readonly-sqlite',
  };
  const sampleSha256 = sha(JSON.stringify(protectedHashes));
  const scenarios = [
    'NATIVE-PROTECTED-ROOTS',
    'DELIVERY-REFERENCED-ROOTS',
    'EXISTING-OUTPUT-COLLISIONS',
  ].map((suffix) => ({ id: `P1-09-${suffix}`, sampleSha256, target, environment, passed: true }));
  const receipt = {
    format: 'scenario-receipt-v1',
    kind: 'windows-output-boundary',
    passed: true,
    inputs,
    scenarios,
    observations: {
      refusedNativeWrites: nativeRefusals.length,
      refusedSummaryRoots: 3,
      refusedOverwriteTypes: ['single-file', 'delivery-directory'],
      originalDirectoriesAndContentsUnchanged: true,
      successfulSummaryAudit: true,
      sqliteTaskStatesChecked: 3,
      schemaVersion: 10,
    },
  };
  await writeFile(join(root, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n', {
    flag: 'wx',
  });
  console.log(JSON.stringify({ passed: true, receipt: join(root, 'receipt.json') }));
} finally {
  await app.close();
}
