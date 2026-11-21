/** Real CLI: browse before index readiness, then operate without enumerating again. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { earlyBitlockerSession } from '../tests/fixtures/bitlocker-timing';
import { createApplication } from '@application';
import { waitFileTask } from './verify-file-operations';

const root = await mkdtemp(join(tmpdir(), 'mailuo-bde-index-'));
const work = join(root, 'work');
const version = JSON.parse(await readFile(resolve('package.json'), 'utf8')).version;
execFileSync('python', [
  resolve('scripts/synthetic-bitlocker.py'),
  join(root, 'fixture'),
  '--matrix',
]);
const source = join(root, 'fixture/three-bitlocker.img');
const sha = async () =>
  createHash('sha256')
    .update(await readFile(source))
    .digest('hex');
const before = await sha();
const native = new NativeEvidenceAdapter(
  work,
  resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
  earlyBitlockerSession,
);
const app = await createApplication({ dataRoot: work, repoRoot: resolve('.'), nativePort: native });
const data = (v: any): any => {
  assert(v.ok, JSON.stringify(v));
  return v.data;
};
const invoke = async (operation: string, args: any = {}) =>
  data(await app.invoke({ operation, ...args }));
const results: any[] = [];
try {
  const c = await invoke('cases.create', { name: 'Index transition real CLI' });
  const e = await invoke('evidence.addNative', { caseId: c.id, path: source });
  for (const seed of [1, 2, 3]) {
    const args = { evidenceId: e.id };
    await invoke('bitlocker.select', { ...args, partitionId: seed - 1 });
    const t = await invoke('bitlocker.unlock', {
      ...args,
      partitionId: seed - 1,
      recoveryPassword: Array(8)
        .fill(String(seed * 111111))
        .join('-'),
    });
    const unlocked = await waitFileTask(app, t.id);
    assert.equal(unlocked.state, 'succeeded');
    assert.equal(unlocked.bitlockerResult?.partitions[seed - 1].indexState, 'pending');
    const page = await invoke('files.list', { ...args, path: '' });
    const old = page.items.find((x: any) => x.name === 'empty-file');
    assert(
      old && old.deleted,
      'early listing must preserve the MFT deletion flag while index status is pending',
    );
    for (let n = 0; n < 400; n++) {
      const state = await invoke('bitlocker.status', args);
      const p = state.partitions.find((p: any) => p.id === seed - 1);
      assert.notEqual(p.indexState, 'failed');
      if (p.indexState === 'ready') break;
      assert(n < 399, 'index deadline');
      await new Promise((r) => setTimeout(r, 10));
    }
    // No files.list between the pending page and these operations.
    for (const mode of ['hash', 'export']) {
      const destination = mode === 'export' ? join(root, `deleted-${seed}.bin`) : undefined;
      const result = await waitFileTask(
        app,
        (
          await invoke(`files.${mode}`, {
            ...args,
            path: old.path,
            ...(destination ? { destination } : {}),
          })
        ).id,
      );
      assert.equal(result.state, 'succeeded', JSON.stringify(result));
      const record: any = result.fileOperation;
      assert(record?.context?.node && record.result?.node);
      for (const node of [record.context.node, record.result.node]) {
        assert.equal(node.deleted, true);
        assert.equal(node.raw.deleted, true);
        assert.equal(node.readable, true);
        assert.equal(node.native.view.partition.volumeKey, `part:${seed - 1}`);
      }
      if (destination) {
        assert.equal((await readFile(destination)).length, 0);
        assert(record.result.outputVerified);
      }
    }
    results.push({
      seed,
      initialIndex: unlocked.bitlockerResult?.partitions[seed - 1].indexState,
      beforeDeleted: old.deleted,
      persistedDeleted: true,
      noRelistingBeforeOperations: true,
    });
  }
  assert.equal(await sha(), before);
} finally {
  await app.close();
}
const db = new DatabaseSync(join(work, 'workspace.sqlite'), { readOnly: true });
const rows = db.prepare('SELECT record FROM file_operations').all();
assert.equal(rows.length, 6);
for (const row of rows) {
  const r = JSON.parse(row.record as string);
  assert(r.context.node.deleted && r.result.node.deleted);
}
db.close();
const report = {
  passed: true,
  version,
  root,
  sourceSha256: before,
  results,
  sqliteRowsVerifiedAfterClose: rows.length,
  timing:
    'Real native tasks get polled at 1ms; actual early directory reply captured at native success and delivered later unchanged',
};
await writeFile(
  resolve(`artifacts/bitlocker-${version}-index.json`),
  JSON.stringify(report, null, 2),
);
console.log(JSON.stringify(report, null, 2));
