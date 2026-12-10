import { applicationInputs } from './architecture-inputs';
/** Exercise disk admission through normal app operations using only owned Windows fixtures. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, open, readFile, unlink, writeFile } from 'node:fs/promises';
import { release } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplication } from '@application';
import { SourceDiskAdapter } from '@adapters/source-disk';
import type {
  AppRequest,
  CaseRecord,
  EvidenceRecord,
  SearchPage,
  TaskRecord,
  Workspace,
} from '@contracts';
import { syntheticFat12 } from './synthetic-fat12';
import { findFile, waitFileTask } from './verify-file-operations';

assert.equal(process.platform, 'win32');
const root = await mkdtemp(resolve('.work/sequential-reads-'));
const paths = [join(root, 'one.img'), join(root, 'two.img')];
const source = join(root, 'sqlite-source');
const cli = 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe';
const pinned = 'artifacts/csv-0.10.0-baseline-hashes.json';
const options = {
  dataRoot: join(root, 'workspace'),
  repoRoot: resolve('.'),
  cliPath: resolve(cli),
};
const size = 2 * 1024 ** 3;
const marker = 'SEQUENTIAL_READ_ORACLE';
const image = syntheticFat12([Buffer.from(marker)]);
const digest = async (path: string) => {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
};
const inputs = await Promise.all(
  [
    cli,
    pinned,
    ...applicationInputs,
    'packages/adapters/src/source-disk.ts',
    'packages/modules/tasks/src/sequential-reads.ts',
    'packages/modules/tasks/src/service.ts',
    'scripts/synthetic-fat12.ts',
    'scripts/verify-file-operations.ts',
    'scripts/verify-sequential-reads.ts',
    'tests/sequential-reads.test.ts',
  ].map(async (path) => ({ path, sha256: await digest(path) })),
);
const pins = JSON.parse((await readFile(pinned, 'utf8')).replace(/^\uFEFF/, '')) as {
  Path: string;
  Hash: string;
}[];
assert.equal(inputs[0].sha256, pins.find((pin) => pin.Path === resolve(cli))?.Hash.toLowerCase());

delete process.env.MAILUO_SEQUENTIAL_READ_LIMIT;
let app = await createApplication(options);
async function call<T>(request: AppRequest): Promise<T> {
  const response = await app.invoke(request);
  assert(response.ok, response.ok ? '' : JSON.stringify(response.error));
  return response.data as T;
}
async function expectBusy(request: AppRequest, code = 'DISK_READ_BUSY') {
  const response = await app.invoke(request);
  assert(!response.ok);
  assert.equal(response.error.code, code);
  if (code === 'DISK_READ_BUSY') assert.match(response.error.message, /检材磁盘已达到/);
}
const hash = (evidenceId: string) =>
  call<TaskRecord>({ operation: 'evidence.hash', evidenceId, scope: 'source-file' });
async function advancing(ids: string[]) {
  const deadline = performance.now() + 10_000;
  while (performance.now() < deadline) {
    const workspace = await call<Workspace>({ operation: 'workspace.get' });
    const tasks = ids.map((id) => workspace.tasks.find((task) => task.id === id));
    for (const task of tasks) assert(task && ['queued', 'running'].includes(task.state));
    if (tasks.every((task) => BigInt(task!.progress) > 0n))
      return tasks.map((task) => task!.progress);
    await delay(5);
  }
  throw new Error('Owned tasks did not start reading');
}

let configuredProgress: string[];
let fixtureSha256: string;
try {
  for (const path of paths) {
    const handle = await open(path, 'wx');
    try {
      await handle.writeFile(image);
      await handle.truncate(size);
    } finally {
      await handle.close();
    }
  }
  await mkdir(source);
  const database = join(source, 'known.sqlite');
  const db = new DatabaseSync(database);
  try {
    db.exec(
      "PRAGMA secure_delete=OFF; CREATE TABLE items (id INTEGER PRIMARY KEY, note TEXT); INSERT INTO items VALUES(1,'kept'), (2,'removed'); DELETE FROM items WHERE id=2;",
    );
  } finally {
    db.close();
  }
  const dbSha = await digest(database);
  fixtureSha256 = createHash('sha256')
    .update(image)
    .update(String(size))
    .update(dbSha)
    .digest('hex');
  const disk = new SourceDiskAdapter();
  const observed = await Promise.all([...paths, source].map((path) => disk.identify(path)));
  assert(observed[0] && observed.every((identity) => identity === observed[0]));
  const records = [];
  for (const path of [...paths, source]) {
    const c = await call<CaseRecord>({
      operation: 'cases.create',
      name: 'SYNTHETIC DISK ADMISSION',
    });
    records.push(
      await call<EvidenceRecord>({ operation: 'evidence.addNative', caseId: c.id, path }),
    );
  }
  const [a, b, sql] = records;
  assert(a.sourceFingerprint && b.sourceFingerprint);
  assert.notEqual(a.sourceFingerprint.fileId, b.sourceFingerprint.fileId);
  const sqliteFile = await findFile(app, sql.id, 'known.sqlite');
  assert(sqliteFile);
  const recover = {
    operation: 'files.sqliteRecovery',
    evidenceId: sql.id,
    path: sqliteFile.path,
  } as const;
  const scan = {
    operation: 'searches.start',
    evidenceId: b.id,
    mode: 'content',
    query: marker,
    encoding: 'UTF-8',
  } as const;
  const first = await hash(a.id);
  await advancing([first.id]);
  await expectBusy(
    { operation: 'evidence.hash', evidenceId: a.id, scope: 'source-file' },
    'FILE_TASK_BUSY',
  );
  for (const scope of ['source-file', 'logical-disk'] as const) {
    const queued = await call<TaskRecord>({ operation: 'evidence.hash', evidenceId: b.id, scope });
    assert.equal(queued.state, 'queued');
    assert.equal(
      (await call<TaskRecord>({ operation: 'tasks.cancel', taskId: queued.id })).state,
      'cancelled',
    );
  }
  const search = await call<TaskRecord>(scan);
  assert.equal(search.state, 'queued');
  await expectBusy(recover);
  const close = await call<TaskRecord>({ operation: 'cases.close', caseId: a.caseId });
  assert.equal((await waitFileTask(app, close.id)).state, 'succeeded');
  const stopped = await waitFileTask(app, first.id);
  assert.equal(stopped.state, 'cancelled');
  assert.equal(stopped.result, undefined);

  assert.equal((await waitFileTask(app, search.id)).state, 'succeeded');
  const page = await call<SearchPage>({
    operation: 'searches.page',
    searchId: search.id,
    cursor: null,
    pageSize: 50,
  });
  assert(!page.partial && page.items.some((hit) => hit.name.toLowerCase() === 'known.txt'));
  const recovered = await call<{ kind: string; readBasis: string }>(recover);
  assert.equal(recovered.kind, 'recovery');
  assert.equal(recovered.readBasis, 'native-recovery-read');
  assert.equal(await digest(database), dbSha);

  await app.close();
  process.env.MAILUO_SEQUENTIAL_READ_LIMIT = '2';
  app = await createApplication(options);
  const [left, right] = await Promise.all([hash(a.id), hash(b.id)]);
  configuredProgress = await advancing([left.id, right.id]);
  await expectBusy(recover);
  for (const task of [left, right]) {
    await call({ operation: 'tasks.cancel', taskId: task.id });
    assert.equal((await waitFileTask(app, task.id)).state, 'cancelled');
  }
} finally {
  await app.close();
  for (const path of paths)
    await unlink(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
}
for (const input of inputs) assert.equal(await digest(input.path), input.sha256);
const environment = {
  platform: process.platform,
  build: release(),
  node: process.version,
  mode: 'fixed-cli-owned-local-ntfs-same-disk',
};
const target = {
  kind: 'baseline',
  id: 'mailuo-application-sequential-reads',
  sha256: createHash('sha256').update(JSON.stringify(inputs)).digest('hex'),
};
const result = {
  format: 'scenario-receipt-v1',
  kind: 'sequential-source-read-admission',
  passed: true,
  inputs,
  scenarios: ['ADMISSION', 'CONFIGURED-LIMIT'].map((name) => ({
    id: `P0-09-SAME-DISK-${name}`,
    sampleSha256: fixtureSha256,
    environment,
    target,
    passed: true,
  })),
  blockedOperations: ['source-file hash', 'logical-disk hash', 'content scan', 'SQLite recovery'],
  caseCloseCancelledAndReleased: true,
  contentScanAndSqliteRecoverySucceededAfterRelease: true,
  configuredProgress,
};
const output = join(root, 'sequential-reads-receipt.json');
await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ passed: true, configuredProgress, output }));
