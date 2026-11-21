/** Small synthetic differential with real application, fixed CLI and request observations. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { version as systemVersion } from 'node:os';
import { createApplication } from '@application';
import { observeNativeRequests } from '../tests/lc-request-trace';
import { findFile, waitFileTask } from './verify-file-operations';
import { syntheticFat12 } from './synthetic-fat12';

const cliPath = resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe');
const dllPath = resolve('third-party/LovelyCarve/src-tauri/target/debug/dokan2.dll');
const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const cliSha = sha(await readFile(cliPath));
const dllSha = sha(await readFile(dllPath));
const pinned = JSON.parse(
  (await readFile('artifacts/csv-0.10.0-baseline-hashes.json', 'utf8')).replace(/^\uFEFF/, ''),
) as { Path: string; Hash: string }[];
assert.equal(cliSha, pinned.find((item) => item.Path === cliPath)?.Hash.toLowerCase());
assert.equal(dllSha, pinned.find((item) => item.Path === dllPath)?.Hash.toLowerCase());

const root = await mkdtemp(resolve('.work/lc-core-'));
const sources = join(root, 'sources');
await mkdir(sources);
const directory = join(sources, 'folder');
await mkdir(directory);
const known = Buffer.from('前缀|LC_CORE_NEEDLE|尾部\r\n');
const text = join(directory, 'oracle.txt');
await writeFile(text, known);
const image = syntheticFat12([Buffer.from('LC_CORE_RAW_ORACLE')]);
const raw = join(sources, 'oracle.img');
const mutable = join(sources, 'mutable.img');
await writeFile(raw, image);
await writeFile(mutable, image);
const timestamps = await Promise.all([text, raw].map((path) => stat(path, { bigint: true })));

const trace = observeNativeRequests();
const app = await createApplication({
  dataRoot: join(root, 'workspace'),
  repoRoot: resolve('.'),
  cliPath,
});
function invoke(operation: string, args: Record<string, unknown> = {}) {
  return trace.run(operation, () => app.invoke({ operation, ...args }));
}
async function call(operation: string, args: Record<string, unknown> = {}) {
  const result = await invoke(operation, args);
  assert(result.ok, result.ok ? '' : `${result.error.code}: ${result.error.message}`);
  return result.data as any;
}
async function completed(operation: string, args: Record<string, unknown>) {
  const task = await call(operation, args);
  return waitFileTask(app, task.id);
}
const checks: string[] = [];
try {
  const caseId = (await call('cases.create', { name: 'SYNTHETIC LC CORE' })).id;
  const other = (await call('cases.create', { name: 'SYNTHETIC LC CORE ISOLATION' })).id;
  const e = await call('evidence.addNative', { caseId, path: directory });
  const disk = await call('evidence.addNative', { caseId, path: raw });
  const changed = await call('evidence.addNative', { caseId: other, path: mutable });
  const file = await trace.run('files.list', () => findFile(app, e.id, 'oracle.txt'));
  const diskFile = await trace.run('files.list', () => findFile(app, disk.id, 'KNOWN.TXT'));
  const args = { evidenceId: e.id, path: file.path };
  const view = await call('files.preview', { ...args, offset: '3', length: 14 });
  assert.equal(view.hex, known.subarray(3, 17).toString('hex'));
  assert.equal(view.native.evidenceId, e.id);
  const rawView = await call('files.preview', { evidenceId: disk.id, path: diskFile.path });
  assert.equal(Buffer.from(rawView.hex, 'hex').toString(), 'LC_CORE_RAW_ORACLE');
  assert(!(await invoke('files.preview', { ...args, evidenceId: changed.id })).ok);
  assert(!(await invoke('files.preview', { ...args, offset: '18446744073709551616' })).ok);
  checks.push(
    'directory and FAT12 browse, byte-range oracle, native attribution, node and offset rejection',
  );

  const query = 'LC_CORE_NEEDLE';
  const search = await completed('searches.start', {
    evidenceId: e.id,
    mode: 'content',
    query,
    encoding: 'UTF-8',
  });
  assert.equal(search.state, 'succeeded', search.error);
  const hits = await call('searches.page', { searchId: search.id, pageSize: 1 });
  assert.equal(hits.items.length, 1);
  assert.equal(hits.items[0].offset, String(known.indexOf(query)));
  const hit = await call('searches.locate', { searchId: search.id, hit: hits.items[0].id });
  assert.equal(hit.matchOffset, hits.items[0].offset);
  assert.equal(hit.node.path, file.path);
  checks.push('real content search, UTF-8 byte offset, bounded page and locate');

  const hashed = await completed('files.hash', args);
  assert.equal(hashed.state, 'succeeded', hashed.error);
  assert.equal(hashed.result, sha(known));
  for (const scope of ['source-file', 'logical-disk']) {
    const task = await completed('evidence.hash', { evidenceId: disk.id, scope });
    assert.equal(task.state, 'succeeded', task.error);
    assert.equal(task.result, sha(image));
    assert.equal(task.evidenceOperation?.scope, scope);
  }
  const destination = join(root, 'export.bin');
  const exported = await completed('files.export', { ...args, destination });
  assert.equal(exported.state, 'succeeded', exported.error);
  assert.equal(exported.fileOperation?.result?.outputVerified, true);
  assert.deepEqual(await readFile(destination), known);
  assert.equal((await completed('files.export', { ...args, destination })).state, 'failed');
  assert.deepEqual(await readFile(destination), known);
  const forbidden = join(directory, 'forbidden.bin');
  assert.equal(
    (await completed('files.export', { ...args, destination: forbidden })).state,
    'failed',
  );
  await assert.rejects(stat(forbidden), { code: 'ENOENT' });
  checks.push(
    'three hash scopes, verified file export, conflict and registered-source output boundary',
  );

  await call('files.list', { evidenceId: changed.id });
  await call('evidence.closeNative', { evidenceId: changed.id });
  const replacement = Buffer.from(image);
  replacement[1000] ^= 1;
  await writeFile(mutable, replacement);
  const changedTime = new Date((await stat(mutable)).mtimeMs + 2000);
  await utimes(mutable, changedTime, changedTime);
  const reopen = await invoke('files.list', { evidenceId: changed.id });
  assert(!reopen.ok && reopen.error.code === 'SOURCE_CHANGED');
  const workspace = await call('workspace.get');
  assert.deepEqual(
    workspace.evidence.find((item: any) => item.id === changed.id).sourceFingerprint,
    changed.sourceFingerprint,
  );
  assert.equal(sha(await readFile(text)), sha(known));
  assert.equal(sha(await readFile(raw)), sha(image));
  assert.deepEqual(
    (await Promise.all([text, raw].map((path) => stat(path, { bigint: true })))).map(
      (file) => file.mtimeNs,
    ),
    timestamps.map((file) => file.mtimeNs),
  );
  checks.push(
    'same-size owned negative fixture rejected on reopen; original fingerprint and positive samples retained',
  );
} catch (error) {
  await writeFile(join(root, 'trace-failure.json'), JSON.stringify(trace.records, null, 2));
  throw error;
} finally {
  await app.close();
  trace.restore();
}
assert.equal(sha(await readFile(cliPath)), cliSha);
assert.equal(sha(await readFile(dllPath)), dllSha);
for (const command of [
  'images open',
  'files list',
  'files read',
  'searches jobs create',
  'files jobs create',
  'images hash-jobs create',
]) {
  assert(
    trace.records.some((record) => record.command === command && record.resolved),
    `No successful request for ${command}`,
  );
}
const traceCounts = new Map<string, (typeof trace.records)[number] & { count: number }>();
for (const row of trace.records) {
  const key = JSON.stringify(row);
  const previous = traceCounts.get(key);
  if (previous) previous.count++;
  else traceCounts.set(key, { ...row, count: 1 });
}
const result = {
  format: 'scenario-receipt-v1',
  passed: true,
  kind: 'synthetic-core-native',
  scenarios: [
    {
      id: 'P0-02-LC-CORE',
      sampleSha256: sha(Buffer.concat([known, image])),
      environment: {
        platform: process.platform,
        architecture: process.arch,
        system: systemVersion(),
        mode: 'synthetic-real-cli',
      },
      target: { kind: 'baseline', id: 'lovelycarve-cli', sha256: cliSha },
      passed: true,
    },
  ],
  inputs: [
    { path: 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe', sha256: cliSha },
    { path: 'third-party/LovelyCarve/src-tauri/target/debug/dokan2.dll', sha256: dllSha },
  ],
  checks,
  trace: [...traceCounts.values()],
  newCollectionExecuted: false,
};
await writeFile('artifacts/p0-02-lc-core.json', JSON.stringify(result, null, 2));
console.log(
  JSON.stringify({
    passed: true,
    checks: checks.length,
    observedCommands: new Set(trace.records.map((row) => row.command)).size,
  }),
);
