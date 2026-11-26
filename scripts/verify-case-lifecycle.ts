/** Owned cases only. No collection, no native rebuild, no previous case mutation. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '@application';
import { LovelyCarveSession } from '../packages/adapters/src/lovelycarve';
import { pluginSessionEnv } from '@adapters/native-plugins-analysis';
import { findFile, waitFileTask } from './verify-file-operations';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  receiptDir = process.env.MAILUO_CASE_RECEIPT_DIR ?? 'artifacts',
  cliPath = resolve(
    process.env.MAILUO_LC_CLI ??
      join(
        'third-party/LovelyCarve/src-tauri/target/debug',
        process.platform === 'win32' ? 'lovelycarve-cli.exe' : 'lovelycarve-cli',
      ),
  ),
  root = await mkdtemp(resolve('.work', 'case-lifecycle-')),
  dataRoot = join(root, 'workspace'),
  source = join(root, 'source');
await mkdir(source);
await writeFile(join(source, 'known.txt'), 'CASE_LIFECYCLE_ORACLE\n');
await writeFile(join(source, 'large.bin'), Buffer.alloc(128 * 1024 * 1024, 0x5a));
const original = await readFile(join(source, 'known.txt')),
  digest = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
await mkdir(receiptDir, { recursive: true });
const app = await createApplication({ dataRoot, cliPath, repoRoot: resolve('.') });
async function call(operation: string, args: any = {}) {
  const r = await app.invoke({ operation, ...args });
  assert(r.ok, JSON.stringify(r));
  return r.data as any;
}
try {
  const c = await call('cases.create', { name: 'SYNTHETIC CASE LIFECYCLE A' }),
    other = await call('cases.create', { name: 'SYNTHETIC CASE LIFECYCLE B' }),
    e = await call('evidence.addNative', { caseId: c.id, path: source });
  const empty = await call('cases.runtime', { caseId: c.id });
  assert.equal(empty.native[0].state, 'not-created');
  assert.equal(empty.native[0].locked, null);
  assert.equal(
    (await app.invoke({ operation: 'cases.nativeOpen', caseId: other.id, evidenceId: e.id })).ok,
    false,
  );
  const opened = await call('cases.nativeOpen', { caseId: c.id, evidenceId: e.id });
  assert.equal(opened.state, 'loaded', JSON.stringify(opened));
  const again = await call('cases.nativeOpen', { caseId: c.id, evidenceId: e.id });
  assert.equal(again.nativeCaseId, opened.nativeCaseId);
  assert.equal(again.generation, opened.generation);
  // Index jobs are genuinely asynchronous. Wait for the actual busy response to clear.
  let locked: any;
  for (let i = 0; i < 200; i++) {
    const r = await app.invoke({
      operation: 'cases.nativeLock',
      caseId: c.id,
      evidenceId: e.id,
      locked: true,
    });
    if (r.ok) {
      locked = r.data;
      break;
    }
    assert.equal(r.error.code, 'CASE_BUSY', JSON.stringify(r));
    await new Promise((r) => setTimeout(r, 50));
  }
  assert(locked);
  assert.equal(locked.locked, true);
  const ledger = new DatabaseSync(join(opened.directory, 'case.db'), { readOnly: true }),
    profile = ledger.prepare('SELECT * FROM case_profile').get()!;
  assert.equal(profile.case_uid, opened.nativeCaseId);
  assert.equal(profile.locked, 1);
  assert.equal(profile.created_at, opened.createdAt);
  ledger.close();
  const contender = new LovelyCarveSession(cliPath, {
    cwd: root,
    repoRoot: resolve('.'),
    env: pluginSessionEnv(dataRoot),
  });
  try {
    await assert.rejects(contender.request('cases open', { dir: opened.directory }));
  } finally {
    await contender.close();
  }
  const file = await findFile(app, e.id, 'known.txt');
  assert(file);
  const seed = await call('files.hash', { evidenceId: e.id, path: file.path });
  assert.equal((await waitFileTask(app, seed.id)).state, 'succeeded');
  const beforeDb = new DatabaseSync(join(dataRoot, 'workspace.sqlite'), { readOnly: true });
  const history = beforeDb.prepare('SELECT id,record FROM file_operations').all();
  assert(history.length);
  beforeDb.close();
  const preview = await call('files.richPrepare', { evidenceId: e.id, path: file.path });
  const ready = await waitFileTask(app, preview.id);
  assert.equal(ready.state, 'succeeded', ready.error);
  const info = JSON.parse(ready.result!);
  const snapshot = await call('delivery.prepare', { caseId: c.id });
  const otherEvidence = await call('evidence.addNative', { caseId: other.id, path: source });
  const aLarge = await findFile(app, e.id, 'large.bin'),
    bLarge = await findFile(app, otherEvidence.id, 'large.bin');
  assert(aLarge && bLarge);
  const aHash = await call('files.hash', { evidenceId: e.id, path: aLarge.path }),
    bHash = await call('files.hash', { evidenceId: otherEvidence.id, path: bLarge.path });
  const destination = join(root, 'delivery-output');
  await mkdir(destination);
  const exportTask = await call('delivery.export', {
    caseId: c.id,
    snapshotId: snapshot.snapshotId,
    destination,
  });
  const closing = await call('cases.close', { caseId: c.id });
  assert.equal(closing.cancellable, false);
  assert.equal((await app.invoke({ operation: 'tasks.cancel', taskId: closing.id })).ok, false);
  const finished = await waitFileTask(app, closing.id);
  assert.equal(finished.state, 'succeeded', finished.result ?? finished.error);
  const closedTasks = (await call('workspace.get')).tasks as {
    id: string;
    state: string;
    error?: string;
  }[];
  const aDone = closedTasks.find((task) => task.id === aHash.id),
    exportDone = closedTasks.find((task) => task.id === exportTask.id);
  assert(aDone && exportDone);
  assert(['succeeded', 'cancelled'].includes(aDone.state));
  assert(['succeeded', 'cancelled'].includes(exportDone.state), exportDone.error);
  const bDone = await waitFileTask(app, bHash.id);
  assert.equal(bDone.state, 'succeeded', bDone.error);
  assert.equal(bDone.result, digest(Buffer.alloc(128 * 1024 * 1024, 0x5a)));
  if (exportDone.state === 'cancelled')
    for (const item of await readdir(destination, { withFileTypes: true }))
      if (item.isDirectory())
        assert(!(await readdir(join(destination, item.name))).includes('manifest.json'));
  const closedRuntime = await call('cases.runtime', { caseId: c.id });
  assert.equal(closedRuntime.state, 'closed');
  assert.equal(closedRuntime.native[0].nativeCaseId, opened.nativeCaseId);
  assert.equal(closedRuntime.native[0].createdAt, opened.createdAt);
  assert.equal(closedRuntime.native[0].locked, null);
  assert.equal((await app.richAsset(info.id, null, 'GET')).status, 404);
  const stale = await app.invoke({
    operation: 'delivery.page',
    caseId: c.id,
    snapshotId: snapshot.snapshotId,
    section: 'evidence',
    page: 0,
    pageSize: 50,
  });
  assert(!stale.ok);
  assert.equal(stale.error.code, 'DELIVERY_EXPIRED');
  const denied = await app.invoke({
    operation: 'files.list',
    evidenceId: e.id,
    path: '',
    page: 0,
    pageSize: 50,
  });
  assert(!denied.ok);
  assert.equal(denied.error.code, 'CASE_CLOSED');
  assert.equal((await call('cases.close', { caseId: c.id })).id, closing.id);
  const lockProbe = new LovelyCarveSession(cliPath, {
    cwd: root,
    repoRoot: resolve('.'),
    env: pluginSessionEnv(dataRoot),
  });
  try {
    await lockProbe.request('cases open', { dir: opened.directory });
    await assert.rejects(
      lockProbe.request('cases edit', { name: 'LOCKED MUST REFUSE' }),
      /locked/i,
    );
    await lockProbe.request('cases options edit', {
      entries: [{ key: 'synthetic.lock.probe', value: 'allowed-by-fixed-engine' }],
    });
    const entries = (await lockProbe.request('cases options list', {
      prefix: 'synthetic.lock.probe',
    })) as any[];
    assert.equal(entries[0].value, 'allowed-by-fixed-engine');
    const fp = e.sourceFingerprint,
      view = (await lockProbe.request('searches sources open', {
        path: source,
        expectedIdentity: { path: fp.path, device: fp.device, fileId: fp.fileId },
      })) as any;
    const volumes = (await lockProbe.request('indexes volumes list', {
      imageId: view.id,
    })) as any[];
    assert(volumes.length);
    const id = randomUUID();
    let refused = false;
    try {
      await lockProbe.request('indexes create', {
        imageId: view.id,
        volumeKey: volumes[0].volumeKey,
        taskId: id,
      });
      for (let i = 0; i < 100; i++) {
        const t = (await lockProbe.request('tasks get', { taskId: id })) as any;
        if (t.status === 'failed') {
          assert.match(t.error, /locked/i);
          refused = true;
          break;
        }
        assert.notEqual(t.status, 'success');
        await new Promise((r) => setTimeout(r, 20));
      }
    } catch (error) {
      assert.match(String(error), /locked/i);
      refused = true;
    }
    assert(refused);
    await lockProbe.request('cases close');
  } finally {
    await lockProbe.close();
  }
  await call('cases.open', { caseId: c.id });
  const unloadedLock = await app.invoke({
    operation: 'cases.nativeLock',
    caseId: c.id,
    evidenceId: e.id,
    locked: false,
  });
  assert(!unloadedLock.ok);
  assert.equal(unloadedLock.error.code, 'CASE_NOT_OPEN');
  assert.equal((await call('cases.runtime', { caseId: c.id })).native[0].state, 'unloaded');
  const reopened = await call('cases.nativeOpen', { caseId: c.id, evidenceId: e.id });
  assert.equal(reopened.nativeCaseId, opened.nativeCaseId);
  assert.equal(reopened.locked, true);
  assert.equal(reopened.createdAt, opened.createdAt);
  await call('cases.nativeLock', { caseId: c.id, evidenceId: e.id, locked: false });
  const otherSnapshot = await call('delivery.prepare', { caseId: other.id });
  assert.equal(
    (await waitFileTask(app, (await call('cases.close', { caseId: c.id })).id)).state,
    'succeeded',
  );
  await call('delivery.page', {
    caseId: other.id,
    snapshotId: otherSnapshot.snapshotId,
    section: 'case',
    page: 0,
    pageSize: 50,
  });
  assert.deepEqual(await readFile(join(source, 'known.txt')), original);
  assert.equal(digest(await readFile(join(source, 'large.bin'))), bDone.result);
  const db = new DatabaseSync(join(dataRoot, 'workspace.sqlite'), { readOnly: true });
  assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, 10);
  const ids = db.prepare('SELECT id,caseId,sourcePath FROM evidence').all();
  assert.equal(ids[0].caseId, c.id);
  for (const row of history)
    assert.equal(
      db.prepare('SELECT record FROM file_operations WHERE id=?').get(row.id)?.record,
      row.record,
    );
  db.close();
  await writeFile(
    join(receiptDir, `case-${version}-native.json`),
    JSON.stringify(
      {
        passed: true,
        root,
        caseId: c.id,
        otherCaseId: other.id,
        evidenceId: e.id,
        nativeDirectory: opened.directory,
        nativeCaseId: opened.nativeCaseId,
        createdAt: opened.createdAt,
        sourceSha256: digest(original),
        sourceLargeSha256: bDone.result,
        closedCaseHashState: aDone.state,
        otherCaseHashState: bDone.state,
        closeCapturedExportState: exportDone.state,
        closeReturnedAfterOwnedTasksTerminated: true,
        otherCaseSnapshotRetained: true,
        lockedRenameAndIndexRebuildRejected: true,
        lockedSettingWriteAllowedByFixedEngine: true,
        priorHistoryRawRecordsUnchanged: true,
        checks: [
          'runtime does not create derived case',
          'case ownership',
          'repeat open retains identity and generation',
          'native lock persisted and independently queried',
          'live process lock conflict',
          'close not cancellable',
          'preview revoked and snapshot expired',
          'closed case gates source access',
          'repeat close idempotent',
          'reopen preserves lock identity and source time',
          'schema v10 and source unchanged',
        ],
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
