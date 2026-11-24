import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { createApplication } from '@application';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import type {
  RecoveryPage,
  BadRegions,
  CaseRecord,
  EvidenceRecord,
  NativeExportReceipt,
  NativeSearchHistoryRow,
  RecoveryHistoryRow,
  SearchRun,
  TaskRecord,
} from '@contracts';
import { sha256 } from './lc08-lc12-fixtures';
import { makeExportFixture, searchMarker } from './lc11-lc13-lc14-fixtures';

const cli = process.env.MAILUO_LC_CLI;
assert(cli, 'Set MAILUO_LC_CLI');
const f = await makeExportFixture('native');
console.log('Artifacts:', f.root);
const sourceHash = await sha256(f.image);
const scanHash = await sha256(f.scanImage);
const app = await createApplication({
  dataRoot: f.workspace,
  repoRoot: resolve('.'),
  cliPath: cli,
});
const native = new LovelyCarveSession(cli, { cwd: f.direct, requireV3: true });
let evidenceId: string;
const call = async <T>(operation: string, args = {}, scoped = true) => {
  const r = await app.invoke({ operation, ...(scoped ? { evidenceId } : {}), ...args });
  assert(r.ok, r.ok ? '' : `${operation}: ${r.error.code}: ${r.error.message}`);
  return r.data as T;
};
async function denied(operation: string, args = {}, code?: string) {
  const r = await app.invoke({ operation, evidenceId, ...args });
  assert(!r.ok, operation);
  if (code) assert.equal(r.error.code, code, r.error.message);
}
const getTask = (taskId: string) => call<TaskRecord>('tasks.get', { taskId }, false);
async function finish(task: TaskRecord, expected = 'succeeded') {
  for (let i = 0; i < 600; i++) {
    const row = await getTask(task.id);
    if (!['running', 'cancelling'].includes(row.state)) {
      assert.equal(row.state, expected, row.error);
      return row;
    }
    await sleep(100);
  }
  throw new Error('Task did not finish: ' + task.id);
}
const scans = () => call<RecoveryHistoryRow[]>('recovery.history');

