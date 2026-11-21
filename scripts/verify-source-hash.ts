/** Actual native registration, physical streaming hashes and persisted source-change rejection. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, writeFile, readFile, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createApplication } from '@application';
import { syntheticFat12 } from './synthetic-fat12';
import { waitFileTask } from './verify-file-operations';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const root = await mkdtemp(join(tmpdir(), 'mailuo-source-real-')),
  workspace = join(root, 'workspace'),
  raw = join(root, 'source.img');
const original = syntheticFat12([Buffer.from('SOURCE_FILE_HASH_REAL')]);
await writeFile(raw, original);
let app = await createApplication({ dataRoot: workspace, repoRoot: resolve('.') });
const invoke = async (operation: string, args: any = {}): Promise<any> => {
  const r = await app.invoke({ operation, ...args } as any);
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
const sha = async (path: string) => {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest('hex');
};
const checks: string[] = [];
try {
  const c = await invoke('cases.create', { name: 'Physical source hash actual CLI' }),
    e = await invoke('evidence.addNative', { caseId: c.id, path: raw });
  const rows: any[] = [];
  for (const source of [
    raw,
    resolve('.work/bitlocker-0.6.3-matrix/xts256/encrypted.vhdx'),
    resolve('.work/bitlocker-0.6.3-matrix/xts256/dynamic.vhdx'),
  ]) {
    const record =
      source === raw ? e : await invoke('evidence.addNative', { caseId: c.id, path: source });
    const expected = await sha(source);
    const task = await waitFileTask(
      app,
      (await invoke('evidence.hash', { evidenceId: record.id, scope: 'source-file' })).id,
    );
    assert.equal(task.state, 'succeeded', JSON.stringify(task));
    assert.equal(task.result, expected);
    assert.equal(task.evidenceOperation?.scope, 'source-file');
    assert.equal(
      task.evidenceOperation?.result.bytes,
      task.evidenceOperation?.sourceFingerprint?.size,
    );
    rows.push(task.evidenceOperation);
  }
  checks.push(
    'RAW and fixed/dynamic VHDX physical bytes independently streamed and hashed; physical sizes explicitly recorded',
  );
  await app.close();
  await writeFile(raw, Buffer.concat([original, Buffer.from('CHANGED')]));
  app = await createApplication({ dataRoot: workspace, repoRoot: resolve('.') });
  const changed = await waitFileTask(
    app,
    (await invoke('evidence.hash', { evidenceId: e.id, scope: 'source-file' })).id,
  );
  assert.equal(changed.state, 'failed');
  assert.equal(changed.evidenceOperation?.result.errorCode, 'SOURCE_CHANGED');
  assert.equal(changed.result, undefined);
  assert.deepEqual(
    (await invoke('workspace.get')).evidence.find((x: any) => x.id === e.id).sourceFingerprint,
    e.sourceFingerprint,
  );
  assert.equal(
    (await invoke('evidence.operations', { evidenceId: e.id })).items.find(
      (r: any) => r.id === rows[0].id,
    ).result.sha256,
    rows[0].result.sha256,
  );
  checks.push(
    'change across restart rejected with SOURCE_CHANGED; original fingerprint and completed hash timestamp retained',
  );
  const large = join(root, 'large.img');
  await writeFile(large, original);
  const h = await open(large, 'r+');
  await h.truncate(512 * 1024 ** 2);
  await h.close();
  const big = await invoke('evidence.addNative', { caseId: c.id, path: large });
  for (const release of [false, true]) {
    const task = await invoke('evidence.hash', { evidenceId: big.id, scope: 'source-file' });
    for (let n = 0; ; n++) {
      const t = (await invoke('workspace.get')).tasks.find((t: any) => t.id === task.id);
      if (BigInt(t.progress) > 0n) break;
      assert.equal(t.state, 'running');
      assert(n < 2000);
      await new Promise((r) => setTimeout(r, 2));
    }
    if (release) await invoke('evidence.closeNative', { evidenceId: big.id });
    else await invoke('tasks.cancel', { taskId: task.id });
    const t = await waitFileTask(app, task.id);
    assert.equal(t.state, 'cancelled', JSON.stringify(t));
    assert.equal(t.result, undefined);
  }
  checks.push(
    'actual streaming progress, cancellation and release; no full hash emitted for interrupted 512MiB file',
  );
  await app.close();
  app = await createApplication({ dataRoot: workspace, repoRoot: resolve('.') });
  const history = await invoke('evidence.operations', { evidenceId: big.id });
  assert.equal(history.total, 2);
  assert(history.items.every((r: any) => r.result.state === 'cancelled'));
  await writeFile(
    `artifacts/source-hash-${version}-native.json`,
    JSON.stringify(
      {
        passed: true,
        root,
        checks,
        rows,
        changed: changed.evidenceOperation,
        interrupted: history.items,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, checks }));
  await invoke('evidence.closeNative', { evidenceId: big.id });
  await unlink(large);
} finally {
  await app.close();
}
