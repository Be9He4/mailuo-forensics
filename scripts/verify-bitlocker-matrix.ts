/** Full independent NTFS bytes + real production application, no protocol peer. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, stat, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { createApplication } from '@application';
import { syntheticFat12 } from './synthetic-fat12';
import { waitFileTask } from './verify-file-operations';

const version = JSON.parse(await readFile(resolve('package.json'), 'utf8')).version;
const root = await mkdtemp(join(tmpdir(), 'mailuo-bde-matrix-'));
execFileSync('python', [
  resolve('scripts/synthetic-bitlocker.py'),
  join(root, 'fixture'),
  '--matrix',
]);
const fixture = JSON.parse(await readFile(join(root, 'fixture/matrix.json'), 'utf8'));
const plainNtfs = await readFile(join(root, 'fixture/plain-ntfs.img'));
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
assert.equal(sha(plainNtfs), fixture.plaintextSha256);
assert.equal(
  sha(await readFile(resolve('third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1'))),
  fixture.basePlaintextSha256,
);
const disk = await readFile(join(root, 'fixture/three-bitlocker.img'));
assert.equal(sha(disk), fixture.imageSha256);
const fat = syntheticFat12([Buffer.from('PLAIN_MATRIX_ONLY')]).subarray(2048 * 512);
const start = disk.length / 512 + 2048,
  mixed = Buffer.alloc((start + fat.length / 512) * 512);
disk.copy(mixed);
mixed[494 + 4] = 1;
mixed.writeUInt32LE(start, 494 + 8);
mixed.writeUInt32LE(fat.length / 512, 494 + 12);
fat.copy(mixed, start * 512);
const source = join(root, 'mixed.img');
await writeFile(source, mixed);
const sourceSha256 = sha(mixed),
  cliPath = resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe');
const credential = (seed: number) =>
  Array(8)
    .fill(String(seed * 111111))
    .join('-');
const checks: string[] = [],
  algorithms: any[] = [];

// Existing native whole-image export is used solely as a test reader oracle.
// The desktop application gains no whole-image export entry point.
const cli = new LovelyCarveSession(cliPath, { cwd: root, timeoutMs: 60_000 });
try {
  assert.equal(((await cli.request('system get')) as any).commands, 180);
  const opened = (await cli.request('images open', { path: source })) as any;
  const metadata = await stat(source, { bigint: true });
  const expectedFingerprint = {
    size: metadata.size.toString(),
    mtimeNs: metadata.mtimeNs.toString(),
    device: metadata.dev.toString(),
    fileId: metadata.ino.toString(),
  };
  for (const [index, expected] of fixture.partitions.entries()) {
    const p = opened.partitions[index],
      taskId = randomUUID();
    const raw = (await cli.request('bitlocker metadata get', {
      imageId: opened.id,
      partitionId: p.id,
    })) as any;
    assert.equal(raw.encryptionMethod, expected.methodCode);
    const partitionBase = Number(p.startLba) * 512;
    assert.equal(
      sha(mixed.subarray(partitionBase, partitionBase + Number(p.lengthLba) * 512)),
      expected.ciphertextSha256,
    );
    const begin = cli.request('bitlocker jobs create', {
      imageId: opened.id,
      partitionId: p.id,
      recoveryPassword: credential(expected.seed),
      taskId,
      expectedFingerprint,
    });
    await begin;
    for (let n = 0; n < 600; n++) {
      const t = (await cli.request('tasks get', { taskId })) as any;
      if (t.status === 'success') break;
      assert(['queued', 'running'].includes(t.status), JSON.stringify(t));
      assert(n < 599, 'native unlock deadline');
      await new Promise((r) => setTimeout(r, 50));
    }
    const destination = join(root, `native-${expected.methodCode.toString(16)}.img`);
    const bytes = await cli.request('bitlocker export', {
      imageId: opened.id,
      partitionId: p.id,
      taskId: randomUUID(),
      destination,
    });
    assert.equal(Number(bytes), mixed.length);
    const exported = await readFile(destination),
      base = Number(p.startLba) * Number(opened.sectorSize);
    const plaintext = exported.subarray(base, base + plainNtfs.length);
    assert.deepEqual(plaintext, plainNtfs, expected.algorithm + ' complete NTFS bytes');
    assert.deepEqual(exported.subarray(base + 509, base + 1540), plainNtfs.subarray(509, 1540));
    assert.deepEqual(exported.subarray(0, base), mixed.subarray(0, base));
    const end = base + Number(p.lengthLba) * 512;
    assert.deepEqual(exported.subarray(end), mixed.subarray(end));
    algorithms.push({
      ...expected,
      nativePlaintextSha256: sha(plaintext),
      fullNtfsBytes: plaintext.length,
      unalignedRange: { offset: '509', length: 1031 },
    });
  }
  checks.push(
    'real async CLI unlock and native streaming export: three complete NTFS plaintexts, unaligned ranges and untouched outside-partition bytes',
  );
} finally {
  await cli.close();
}

const work = join(root, 'workspace');
let app = await createApplication({ dataRoot: work, repoRoot: resolve('.') });
const data = (r: any): any => {
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
const invoke = async (operation: string, args: any = {}) =>
  data(await app.invoke({ operation, ...args }));
const wait = async (task: any) => waitFileTask(app, task.id);
let evidence: any,
  records: { run: any; hit: string; viewId: string; partitionId: number; seed: number }[] = [];
try {
  const c = await invoke('cases.create', { name: 'BitLocker CBC and XTS compatibility' });
  evidence = await invoke('evidence.addNative', { caseId: c.id, path: source });
  const args = { evidenceId: evidence.id };
  const initial = await invoke('bitlocker.status', args),
    partitions = initial.partitions.filter((p: any) => p.encrypted);
  assert.equal(partitions.length, 3);
  assert.equal(initial.partitions.length, 4);
  const originalImage = (await invoke('files.list', { ...args, path: '' })).engine.opened.id;
  for (const [index, p] of partitions.entries()) {
    const expected = fixture.partitions[index];
    assert.equal(p.metadata.encryptionMethod, expected.methodCode);
    await invoke('bitlocker.select', { ...args, partitionId: p.id });
    const wrong = await wait(
      await invoke('bitlocker.unlock', {
        ...args,
        partitionId: p.id,
        recoveryPassword: credential(4),
      }),
    );
    assert.equal(wrong.state, 'failed');
    const cancelled = await invoke('bitlocker.unlock', {
      ...args,
      partitionId: p.id,
      recoveryPassword: credential(expected.seed),
    });
    await invoke('tasks.cancel', { taskId: cancelled.id });
    assert.equal((await wait(cancelled)).state, 'cancelled');
    assert(
      (await invoke('bitlocker.status', args)).partitions.find((x: any) => x.id === p.id).locked,
    );
    const unlocked = await wait(
      await invoke('bitlocker.unlock', {
        ...args,
        partitionId: p.id,
        recoveryPassword: credential(expected.seed),
      }),
    );
    assert.equal(unlocked.state, 'succeeded', JSON.stringify(unlocked));
    assert.equal(unlocked.total, undefined);
    for (let n = 0; n < 200; n++) {
      const indexed = (await invoke('bitlocker.status', args)).partitions.find(
        (x: any) => x.id === p.id,
      );
      assert(indexed.indexState !== 'failed', JSON.stringify(indexed));
      if (indexed.indexState === 'ready') break;
      assert(n < 199, 'partition index deadline');
      await new Promise((r) => setTimeout(r, 50));
    }
    const page = await invoke('files.list', { ...args, path: '' });
    const deleted = page.items.find((x: any) => x.name === 'empty-file');
    assert(deleted?.deleted && deleted.raw.deleted && deleted.readable, JSON.stringify(deleted));
    for (const [name, content] of [
      ['file-with-12345', Buffer.from('12345')],
      ['1000-bytes-file', Buffer.from('12345'.repeat(200))],
      ['empty-file', Buffer.alloc(0)],
    ] as const) {
      const f = page.items.find((x: any) => x.name === name);
      assert(f);
      const offset = content.length > 512 ? 509 : content.length ? 1 : 0;
      const preview = await invoke('files.preview', {
        ...args,
        path: f.path,
        offset: String(offset),
        length: 381,
      });
      assert.equal(preview.hex, content.subarray(offset, offset + 381).toString('hex'));
      assert.equal(preview.native.imageId, originalImage);
      assert.equal(preview.native.view.partition.volumeKey, p.volumeKey);
      const hash = await wait(await invoke('files.hash', { ...args, path: f.path }));
      assert.equal(hash.state, 'succeeded');
      assert.equal(hash.result, fixture.fileSha256[name]);
      const destination = join(root, `${expected.methodCode.toString(16)}-${name}.bin`);
      const exported = await wait(
        await invoke('files.export', { ...args, path: f.path, destination }),
      );
      assert.equal(exported.state, 'succeeded', JSON.stringify(exported));
      assert(exported.fileOperation?.result?.outputVerified);
      assert.deepEqual(await readFile(destination), content);
    }
    for (const mode of ['name', 'content']) {
      const t = await wait(
        await invoke('searches.start', {
          ...args,
          mode,
          query: mode === 'name' ? 'file' : '12345',
        }),
      );
      assert.equal(t.state, 'succeeded', JSON.stringify(t));
      const run = (await invoke('searches.history', args)).find((r: any) => r.id === t.searchId);
      assert.equal(run.volumeKey, p.volumeKey);
      let cursor = null;
      const hits: any[] = [];
      do {
        const page = await invoke('searches.page', { searchId: run.id, cursor, pageSize: 2 });
        assert(!page.partial);
        hits.push(...page.items);
        cursor = page.nextCursor;
        assert(hits.length < 10000, 'unexpected fixture hit count');
      } while (cursor);
      assert(hits.length > 2 && hits.every((h) => h.nodeId.includes(p.volumeKey + ':')));
      const hit = hits.find((h) => h.name === 'file-with-12345');
      assert(hit);
      const location = await invoke('searches.locate', { searchId: run.id, hit: hit.id });
      assert.equal(location.node.native.view.id, run.view.id);
      if (mode === 'content')
        records.push({
          run,
          hit: hit.id,
          viewId: run.view.id,
          partitionId: p.id,
          seed: expected.seed,
        });
    }
    algorithms[index].application = {
      wrongPassword: true,
      nativeCancellation: true,
      deletedReadable: true,
      crossSectorPreview: true,
      fileHashAndVerifiedExport: true,
      searchPagingAndLocate: true,
    };
  }
  checks.push(
    'each method: wrong password, native cancellation, resident/nonresident/deleted file bytes, SHA256/export and name/content paging/locate',
  );
  assert.equal(new Set(records.map((r) => r.viewId)).size, 3);
  // Repeat after ALL methods are readable: earlier tests cannot establish isolation from locked siblings.
  for (const record of records) {
    await invoke('bitlocker.select', { ...args, partitionId: record.partitionId });
    for (const mode of ['name', 'content']) {
      const t = await wait(
        await invoke('searches.start', {
          ...args,
          mode,
          query: mode === 'name' ? 'file' : '12345',
        }),
      );
      assert.equal(t.state, 'succeeded');
      const page = await invoke('searches.page', { searchId: t.searchId, pageSize: 100 });
      assert(
        page.items.length > 0 &&
          page.items.every((h: any) => h.nodeId.includes(`part:${record.partitionId}:`)),
      );
    }
  }
  const plainPartition = initial.partitions.find((p: any) => !p.encrypted);
  await invoke('bitlocker.select', { ...args, partitionId: plainPartition.id });
  const ptask = await wait(
    await invoke('searches.start', { ...args, mode: 'content', query: 'PLAIN_MATRIX_ONLY' }),
  );
  assert.equal(ptask.state, 'succeeded');
  assert.equal((await invoke('searches.page', { searchId: ptask.searchId })).items.length, 1);
  const mismatch = await app.invoke({
    operation: 'searches.locate',
    searchId: records[0].run.id,
    hit: records[0].hit,
  });
  assert(!mismatch.ok);
  checks.push(
    'all three methods unlocked concurrently: name/content scope excludes siblings; fourth plain FAT12 remains usable',
  );
  await invoke('evidence.closeNative', args);
  assert(
    (await invoke('bitlocker.status', args)).partitions
      .filter((p: any) => p.encrypted)
      .every((p: any) => p.locked),
  );
  for (const record of records) {
    await invoke('bitlocker.select', { ...args, partitionId: record.partitionId });
    const t = await wait(
      await invoke('bitlocker.unlock', {
        ...args,
        partitionId: record.partitionId,
        recoveryPassword: credential(record.seed),
      }),
    );
    assert.equal(t.state, 'succeeded');
    assert.equal(
      (await invoke('searches.locate', { searchId: record.run.id, hit: record.hit })).node.native
        .view.id,
      record.viewId,
    );
  }
  checks.push('release/reopen relocks all methods; re-unlock preserves stable history identities');
  await app.close();
  app = await createApplication({ dataRoot: work, repoRoot: resolve('.') });
  const restarted = await invoke('bitlocker.status', args);
  assert(restarted.partitions.filter((p: any) => p.encrypted).every((p: any) => p.locked));
  for (const record of records) {
    assert((await invoke('searches.page', { searchId: record.run.id })).items.length > 0);
    await invoke('bitlocker.select', { ...args, partitionId: record.partitionId });
    const locked = await app.invoke({
      operation: 'searches.locate',
      searchId: record.run.id,
      hit: record.hit,
    });
    assert(!locked.ok);
    const t = await wait(
      await invoke('bitlocker.unlock', {
        ...args,
        partitionId: record.partitionId,
        recoveryPassword: credential(record.seed),
      }),
    );
    assert.equal(t.state, 'succeeded');
    assert.equal(
      (await invoke('searches.locate', { searchId: record.run.id, hit: record.hit })).node.native
        .view.id,
      record.viewId,
    );
  }
  checks.push(
    'restart: every method locks, offline content history survives, locked locate rejected, stable re-unlock/locate succeeds',
  );
  assert.equal(sha(await readFile(source)), sourceSha256);
  assert.equal(sha(await readFile(join(root, 'fixture/three-bitlocker.img'))), fixture.imageSha256);
  await app.close();
  async function scan(path: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const p = join(path, entry.name);
      if (entry.isDirectory()) await scan(p);
      else {
        const bytes = await readFile(p);
        for (const seed of [1, 2, 3, 4])
          assert(!bytes.includes(Buffer.from(credential(seed))), 'test credential persisted: ' + p);
      }
    }
  }
  await scan(work);
  checks.push('source hashes unchanged; test recovery passwords absent from workspace');
  const report = {
    passed: true,
    version,
    root,
    checks,
    algorithms,
    sourceSha256,
    fixture,
    scope:
      'Synthetic RAW, complete 512-byte-sector NTFS, recovery passwords. No Windows issuance, 4KiB filesystem or container acceptance.',
  };
  await writeFile(
    resolve(`artifacts/bitlocker-${version}-matrix.json`),
    JSON.stringify(report, null, 2),
  );
  console.log(
    JSON.stringify({
      passed: true,
      root,
      checks,
      algorithms: algorithms.map((a) => ({
        algorithm: a.algorithm,
        nativePlaintextSha256: a.nativePlaintextSha256,
        application: a.application,
      })),
    }),
  );
} finally {
  await app.close();
}