try {
  const c = await call<CaseRecord>('cases.create', { name: 'E1 synthetic differential' }, false);
  evidenceId = (
    await call<EvidenceRecord>('evidence.addNative', { caseId: c.id, path: f.image }, false)
  ).id;
  await denied('searches.nativeHistory', {}, 'CASE_NOT_OPEN');
  await call('cases.nativeOpen', { caseId: c.id });
  const nativeDir = join(f.direct, 'case');
  await mkdir(nativeDir);
  await native.request('cases create', { dir: nativeDir, name: 'E1 CLI oracle' });
  let { id: imageId } = (await native.request('images open', { path: f.image })) as { id: string };
  const direct = <T>(command: string, args = {}, force?: true) =>
    native
      .request(
        command,
        {
          ...(['carve scans get', 'carve scans pause', 'carve scans resume'].includes(command)
            ? {}
            : { imageId }),
          ...args,
        },
        120_000,
        { force },
      )
      .catch((err: Error) => {
        throw new Error(command + ': ' + err.message, { cause: err });
      }) as Promise<T>;

  const appSearch = await finish(
    await call<TaskRecord>('searches.start', {
      mode: 'content',
      query: searchMarker,
      encoding: 'UTF-8',
    }),
  );
  const listed = await call<NativeSearchHistoryRow[]>('searches.nativeHistory', { limit: 500 });
  assert.equal(listed.length, 1);
  const searchId = listed[0].searchId;
  assert.equal(listed[0].recordCount, '2');
  const oracleId = randomUUID();
  const oracleSearch = await direct<{ recordCount: number }>('searches create', {
    searchId: oracleId,
    options: { keys: [searchMarker], codepages: ['UTF-8'], match_case: true, search_deleted: true },
  });
  assert.equal(String(oracleSearch.recordCount), listed[0].recordCount);
  const oracleRows = await direct<{ searchId: string; recordCount: number }[]>('searches list');
  assert.deepEqual(
    oracleRows.map((r) => [r.searchId, String(r.recordCount)]),
    [[oracleId, listed[0].recordCount]],
  );
  const csv = join(f.output, 'results.csv');
  const oracleCsv = join(f.direct, 'oracle.csv');
  const filter = { keyword: searchMarker, distinct: 'none' };
  await direct('searches export', { searchId: oracleId, destination: oracleCsv, ...filter });
  const csvTask = await finish(
    await call<TaskRecord>('searches.export', { searchId, destination: csv, ...filter }),
  );
  const csvReceipt = JSON.parse(csvTask.result!) as NativeExportReceipt;
  const csvBytes = await readFile(csv);
  assert.deepEqual(csvBytes, await readFile(oracleCsv));
  assert.match(csvBytes.toString('utf8'), /messages\.txt/);
  assert.equal(csvReceipt.bytes, String(csvBytes.length));
  assert.equal('recordCount' in csvReceipt && csvReceipt.recordCount, '2');
  assert.equal(csvReceipt.sha256, await sha256(csv));

  for (const [destination, code] of [
    [csv, 'OUTPUT_EXISTS'],
    [f.image, 'EVIDENCE_WRITE'],
    [join(f.workspace, 'results.csv'), 'WORKSPACE_WRITE'],
  ])
    await denied('searches.export', { searchId, destination }, code);
  await assert.rejects(direct('searches delete', { searchId: oracleId }));
  await direct('searches delete', { searchId: oracleId }, true);
  assert.deepEqual(await direct('searches list'), []);
  await denied('searches.delete', { searchId, confirmed: false });
  await call('cases.nativeLock', { caseId: c.id, locked: true });
  await denied('searches.delete', { searchId, confirmed: true }, 'CASE_LOCKED');
  await call('cases.nativeLock', { caseId: c.id, locked: false });
  assert.equal(await call('searches.delete', { searchId, confirmed: true }), true);
  assert.deepEqual(await call('searches.nativeHistory'), []);
  const workspaceHistory = await call<SearchRun[]>('searches.history');
  assert.equal(workspaceHistory[0].id, appSearch.searchId ?? searchId);

  const exportEvidence = evidenceId;
  const exportImage = imageId;
  evidenceId = (
    await call<EvidenceRecord>('evidence.addNative', { caseId: c.id, path: f.scanImage }, false)
  ).id;
  ({ id: imageId } = (await native.request('images open', { path: f.scanImage })) as {
    id: string;
  });
  const scanOptions = {
    options: { scope: 'whole', signatures: true, format_ids: ['png'], max_results: 2000 },
  };
  const { scanId: oracleScan } = await direct<{ scanId: string }>(
    'carve scans create',
    scanOptions,
  );
  async function pauseDirect() {
    for (let i = 0; i < 200; i++) {
      const rows = await direct<{ scanId: string; status: string }[]>('carve scans list');
      const row = rows.find((s) => s.scanId === oracleScan);
      if (row?.status === 'running')
        return direct<{ status: string }>('carve scans pause', { scanId: oracleScan });
      await sleep(10);
    }
    throw new Error('Direct scan did not expose running state');
  }
  assert.equal((await pauseDirect()).status, 'paused');
  assert.equal(
    (await direct<{ status: string }>('carve scans resume', { scanId: oracleScan })).status,
    'running',
  );
  const scanTask = await call<TaskRecord>('recovery.scan', { mode: 'signature', formats: ['png'] });
  let active: RecoveryHistoryRow | undefined;
  for (let i = 0; i < 200; i++) {
    active = (await scans()).find((row) => row.status === 'running');
    if (active) break;
    await sleep(10);
  }
  assert(active, 'App scan did not expose running state');
  const scanId = active.scanId;
  await denied('recovery.pause', { scanId: randomUUID() }, 'RECOVERY_SESSION');
  assert.equal((await call<RecoveryHistoryRow>('recovery.pause', { scanId })).status, 'paused');
  assert.equal((await scans()).find((s) => s.scanId === scanId)?.status, 'paused');
  await denied('recovery.delete', { scanId, confirmed: true });
  assert.equal((await call<RecoveryHistoryRow>('recovery.resume', { scanId })).status, 'running');
  await finish(scanTask);
  assert.equal((await scans()).find((s) => s.scanId === scanId)?.status, 'completed');
  const page = await call<RecoveryPage>('recovery.page', { scanId });
  assert.equal(page.total, 51);
  assert.equal(page.items.length, 50);
  assert(page.nextCursor);
  const next = await call<RecoveryPage>('recovery.page', { scanId, cursor: page.nextCursor });
  assert.equal(next.items.length, 1);
  assert.equal(next.nextCursor, null);
  assert.equal(page.items[0].sourceRef?.ranges?.[0].offset, '5120');
  await denied('recovery.delete', { scanId: randomUUID(), confirmed: true });
  assert.equal(
    (await scans())[0]?.scanId,
    scanId,
    'native rejection must not release the active session',
  );
  await call('recovery.delete', { scanId, confirmed: true });
  assert.deepEqual(await scans(), []);
  const end = await direct<{ status: string }>('carve scans get', { scanId: oracleScan });
  assert.equal(end.status, 'completed');
  await assert.rejects(direct('carve scans delete', { scanId: oracleScan }));
  await direct('carve scans delete', { scanId: oracleScan }, true);
  assert.deepEqual(await direct('carve scans list'), []);

  evidenceId = exportEvidence;
  imageId = exportImage;
  const faults = await call<BadRegions>('evidence.badRegions');
  assert.deepEqual(faults, { badRegions: [], syntheticBytes: '0', readFaultsDetected: false });
  assert.deepEqual(await direct('images bad-regions list'), { ...faults, syntheticBytes: 0 });
  const raw = join(f.output, 'sample.raw');
  const oracleRaw = join(f.direct, 'oracle.raw');
  await direct('images export', {
    destination: oracleRaw,
    mode: 'source',
    readFaultPolicy: 'strict',
  });
  const imageTask = await finish(
    await call<TaskRecord>('evidence.exportRaw', {
      destination: raw,
      mode: 'source',
      readFaultPolicy: 'strict',
    }),
  );
  const imageReceipt = JSON.parse(imageTask.result!) as NativeExportReceipt;
  assert.equal(imageReceipt.bytes, String(128 * 1024 * 1024));
  assert.equal(await sha256(raw), sourceHash);
  assert.equal(await sha256(oracleRaw), sourceHash);
  assert.equal(imageReceipt.sha256, sourceHash);

  for (const [destination, code] of [
    [raw, 'OUTPUT_EXISTS'],
    [f.image, 'EVIDENCE_WRITE'],
    [join(f.workspace, 'image.raw'), 'WORKSPACE_WRITE'],
  ])
    await denied('evidence.exportRaw', { destination }, code);

  const cancelled = join(f.output, 'cancelled.raw');
  const cancelTask = await call<TaskRecord>('evidence.exportRaw', { destination: cancelled });
  // Wait until native staging exists, then request cancellation while writing or hashing.
  for (
    let i = 0;
    i < 100 && !(await readdir(f.output)).some((n) => n.startsWith('.mailuo-stream-'));
    i++
  )
    await sleep(2);
  await call('tasks.cancel', { taskId: cancelTask.id }, false);
  await finish(cancelTask, 'cancelled');
  await assert.rejects(access(cancelled));
  assert.deepEqual((await readdir(f.output)).sort(), ['results.csv', 'sample.raw']);

  const db = new DatabaseSync(join(f.workspace, 'workspace.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 10);
    for (const [id, kind, state] of [
      [csvTask.id, 'search-export', 'succeeded'],
      [imageTask.id, 'image-export', 'succeeded'],
      [cancelTask.id, 'image-export', 'cancelled'],
    ]) {
      const row = db
        .prepare("SELECT json_extract(record, '$.kind') AS kind, state FROM task_runs WHERE id = ?")
        .get(id);
      assert.equal(row?.kind, kind);
      assert.equal(row?.state, state);
    }
  } finally {
    db.close();
  }
  assert.equal(await sha256(f.image), sourceHash);
  assert.equal(await sha256(f.scanImage), scanHash);
  await writeFile(
    join(f.root, 'result.json'),
    JSON.stringify(
      {
        csvReceipt,
        imageReceipt,
        faults,
        sourceHash,
        scan: 'running → paused → running → completed → deleted',
        recoveryPageCounts: [page.items.length, next.items.length],
        schema: 10,
      },
      null,
      2,
    ),
  );
  console.log('9 native entries exercised; CSV and RAW differential verified; SQLite v10');
} finally {
  await app.close();
  await native.close();
}
