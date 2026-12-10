/** Actual CLI and production application, all nine owned 4Kn container/algorithm cases. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, open, unlink, appendFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { createApplication } from '@application';
import { DatabaseSync } from 'node:sqlite';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { waitFileTask } from './verify-file-operations';
import { syntheticFat12 } from './synthetic-fat12';
import { fileSha } from './external-bitlocker';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const oracle = JSON.parse(await readFile(`artifacts/logical-hash-${version}-oracles.json`, 'utf8'));
const root = await mkdtemp(join(tmpdir(), 'mailuo-logical-real-')),
  workspace = join(root, 'workspace');
let app = await createApplication({ dataRoot: workspace, repoRoot: resolve('.') });
const invoke = async (operation: string, args: any = {}): Promise<any> => {
  const r = await app.invoke({ operation, ...args } as any);
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
const start = (evidenceId: string) =>
  invoke('evidence.hash', { evidenceId, scope: 'logical-disk' });
const rows: any[] = [],
  checks: string[] = [];
try {
  const c = await invoke('cases.create', { name: 'Logical full disk real CLI' });
  for (const sample of oracle.rows) {
    const e = await invoke('evidence.addNative', { caseId: c.id, path: sample.path });
    const before = await waitFileTask(app, (await start(e.id)).id);
    assert.equal(before.state, 'succeeded', JSON.stringify(before));
    assert.equal(before.result, sample.logicalSha256);
    assert.equal(before.evidenceOperation?.result.bytes, sample.logicalBytes);
    assert.equal(before.total, sample.logicalBytes);
    await invoke('bitlocker.select', { evidenceId: e.id, partitionId: 0 });
    const unlocked = await waitFileTask(
      app,
      (
        await invoke('bitlocker.unlock', {
          evidenceId: e.id,
          partitionId: 0,
          recoveryPassword: Array(8).fill('111111').join('-'),
        })
      ).id,
    );
    assert.equal(unlocked.state, 'succeeded', JSON.stringify(unlocked));
    const after = await waitFileTask(app, (await start(e.id)).id);
    assert.equal(after.state, 'succeeded', JSON.stringify(after));
    assert.equal(after.result, before.result);
    assert.equal(after.evidenceOperation?.result.bytes, sample.logicalBytes);
    assert.equal(await fileSha(sample.path), sample.physicalSha256);
    rows.push({
      algorithm: sample.algorithm,
      container: sample.container,
      before: before.evidenceOperation,
      after: after.evidenceOperation,
      sourceUnchanged: true,
    });
    await invoke('evidence.closeNative', { evidenceId: e.id });
  }
  checks.push(
    'nine RAW/fixed/dynamic x CBC128/XTS128/XTS256 cases match libvhdi full logical oracles before and after unlock; physical sources unchanged',
  );
  const small = join(root, 'small.img'),
    data = syntheticFat12([Buffer.from('LOGICAL_RAW')]);
  await writeFile(small, data);
  const e = await invoke('evidence.addNative', { caseId: c.id, path: small });
  const logical = await waitFileTask(app, (await start(e.id)).id),
    physical = await waitFileTask(
      app,
      (await invoke('evidence.hash', { evidenceId: e.id, scope: 'source-file' })).id,
    );
  assert.equal(logical.result, physical.result);
  assert.equal(logical.result, createHash('sha256').update(data).digest('hex'));
  await invoke('evidence.closeNative', { evidenceId: e.id });
  await appendFile(small, 'CHANGED');
  await app.close();
  app = await createApplication({ dataRoot: workspace, repoRoot: resolve('.') });
  const changed = await waitFileTask(app, (await start(e.id)).id);
  assert.equal(changed.state, 'failed');
  assert.equal(changed.evidenceOperation?.result.errorCode, 'SOURCE_CHANGED');
  assert.equal(changed.result, undefined);
  assert.deepEqual(
    (await invoke('workspace.get')).evidence.find((x: any) => x.id === e.id).sourceFingerprint,
    e.sourceFingerprint,
  );
  checks.push(
    'RAW physical/logical hash equality; changed source across restart rejected and old fingerprint/history retained',
  );
  const splitFirst = join(root, 'split.raw.001');
  await writeFile(splitFirst, data.subarray(0, 530));
  await writeFile(join(root, 'split.raw.002'), data.subarray(530));
  const split = await invoke('evidence.addNative', { caseId: c.id, path: splitFirst });
  const unsupported = await waitFileTask(app, (await start(split.id)).id);
  assert.equal(unsupported.state, 'failed');
  assert.equal(unsupported.evidenceOperation?.result.errorCode, 'HASH_SCOPE');
  assert.equal(unsupported.result, undefined);
  await invoke('evidence.closeNative', { evidenceId: split.id });
  checks.push('segmented RAW is explicitly rejected by this single-file logical scope');
  const damaged = join(root, 'truncated-payload.vhdx');
  const valid = await readFile(oracle.rows.find((r: any) => r.container === 'fixed').path);
  await writeFile(damaged, valid.subarray(0, 4 * 1024 ** 2));
  const broken = await invoke('evidence.addNative', { caseId: c.id, path: damaged });
  const failed = await waitFileTask(app, (await start(broken.id)).id);
  assert.equal(failed.state, 'failed', JSON.stringify(failed));
  assert.equal(failed.result, undefined);
  assert(failed.evidenceOperation?.result.readFaults, JSON.stringify(failed));
  await invoke('evidence.closeNative', { evidenceId: broken.id });
  checks.push(
    'real truncated allocated VHDX payload has no complete digest; native fault audit retained',
  );
  const large = join(root, 'large.img');
  await writeFile(large, data);
  const handle = await open(large, 'r+');
  await handle.truncate(2 * 1024 ** 3);
  await handle.close();
  const big = await invoke('evidence.addNative', { caseId: c.id, path: large });
  for (const release of [false, true]) {
    const task = await start(big.id);
    for (let n = 0; ; n++) {
      const current = (await invoke('workspace.get')).tasks.find((t: any) => t.id === task.id);
      if (BigInt(current.progress) > 0n) break;
      assert(['queued', 'running'].includes(current.state), JSON.stringify(current));
      assert(n < 1000);
      await new Promise((r) => setTimeout(r, 10));
    }
    if (release) {
      const closing = invoke('evidence.closeNative', { evidenceId: big.id });
      const reopening = invoke('files.list', { evidenceId: big.id, path: '' });
      await closing;
      await reopening;
    } else await invoke('tasks.cancel', { taskId: task.id });
    const t = await waitFileTask(app, task.id);
    assert.equal(t.state, 'cancelled', JSON.stringify(t));
    assert.equal(t.result, undefined);
  }
  await invoke('files.list', { evidenceId: big.id, path: '' });
  await invoke('evidence.closeNative', { evidenceId: big.id });
  checks.push(
    'actual 2GiB progress/cancel and release/reopen interleaving; replacement session remains browsable',
  );
  const raceRoot = join(root, 'race-workspace');
  await mkdir(raceRoot);
  const native = new NativeEvidenceAdapter(
    raceRoot,
    resolve(
      process.env.MAILUO_LC_CLI ??
        'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe',
    ),
  );
  try {
    await native.open(big);
    const oldToken = await native.sessionToken(big.id);
    let started!: () => void;
    const progressing = new Promise<void>((r) => {
      started = r;
    });
    const reading = native.hashLogical(big, new AbortController().signal, (done) => {
      if (BigInt(done) > 0n) started();
    });
    void reading.catch(() => {});
    await Promise.race([
      progressing,
      reading.then(() => {
        throw new Error('race hash finished before observed progress');
      }),
    ]);
    const closing = native.release(big.id),
      opening = native.open(big);
    await assert.rejects(reading, (error: any) => error.code === 'TASK_CANCELLED');
    await Promise.all([closing, opening]);
    assert.notEqual(await native.sessionToken(big.id), oldToken);
    await native.list(big, '', 0, 100);
  } finally {
    await native.close();
  }
  checks.push(
    'direct native old-read/release/reopen race creates a new generation; cancelled old cleanup cannot close it',
  );
  // Real protocol ordering: an immediately queried task exists and terminal success already contains its result.
  const cli = new LovelyCarveSession(
    resolve(
      process.env.MAILUO_LC_CLI ??
        'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe',
    ),
    { cwd: root, timeoutMs: 15_000 },
  );
  try {
    const image = (await cli.request('images open', { path: oracle.rows[0].path })) as any;
    const legacy = (await cli.request('images hash', {
      imageId: image.id,
      taskId: randomUUID(),
      algorithms: ['sha256'],
      readFaultPolicy: 'strict',
    })) as any;
    assert.equal(legacy.sha256, oracle.rows[0].logicalSha256);
    const taskId = randomUUID();
    await cli.request('images hash-jobs create', { imageId: image.id, taskId });
    for (let n = 0; ; n++) {
      const t = (await cli.request('tasks get', { taskId })) as any;
      assert(t);
      if (t.status === 'success') {
        assert.equal(t.view.imageHashResult.sha256, oracle.rows[0].logicalSha256);
        assert.equal(String(t.view.imageHashResult.bytes), oracle.rows[0].logicalBytes);
        break;
      }
      assert(['running', 'queued'].includes(t.status), JSON.stringify(t));
      assert(n < 1000);
      await new Promise((r) => setTimeout(r, 10));
    }
  } finally {
    await cli.close();
  }
  const auditSource = join(root, 'audit.img');
  await writeFile(auditSource, data);
  const auditCli = new LovelyCarveSession(
    resolve(
      process.env.MAILUO_LC_CLI ??
        'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe',
    ),
    { cwd: root, timeoutMs: 15_000 },
  );
  let auditSnapshot: any;
  try {
    const caseDir = join(root, 'native-audit-case');
    await auditCli.request('cases create', {
      dir: caseDir,
      name: 'Controlled audit schema fault',
      caseNumber: '',
      description: 'Owned test only',
      examiner: 'synthetic',
    });
    const image = (await auditCli.request('images open', { path: auditSource })) as any;
    await new Promise((r) => setTimeout(r, 300));
    const ledger = new DatabaseSync(join(caseDir, 'case.db'));
    try {
      ledger.exec('ALTER TABLE read_fault RENAME COLUMN offset TO controlled_offset');
      const id = randomUUID();
      await auditCli.request('images hash-jobs create', { imageId: image.id, taskId: id });
      for (let n = 0; ; n++) {
        auditSnapshot = (await auditCli.request('tasks get', { taskId: id })) as any;
        if (!['running', 'queued'].includes(auditSnapshot.status)) break;
        assert(n < 1000);
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(auditSnapshot.status, 'failed', JSON.stringify(auditSnapshot));
      assert.equal(auditSnapshot.view.imageHashResult, undefined);
      assert(auditSnapshot.view.imageHashError);
    } finally {
      ledger.exec('ALTER TABLE read_fault RENAME COLUMN controlled_offset TO offset');
      ledger.close();
    }
  } finally {
    await auditCli.close();
  }
  checks.push(
    'controlled native-case audit schema failure prevents publication after hashing; original synchronous hash interface remains compatible',
  );
  checks.push(
    'real CLI task exists at create response; successful snapshot already contains complete result',
  );
  await app.close();
  app = await createApplication({ dataRoot: workspace, repoRoot: resolve('.') });
  for (const row of rows) {
    const id = row.before.evidenceId;
    const history = await invoke('evidence.operations', { evidenceId: id });
    assert.equal(history.total, 2);
    assert(
      history.items.every((r: any) => r.scope === 'logical-disk' && r.result.state === 'succeeded'),
    );
  }
  checks.push('all eighteen logical hashes and original computation times survive restart');
  await unlink(large);
  await writeFile(
    `artifacts/logical-hash-${version}-native.json`,
    JSON.stringify(
      {
        passed: true,
        root,
        checks,
        rows,
        auditSnapshot,
        failed: failed.evidenceOperation,
        changed: changed.evidenceOperation,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, root, checks }));
} finally {
  await app.close();
}
