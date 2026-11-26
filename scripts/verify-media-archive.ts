/** Actual native verified-copy jobs over synthetic media/archive fixtures. */
import assert from 'node:assert/strict';
import { readFile, writeFile, stat, open, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createApplication } from '@application';
import { findFile, waitFileTask } from './verify-file-operations';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  receiptDir = process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts',
  meta = JSON.parse(await readFile(join(receiptDir, `media-${version}-fixtures.json`), 'utf8')),
  oracle = JSON.parse(await readFile(join(meta.root, 'fixture-oracles.json'), 'utf8'));
const app = await createApplication({
  dataRoot: join(meta.root, 'workspace'),
  repoRoot: resolve('.'),
});
async function call(operation: string, args: any = {}) {
  const r = await app.invoke({ operation, ...args });
  assert(r.ok, JSON.stringify(r));
  return r.data as any;
}
try {
  const c = await call('cases.create', { name: 'SYNTHETIC MEDIA ARCHIVE A' }),
    b = await call('cases.create', { name: 'SYNTHETIC MEDIA ARCHIVE B' }),
    e = await call('evidence.addNative', { caseId: c.id, path: meta.source });
  const checks = [];
  for (const [name, expected] of Object.entries(oracle.files) as Array<[string, any]>) {
    const file = await findFile(app, e.id, name),
      task = await call('files.richPrepare', { evidenceId: e.id, path: file.path }),
      done = await waitFileTask(app, task.id);
    if (name.startsWith('too-large')) {
      assert.equal(done.state, 'failed');
      assert.match(done.error!, /上限/);
      assert.equal((await app.richAsset(task.previewId, null, 'GET')).status, 404);
      checks.push({ name, rejectedBeforeCopy: true });
      continue;
    }
    assert.equal(done.state, 'succeeded', done.error);
    const info = JSON.parse(done.result!);
    assert.equal(info.sha256, expected.sha256);
    assert.equal(info.size, expected.bytes);
    const response = await app.richAsset(info.id, 'bytes=-128', 'GET');
    assert.equal(response.status, 206);
    const copied = Buffer.from(await new Response(response.body as BodyInit).arrayBuffer());
    const f = await open(join(meta.source, name), 'r');
    try {
      const length = Math.min(128, Number(expected.bytes)),
        original = Buffer.alloc(length);
      await f.read(original, 0, length, Number(expected.bytes) - length);
      assert.deepEqual(copied, original);
    } finally {
      await f.close();
    }
    await call('files.richRelease', { caseId: c.id, previewId: info.id });
    assert.equal((await app.richAsset(info.id, null, 'GET')).status, 404);
    checks.push({ name, copyShaMatchesIndependentOracle: true, suffixRangeMatches: true });
  }
  const eB = await call('evidence.addNative', { caseId: b.id, path: meta.source }),
    bFile = await findFile(app, eB.id, 'known.mp4'),
    bTask = await call('files.richPrepare', { evidenceId: eB.id, path: bFile.path });
  assert.equal((await waitFileTask(app, bTask.id)).state, 'succeeded');
  const large = await findFile(app, e.id, 'large.pdf'),
    task = await call('files.richPrepare', { evidenceId: e.id, path: large.path });
  let observed = '0';
  for (let i = 0; i < 200; i++) {
    const t = (await call('workspace.get')).tasks.find((t: any) => t.id === task.id);
    observed = t.progress;
    if (BigInt(observed) > 0n || t.state !== 'running') break;
    await new Promise((r) => setTimeout(r, 5));
  }
  const closed = await waitFileTask(app, (await call('cases.close', { caseId: c.id })).id);
  assert.equal(closed.state, 'succeeded', closed.result);
  const prepared = await waitFileTask(app, task.id);
  assert(['succeeded', 'cancelled'].includes(prepared.state), JSON.stringify(prepared));
  assert.equal((await app.richAsset(task.previewId, null, 'GET')).status, 404);
  assert.equal((await app.richAsset(bTask.previewId, null, 'HEAD')).status, 200);
  await call('files.richRelease', { caseId: b.id, previewId: bTask.previewId });
  await call('cases.open', { caseId: c.id });
  for (const [name, record] of Object.entries(oracle.files) as Array<[string, any]>) {
    const after = await stat(join(meta.source, name), { bigint: true });
    assert.equal(String(after.size), record.bytes);
    assert.equal(String(after.mtimeNs), record.mtimeNs);
  }
  for (const run of await readdir(join(meta.root, 'workspace', 'rich-preview-cache')))
    assert.deepEqual(await readdir(join(meta.root, 'workspace', 'rich-preview-cache', run)), [
      'owner.json',
    ]);
  await writeFile(
    join(receiptDir, `media-${version}-native.json`),
    JSON.stringify(
      {
        ...meta,
        passed: true,
        caseId: c.id,
        otherCaseId: b.id,
        evidenceId: e.id,
        checks,
        largePreparationProgress: observed,
        largePreparationTerminal: prepared.state,
        closedCaseLeaseRevoked: true,
        otherCaseLeaseRetained: true,
        sourceSizeAndTimesUnchanged: true,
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
