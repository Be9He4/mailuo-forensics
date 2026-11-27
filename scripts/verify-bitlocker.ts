/** Real CLI + production application, independent full NTFS ciphertext fixture. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, cp, readdir, stat, utimes } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createApplication } from '@application';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { syntheticFat12 } from './synthetic-fat12';

const version = JSON.parse(await readFile(resolve('package.json'), 'utf8')).version as string;
const root = await mkdtemp(join(tmpdir(), 'mailuo-bitlocker-050-'));
execFileSync('python', [resolve('scripts/synthetic-bitlocker.py'), join(root, 'fixture')]);
const input = await readFile(join(root, 'fixture/two-bitlocker.img'));
const fat = syntheticFat12([Buffer.from('PLAIN_ONLY_050')]).subarray(2048 * 512);
const start = input.length / 512 + 2048,
  mixed = Buffer.alloc((start + fat.length / 512) * 512);
input.copy(mixed);
mixed[478 + 4] = 1;
mixed.writeUInt32LE(start, 478 + 8);
mixed.writeUInt32LE(fat.length / 512, 478 + 12);
fat.copy(mixed, start * 512);
const source = join(root, 'mixed.img');
await writeFile(source, mixed);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const before = sha(mixed),
  cli = resolve(process.env.MAILUO_LC_CLI ?? 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe');
const work = join(root, 'workspace');
let app = await createApplication({ dataRoot: work, repoRoot: resolve('.') });
const data = (r: any): any => {
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
const call = async (operation: string, args: any = {}) =>
  data(await app.invoke({ operation, ...args }));
async function terminal(t: any) {
  for (let i = 0; i < 1000; i++) {
    const value = (await call('workspace.get')).tasks.find((x: any) => x.id === t.id);
    if (!['running', 'cancelling'].includes(value.state)) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('task deadline exceeded');
}
const checks: string[] = [];
let saved: any, e: any;
try {
  const c = await call('cases.create', { name: 'BitLocker complete synthetic NTFS' });
  e = await call('evidence.addNative', { caseId: c.id, path: source });
  const args = { evidenceId: e.id };
  const initial = await call('bitlocker.status', args);
  assert(initial.isBitlocker && initial.supported && initial.partitions.length === 3);
  const encrypted = initial.partitions.filter((p: any) => p.encrypted),
    plain = initial.partitions.find((p: any) => !p.encrypted);
  const originalImageId = (await call('files.list', { ...args, path: '' })).engine.opened.id;
  assert.equal(encrypted.length, 2);
  assert(encrypted.every((p: any) => p.locked));
  assert(initial.partitions.every((p: any) => typeof p.startLba === 'string'));
  await call('bitlocker.select', { ...args, partitionId: encrypted[0].id });
  const invalid = await app.invoke({
    operation: 'bitlocker.unlock',
    ...args,
    partitionId: encrypted[0].id,
    recoveryPassword: '000001-'.repeat(7) + '000001',
  });
  if (invalid.ok) assert.equal((await terminal(invalid.data)).state, 'failed');
  const wrong = await terminal(
    await call('bitlocker.unlock', {
      ...args,
      partitionId: encrypted[0].id,
      recoveryPassword: Array(8).fill('333333').join('-'),
    }),
  );
  assert.equal(wrong.state, 'failed');
  assert(
    (await call('bitlocker.status', args)).partitions.find((p: any) => p.id === encrypted[0].id)
      .locked,
  );
  checks.push(
    'public metadata, decimal geometry, invalid and wrong recovery passwords, session retained',
  );
  const cancelled = await call('bitlocker.unlock', {
    ...args,
    partitionId: encrypted[0].id,
    recoveryPassword: Array(8).fill('111111').join('-'),
  });
  await call('tasks.cancel', { taskId: cancelled.id });
  assert.equal((await terminal(cancelled)).state, 'cancelled');
  checks.push('native acknowledged cancellation leaves partition locked');
  const success = await terminal(
    await call('bitlocker.unlock', {
      ...args,
      partitionId: encrypted[0].id,
      recoveryPassword: Array(8).fill('111111').join('-'),
    }),
  );
  assert.equal(success.state, 'succeeded', JSON.stringify(success));
  assert.equal(success.total, undefined);
  assert.equal(success.bitlockerResult.selectedVolume, encrypted[0].volumeKey);
  let listing = await call('files.list', { ...args, path: '' });
  let file = listing.items.find((f: any) => f.name === 'file-with-12345');
  assert(file, JSON.stringify(listing));
  const preview = await call('files.preview', { ...args, path: file.path, offset: '1', length: 3 });
  assert.equal(preview.hex, Buffer.from('234').toString('hex'));
  assert.equal(preview.native.view.kind, 'bitlocker-unlocked');
  assert.equal(preview.native.imageId, originalImageId);
  const view = preview.native.view;
  const hash = await terminal(await call('files.hash', { ...args, path: file.path }));
  assert.equal(hash.state, 'succeeded');
  assert.equal(hash.result, sha(Buffer.from('12345')));
  const destination = join(root, 'exported.bin');
  const exported = await terminal(
    await call('files.export', { ...args, path: file.path, destination }),
  );
  assert.equal(exported.state, 'succeeded', JSON.stringify(exported));
  assert.equal((await readFile(destination)).toString(), '12345');
  assert(exported.fileOperation.result.outputVerified);
  checks.push('full NTFS browsing, nonaligned read, provenance, SHA256 and verified export');
  for (const mode of ['name', 'content']) {
    const task = await terminal(
      await call('searches.start', {
        ...args,
        mode,
        query: mode === 'name' ? 'file-with-12345' : '12345',
        encoding: 'UTF-8',
      }),
    );
    assert.equal(task.state, 'succeeded', JSON.stringify(task));
    const run = (await call('searches.history', args)).find((r: any) => r.id === task.searchId);
    assert.equal(run.volumeKey, encrypted[0].volumeKey);
    assert.equal(run.view.id, view.id);
    const page = await call('searches.page', { searchId: run.id });
    assert(page.items.length > 0 && !page.partial);
    assert(page.items.every((x: any) => x.nodeId.includes(`${encrypted[0].volumeKey}:`)));
    const located = await call('searches.locate', { searchId: run.id, hit: page.items[0].id });
    assert.equal(located.node.native.view.id, view.id);
    if (mode === 'content') saved = { run, hit: page.items[0].id, view };
  }
  checks.push('native partition-scoped name/content search and byte-verified locate');
  await call('bitlocker.select', { ...args, partitionId: encrypted[1].id });
  const denied = await app.invoke({
    operation: 'searches.locate',
    searchId: saved.run.id,
    hit: saved.hit,
  });
  assert(!denied.ok && denied.error.code === 'BITLOCKER_VIEW_REQUIRED');
  const second = await terminal(
    await call('bitlocker.unlock', {
      ...args,
      partitionId: encrypted[1].id,
      recoveryPassword: Array(8).fill('222222').join('-'),
    }),
  );
  assert.equal(second.state, 'succeeded', JSON.stringify(second));
  const status = await call('bitlocker.status', args);
  assert(status.partitions.filter((p: any) => p.encrypted).every((p: any) => !p.locked));
  for (const mode of ['name', 'content']) {
    const scoped = await terminal(
      await call('searches.start', {
        ...args,
        mode,
        query: mode === 'name' ? 'file-with-12345' : '12345',
      }),
    );
    assert.equal(scoped.state, 'succeeded', JSON.stringify(scoped));
    const scopedRun = (await call('searches.history', args)).find(
      (r: any) => r.id === scoped.searchId,
    );
    assert.equal(scopedRun.volumeKey, encrypted[1].volumeKey);
    assert.notEqual(scopedRun.view.id, saved.view.id);
    const scopedPage = await call('searches.page', { searchId: scoped.searchId });
    assert(
      scopedPage.items.length > 0 &&
        scopedPage.items.every((x: any) => x.nodeId.includes(`${encrypted[1].volumeKey}:`)),
    );
  }
  checks.push(
    'with both encrypted volumes unlocked, name/content searches return only the selected second partition',
  );
  await call('bitlocker.select', { ...args, partitionId: plain.id });
  const ptask = await terminal(
    await call('searches.start', { ...args, mode: 'content', query: 'PLAIN_ONLY_050' }),
  );
  assert.equal(ptask.state, 'succeeded', JSON.stringify(ptask));
  const ppage = await call('searches.page', { searchId: ptask.searchId });
  assert.equal(ppage.items.length, 1);
  checks.push(
    'two independent recovery secrets, mixed FAT12 scope, cross-partition history rejection',
  );
  await app.close();
  app = await createApplication({ dataRoot: work, repoRoot: resolve('.') });
  assert(
    (await call('bitlocker.status', args)).partitions
      .filter((p: any) => p.encrypted)
      .every((p: any) => p.locked),
  );
  assert((await call('searches.page', { searchId: saved.run.id })).items.length > 0);
  await call('bitlocker.select', { ...args, partitionId: encrypted[0].id });
  const lockedListing = await app.invoke({ operation: 'files.list', ...args, path: '' });
  assert(!lockedListing.ok && lockedListing.error.code === 'BITLOCKER_VIEW_REQUIRED');
  const locked = await app.invoke({
    operation: 'searches.locate',
    searchId: saved.run.id,
    hit: saved.hit,
  });
  assert(!locked.ok);
  const reopened = await terminal(
    await call('bitlocker.unlock', {
      ...args,
      partitionId: encrypted[0].id,
      recoveryPassword: Array(8).fill('111111').join('-'),
    }),
  );
  assert.equal(reopened.state, 'succeeded', JSON.stringify(reopened));
  const relocated = await call('searches.locate', { searchId: saved.run.id, hit: saved.hit });
  assert.equal(relocated.node.native.view.id, saved.view.id);
  assert.equal(sha(await readFile(source)), before);
  checks.push(
    'restart relocks, offline content history, stable identity after re-unlock, immutable ciphertext',
  );

  const damaged = await call('evidence.addNative', {
    caseId: c.id,
    path: join(root, 'fixture/damaged-ntfs.img'),
  });
  const badArgs = { evidenceId: damaged.id };
  const badPartition = (await call('bitlocker.status', badArgs)).partitions[0];
  await call('bitlocker.select', { ...badArgs, partitionId: badPartition.id });
  const decryptedBad = await terminal(
    await call('bitlocker.unlock', {
      ...badArgs,
      partitionId: badPartition.id,
      recoveryPassword: Array(8).fill('111111').join('-'),
    }),
  );
  assert.equal(decryptedBad.state, 'succeeded', JSON.stringify(decryptedBad));
  let badStatus: any;
  for (let i = 0; i < 100; i++) {
    badStatus = (await call('bitlocker.status', badArgs)).partitions[0];
    if (badStatus.indexState === 'failed') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert(!badStatus.locked && badStatus.indexState === 'failed', JSON.stringify(badStatus));
  const badListing = await app.invoke({ operation: 'files.list', ...badArgs, path: '' });
  assert(!badListing.ok, JSON.stringify(badListing));
  assert(
    !(await call('bitlocker.status', badArgs)).partitions[0].locked,
    'filesystem error must preserve the successful unlock',
  );
  checks.push(
    'valid recovery decryption and damaged NTFS/index failure remain distinct; listing cannot pretend empty success',
  );
  // Source changes preserve the persisted baseline.
  await call('evidence.closeNative', args);
  const st = await stat(source);
  await utimes(source, st.atime, new Date(st.mtimeMs + 10000));
  const changed = await app.invoke({ operation: 'bitlocker.status', ...args });
  assert(!changed.ok && changed.error.code === 'SOURCE_CHANGED');
  checks.push('SOURCE_CHANGED without replacing baseline');
  await app.close();
  async function files(path: string): Promise<string[]> {
    const out: string[] = [];
    for (const e of await readdir(path, { withFileTypes: true })) {
      const p = join(path, e.name);
      out.push(...(e.isDirectory() ? await files(p) : [p]));
    }
    return out;
  }
  const secrets = [1, 2, 3].map((n) =>
    Array(8)
      .fill(String(n * 111111))
      .join('-'),
  );
  for (const f of await files(work)) {
    const bytes = await readFile(f);
    for (const secret of secrets)
      assert(!bytes.includes(Buffer.from(secret)), `credential persisted: ${f}`);
  }
  checks.push('workspace credential persistence scan');
  const report = {
    passed: true,
    checks,
    sourceSha256: before,
    root,
    fixture: JSON.parse(await readFile(join(root, 'fixture/oracle.json'), 'utf8')),
  };
  await writeFile(
    resolve(`artifacts/bitlocker-${version}-verification.json`),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
} finally {
  await app.close();
}
