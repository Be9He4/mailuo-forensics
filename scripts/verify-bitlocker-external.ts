/** External RAW/VHDX, native reader export and production app vs independent pybde/pytsk3. */
import assert from 'node:assert/strict';
import { mkdtemp, open, readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join, dirname, resolve, posix } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { createApplication } from '@application';
import { waitFileTask } from './verify-file-operations';
import { externalInput, fileSha } from './external-bitlocker';
const { oracle, credential, version, source, suffix } = await externalInput();
const root = await mkdtemp(join(dirname(source.path), 'external-run-'));
const cliPath = resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe');
const cli = new LovelyCarveSession(cliPath, { cwd: root, timeoutMs: 300_000 });
const checks: string[] = [];
let partitionId = -1;
try {
  const opened = (await cli.request('images open', { path: source.path })) as any;
  assert.equal(opened.sourceFormat.toLowerCase(), source.format);
  assert.equal(String(opened.sizeBytes), oracle.raw.bytes, 'decoded virtual capacity');
  assert.equal(
    String(opened.sectorSize),
    oracle.partition.sectorSize,
    'actual logical disk sector size',
  );
  const partition = opened.partitions.find(
    (p: any) => BigInt(p.startLba) * BigInt(opened.sectorSize) === BigInt(oracle.partition.offset),
  );
  assert(partition, 'independent partition offset');
  partitionId = partition.id;
  const metadata = (await cli.request('bitlocker metadata get', {
    imageId: opened.id,
    partitionId,
  })) as any;
  assert.equal(metadata.encryptionMethod, oracle.partition.encryptionMethod);
  const st = await stat(source.path, { bigint: true }),
    taskId = randomUUID();
  await cli.request('bitlocker jobs create', {
    imageId: opened.id,
    partitionId,
    recoveryPassword: credential,
    taskId,
    expectedFingerprint: {
      size: String(st.size),
      mtimeNs: String(st.mtimeNs),
      device: String(st.dev),
      fileId: String(st.ino),
    },
  });
  for (let n = 0; n < 1200; n++) {
    const t = (await cli.request('tasks get', { taskId })) as any;
    if (t.status === 'success') break;
    assert(['queued', 'running'].includes(t.status), JSON.stringify(t));
    assert(n < 1199, 'unlock deadline');
    await new Promise((r) => setTimeout(r, 50));
  }
  const destination = join(root, 'native-decrypted.img');
  assert.equal(
    String(
      await cli.request('bitlocker export', {
        imageId: opened.id,
        partitionId,
        taskId: randomUUID(),
        destination,
      }),
    ),
    oracle.raw.bytes,
  );
  const output = await open(destination, 'r');
  try {
    if (oracle.ntfs) {
      const full = Buffer.alloc(Number(oracle.ntfs.bytes));
      const read = await output.read(full, 0, full.length, Number(oracle.partition.offset));
      assert.equal(read.bytesRead, full.length);
      assert.equal(
        createHash('sha256').update(full).digest('hex'),
        oracle.ntfs.sha256,
        'complete independent NTFS plaintext',
      );
      checks.push(
        'complete native decrypted NTFS SHA256 matches independent formatter/libbde reference',
      );
    }
    for (const range of oracle.ranges) {
      const buf = Buffer.alloc(range.length);
      assert.equal(
        (
          await output.read(
            buf,
            0,
            buf.length,
            Number(BigInt(oracle.partition.offset) + BigInt(range.offset)),
          )
        ).bytesRead,
        buf.length,
      );
      assert.equal(
        createHash('sha256').update(buf).digest('hex'),
        range.sha256,
        JSON.stringify(range),
      );
    }
  } finally {
    await output.close();
  }
  checks.push(
    'real native recovery unlock; boot/unaligned/deep decrypted bytes match independent pybde',
  );
} finally {
  await cli.close();
}
let app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
const data = (r: any): any => {
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
const invoke = async (operation: string, args: any = {}) =>
  data(await app.invoke({ operation, ...args }));
let evidence: any, saved: any;
try {
  const c = await invoke('cases.create', { name: 'BelkaCTF6 external sample acceptance' });
  evidence = await invoke('evidence.addNative', { caseId: c.id, path: source.path });
  assert.equal(evidence.sourceFingerprint.size, source.bytes);
  const args = { evidenceId: evidence.id };
  assert.equal((await invoke('bitlocker.status', args)).supported, true);
  await invoke('bitlocker.select', { ...args, partitionId });
  const unlock = async (password = credential) =>
    waitFileTask(
      app,
      (await invoke('bitlocker.unlock', { ...args, partitionId, recoveryPassword: password })).id,
    );
  assert.equal(
    (
      await unlock(
        Array(8)
          .fill(credential === Array(8).fill('111111').join('-') ? '222222' : '111111')
          .join('-'),
      )
    ).state,
    'failed',
  );
  const pending = await invoke('bitlocker.unlock', {
    ...args,
    partitionId,
    recoveryPassword: credential,
  });
  await invoke('tasks.cancel', { taskId: pending.id });
  assert.equal((await waitFileTask(app, pending.id)).state, 'cancelled');
  assert.equal((await unlock()).state, 'succeeded');
  for (let n = 0; n < 1200; n++) {
    const p = (await invoke('bitlocker.status', args)).partitions.find(
      (p: any) => p.id === partitionId,
    );
    assert.notEqual(p.indexState, 'failed', JSON.stringify(p));
    if (p.indexState === 'ready') break;
    assert(n < 1199, 'index deadline');
    await new Promise((r) => setTimeout(r, 50));
  }
  const nodes = new Map<string, any>();
  async function walk(path: string, parent: string) {
    let cursor = null;
    do {
      const page = await invoke('files.list', { ...args, path: parent, cursor, pageSize: 100 });
      assert(!page.truncated);
      for (const f of page.items) {
        if (f.name.startsWith('$') || ['System Volume Information', '.', '..'].includes(f.name))
          continue;
        const name = posix.join(path, f.name);
        nodes.set(name, f);
        if (f.kind === 'directory' && !f.deleted) await walk(name, f.path);
      }
      cursor = page.nextCursor;
    } while (cursor);
  }
  await walk('/', '');
  for (const expected of oracle.deletedRecords ?? []) {
    const f = nodes.get(expected.path);
    assert(f, expected.path);
    assert.equal(f.path, `ntfs:part:${partitionId}:${expected.inode}`);
    assert.equal(f.size, expected.size);
    assert.equal(f.deleted, true);
  }
  checks.push(
    `${oracle.deletedRecords?.length ?? 0} deleted MFT records checked independently with pytsk3`,
  );
  for (const [i, expected] of oracle.files.entries()) {
    const f = nodes.get(expected.path);
    assert(f, expected.path);
    assert.equal(f.size, expected.size);
    assert.equal(f.deleted, expected.deleted);
    assert.equal(f.path, `ntfs:part:${partitionId}:${expected.inode}`);
    const preview = await invoke('files.preview', {
      ...args,
      path: f.path,
      offset: expected.preview.offset,
      length: expected.preview.length,
    });
    assert.equal(preview.hex, expected.preview.hex);
    for (const mode of ['hash', 'export']) {
      const destination = join(root, `file-${i}.bin`);
      const t = await waitFileTask(
        app,
        (
          await invoke(`files.${mode}`, {
            ...args,
            path: f.path,
            ...(mode === 'export' ? { destination } : {}),
          })
        ).id,
      );
      assert.equal(t.state, 'succeeded', JSON.stringify(t));
      assert.equal(t.result, expected.sha256);
      assert.equal(t.fileOperation?.result?.node.deleted, expected.deleted);
      assert.equal(t.fileOperation?.context?.node.deleted, expected.deleted);
      if (mode === 'export') {
        assert(t.fileOperation.result.outputVerified);
        assert.equal(await fileSha(destination), expected.sha256);
      }
    }
  }
  checks.push(
    `${oracle.files.length} independent allocated/deleted file paths/inodes, metadata, exact previews, full SHA256 and verified exports`,
  );
  for (const mode of ['name', 'content']) {
    const t = await waitFileTask(
      app,
      (
        await invoke('searches.start', {
          ...args,
          mode,
          query: mode === 'name' ? oracle.search.name : oracle.search.query,
        })
      ).id,
    );
    assert.equal(t.state, 'succeeded', JSON.stringify(t));
    const run = (await invoke('searches.history', args)).find((r: any) => r.id === t.searchId);
    let cursor = null,
      hit: any;
    do {
      const page = await invoke('searches.page', { searchId: run.id, cursor, pageSize: 100 });
      assert(!page.partial, JSON.stringify({ mode, run: run.summary, partial: page.partial }));
      const target = oracle.files.find((f) => f.path === oracle.search.path)!;
      hit ??= page.items.find(
        (h: any) =>
          h.nodeId === `ntfs:part:${partitionId}:${target.inode}` &&
          (mode === 'name' || h.offset === oracle.search.offset),
      );
      cursor = page.nextCursor;
    } while (cursor);
    assert(hit, 'independent expected search hit');
    const located = await invoke('searches.locate', { searchId: run.id, hit: hit.id });
    assert.equal(located.node.native.view.partition.volumeKey, `part:${partitionId}`);
    if (mode === 'content') saved = { run, hit: hit.id, viewId: located.node.native.view.id };
  }
  checks.push('scoped name/content search, independent match offset and locate');
  await invoke('evidence.closeNative', args);
  assert(
    (await invoke('bitlocker.status', args)).partitions.find((p: any) => p.id === partitionId)
      .locked,
  );
  await app.close();
  app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
  assert((await invoke('searches.page', { searchId: saved.run.id })).items.length);
  const persisted: any[] = [];
  for (let page = 0; ; page++) {
    const history = await invoke('files.operations', {
      caseId: evidence.caseId,
      evidenceId: evidence.id,
      page,
      pageSize: 100,
    });
    persisted.push(...history.items);
    if (persisted.length >= history.total) break;
    assert(history.items.length, 'history pagination must advance');
  }
  assert.equal(persisted.length, oracle.files.length * 2);
  for (const record of persisted) {
    const expected = oracle.files.find(
      (f) => record.nodeId === `ntfs:part:${partitionId}:${f.inode}`,
    )!;
    assert(expected);
    assert.equal(record.state, 'succeeded');
    assert.equal(record.sourcePath, source.path);
    assert.equal(record.sourceFingerprint.size, source.bytes);
    assert.equal(
      BigInt(record.context.node.native.view.partition.startLba) *
        BigInt(record.context.node.native.view.partition.sectorSize),
      BigInt(oracle.partition.offset),
    );
    assert.equal(record.result.sha256, expected.sha256);
    assert.equal(record.context.node.deleted, expected.deleted);
    assert.equal(record.result.node.deleted, expected.deleted);
  }
  checks.push(
    'all independent file hashes and deletion metadata persist across application restart',
  );

  await invoke('bitlocker.select', { ...args, partitionId });
  assert(
    !(await app.invoke({ operation: 'searches.locate', searchId: saved.run.id, hit: saved.hit }))
      .ok,
  );
  assert.equal((await unlock()).state, 'succeeded');
  assert.equal(
    (await invoke('searches.locate', { searchId: saved.run.id, hit: saved.hit })).node.native.view
      .id,
    saved.viewId,
  );
  checks.push(
    'wrong recovery and cancellation; release/restart relock; offline history and stable re-unlock locate',
  );
  assert.equal(await fileSha(source.path), source.sha256);
  await app.close();
  async function scan(path: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const p = join(path, entry.name);
      if (entry.isDirectory()) await scan(p);
      else
        assert(
          !(await readFile(p)).includes(Buffer.from(credential)),
          'recovery password persisted in workspace',
        );
    }
  }
  await scan(join(root, 'workspace'));
  checks.push('source SHA256 unchanged and recovery password absent from persisted workspace');
  const report = {
    passed: true,
    version,
    root,
    sampleId: oracle.sampleId,
    source,
    logicalImage: oracle.raw,
    partition: oracle.partition,
    checks,
    independentOracle: 'pybde/libbde and pytsk3; VHDX converted by pyvhdi; no mounted sources',
    scope:
      'Recovery-password sample via selected RAW or standalone VHDX; complete NTFS with the oracle logical sector size',
  };
  await writeFile(
    resolve(`artifacts/bitlocker-${version}-external${suffix}.json`),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
} finally {
  await app.close();
}
