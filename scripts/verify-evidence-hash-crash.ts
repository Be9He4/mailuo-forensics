/** Process-exit tests at physical read and committed logical-hash boundaries. */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, writeFileSync } from 'node:fs';
import { mkdtemp, open, readFile, unlink, writeFile } from 'node:fs/promises';
import { release } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright';
import { createApplication, type Application } from '@application';
import { SourceHashAdapter } from '@adapters/source-hash';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import type {
  AppRequest,
  CaseRecord,
  DeliveryInfo,
  DeliveryPage,
  EvidenceHashRecord,
  EvidenceOperationPage,
  EvidenceRecord,
  TaskRecord,
  Workspace,
} from '@contracts';
import { syntheticFat12 } from './synthetic-fat12';
import { waitFileTask } from './verify-file-operations';

const cli = 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe';
const pinPath = 'artifacts/csv-0.10.0-baseline-hashes.json';
const runner = 'scripts/verify-evidence-hash-crash.ts';
const options = (dataRoot: string) => ({ dataRoot, repoRoot: resolve('.'), cliPath: resolve(cli) });
async function call<T>(app: Application, request: AppRequest): Promise<T> {
  const response = await app.invoke(request);
  assert(response.ok, response.ok ? '' : JSON.stringify(response.error));
  return response.data as T;
}
async function sha(path: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

if (process.argv[2] === '--child') {
  const [, , , phase, dataRoot, evidenceId, control] = process.argv;
  if (phase === 'read') {
    const physical = SourceHashAdapter.prototype.hash;
    SourceHashAdapter.prototype.hash = async function (record, signal, progress) {
      const release = once(process, 'message');
      process.send!({ phase: 'admitted' });
      await release;
      return physical.call(this, record, signal, (bytes, total, stage) => {
        progress(bytes, total, stage);
        if (BigInt(bytes) > 0n) {
          writeFileSync(control, JSON.stringify({ bytes }), { flag: 'wx' });
          process.exit(71);
        }
      });
    };
  } else {
    assert.equal(phase, 'committed');
    SqliteWorkspaceRepository.prototype.clearPendingEvidenceHash = function (id) {
      writeFileSync(control, JSON.stringify({ id }), { flag: 'wx' });
      process.exit(72);
    };
  }
  const app = await createApplication(options(dataRoot));
  const task = await call<TaskRecord>(app, {
    operation: 'evidence.hash',
    evidenceId,
    scope: phase === 'read' ? 'source-file' : 'logical-disk',
  });
  throw new Error(
    `Child reached unexpected terminal state: ${(await waitFileTask(app, task.id)).state}`,
  );
}

assert.equal(process.platform, 'win32');
const root = await mkdtemp(resolve('.work/evidence-hash-crash-'));
const dataRoot = join(root, 'workspace');
const journalPath = join(dataRoot, 'pending-evidence-hashes.sqlite');
const dbPath = join(dataRoot, 'workspace.sqlite');
const rendererPath = 'dist/renderer/index.html';
const renderer = await readFile(rendererPath, 'utf8');
const entries = [...renderer.matchAll(/(?:href|src)="(?:\.\/|\/)?(assets\/[^" ]+)"/g)].map(
  (match) => `dist/renderer/${match[1]}`,
);
assert(entries.some((path) => path.endsWith('.js')));
const inputs = await Promise.all(
  [
    cli,
    pinPath,
    runner,
    'scripts/synthetic-fat12.ts',
    'scripts/verify-file-operations.ts',
    'packages/application/src/index.ts',
    'packages/adapters/src/evidence-hash-journal.ts',
    'packages/adapters/src/sqlite.ts',
    'packages/modules/evidence/src/evidence-hash.ts',
    'packages/modules/tasks/src/service.ts',
    'packages/contracts/src/index.ts',
    'dist/main.cjs',
    'dist/preload.cjs',
    rendererPath,
    ...entries,
  ].map(async (path) => ({ path, sha256: await sha(path) })),
);
const pins = JSON.parse((await readFile(pinPath, 'utf8')).replace(/^\uFEFF/, '')) as {
  Path: string;
  Hash: string;
}[];
assert.equal(inputs[0].sha256, pins.find((pin) => pin.Path === resolve(cli))?.Hash.toLowerCase());
const raw = syntheticFat12([Buffer.from('EVIDENCE_HASH_CRASH_ORACLE\n')]);
const small = join(root, 'small.img');
const large = join(root, 'large.img');
await writeFile(small, raw, { flag: 'wx' });
const handle = await open(large, 'wx');
try {
  await handle.writeFile(raw);
  await handle.truncate(2 * 1024 ** 3);
} finally {
  await handle.close();
}
const expected = { physical: await sha(large), logical: await sha(small) };

function readOnly<T>(path: string, read: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}
function pending() {
  return readOnly(journalPath, (db) => db.prepare('SELECT id,owner FROM pending_hashes').all());
}
function historyText(id: string) {
  return readOnly(
    dbPath,
    (db) => db.prepare('SELECT record FROM evidence_operations WHERE id=?').get(id)?.record,
  );
}
async function crash(
  phase: 'read' | 'committed',
  evidenceId: string,
  whileAdmitted?: (pid: number) => Promise<void>,
) {
  const control = join(root, `${phase}.json`);
  const child = fork(resolve(runner), ['--child', phase, dataRoot, evidenceId, control], {
    execArgv: ['--import', 'tsx'],
  });
  const exited = once(child, 'exit');
  const deadline = AbortSignal.timeout(45_000);
  try {
    if (whileAdmitted) {
      const [message] = await once(child, 'message', { signal: deadline });
      assert.deepEqual(message, { phase: 'admitted' });
      assert(child.pid);
      await whileAdmitted(child.pid);
      child.send('continue');
    }
    const [code, signal] = await Promise.race([
      exited,
      once(deadline, 'abort').then(() => {
        throw new Error('Owned child timed out');
      }),
    ]);
    assert.equal(signal, null);
    assert.equal(code, phase === 'read' ? 71 : 72);
    return JSON.parse(await readFile(control, 'utf8')) as { id?: string; bytes?: string };
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  }
}

let app = await createApplication(options(dataRoot));
let electronVersion: string | undefined;
try {
  const c = await call<CaseRecord>(app, {
    operation: 'cases.create',
    name: 'SYNTHETIC HASH RESTART',
  });
  const a = await call<EvidenceRecord>(app, {
    operation: 'evidence.addNative',
    caseId: c.id,
    path: large,
  });
  const b = await call<EvidenceRecord>(app, {
    operation: 'evidence.addNative',
    caseId: c.id,
    path: small,
  });
  const seed = await call<TaskRecord>(app, {
    operation: 'evidence.hash',
    evidenceId: b.id,
    scope: 'source-file',
  });
  assert.equal((await waitFileTask(app, seed.id)).result, expected.logical);
  const original = historyText(seed.id);
  assert.equal(typeof original, 'string');
  await app.close();

  let interrupted = '';
  const read = await crash('read', a.id, async (pid) => {
    const [row, ...remaining] = pending();
    assert.equal(remaining.length, 0);
    assert.equal(row.owner, pid);
    interrupted = String(row.id);
    const observer = await createApplication(options(dataRoot));
    try {
      assert.equal(
        (
          await call<EvidenceOperationPage>(observer, {
            operation: 'evidence.operations',
            evidenceId: a.id,
            page: 0,
            pageSize: 20,
          })
        ).total,
        0,
      );
      assert.equal(pending().length, 1);
    } finally {
      await observer.close();
    }
  });
  assert(read.bytes && BigInt(read.bytes) > 0n);
  assert.equal(historyText(interrupted), undefined);
  app = await createApplication(options(dataRoot));
  const stopped = (await call<Workspace>(app, { operation: 'workspace.get' })).tasks.find(
    (row) => row.id === interrupted,
  );
  assert.equal(stopped?.state, 'interrupted');
  assert.equal(stopped.evidenceOperation?.scope, 'source-file');
  assert.equal(stopped.evidenceOperation?.result.bytes, undefined);
  assert.equal(stopped.evidenceOperation?.result.sha256, undefined);
  assert.equal(stopped.evidenceOperation?.result.errorCode, 'TASK_INTERRUPTED');
  assert.equal(pending().length, 0);
  const recoveredText = historyText(interrupted);
  assert.equal(typeof recoveredText, 'string');
  const snapshot = await call<DeliveryInfo>(app, { operation: 'delivery.prepare', caseId: c.id });
  const page = await call<DeliveryPage>(app, {
    operation: 'delivery.page',
    caseId: c.id,
    snapshotId: snapshot.snapshotId,
    section: 'physicalHashes',
    page: 0,
    pageSize: 20,
  });
  const summary = page.items.find((entry) => entry.reference.id === interrupted);
  assert.equal(summary?.state, 'interrupted');
  assert.equal(
    summary.reference.recordSha256,
    createHash('sha256').update(String(recoveredText)).digest('hex'),
  );
  const retry = await call<TaskRecord>(app, {
    operation: 'evidence.hash',
    evidenceId: a.id,
    scope: 'source-file',
  });
  assert.notEqual(retry.id, interrupted);
  const retried = await waitFileTask(app, retry.id);
  assert.equal(retried.state, 'succeeded');
  assert.equal(retried.result, expected.physical);
  await app.close();

  const committed = await crash('committed', b.id);
  assert(committed.id);
  assert.equal(pending()[0].id, committed.id);
  const committedText = historyText(committed.id);
  assert.equal(typeof committedText, 'string');
  const complete = JSON.parse(String(committedText)) as EvidenceHashRecord;
  assert.equal(complete.scope, 'logical-disk');
  assert.equal(complete.result.state, 'succeeded');
  assert.equal(complete.result.sha256, expected.logical);
  app = await createApplication(options(dataRoot));
  assert.equal(pending().length, 0);
  assert.equal(historyText(committed.id), committedText);
  assert.equal(historyText(interrupted), recoveredText);
  assert.equal(historyText(seed.id), original);
  assert.equal(
    readOnly(dbPath, (db) => db.prepare('PRAGMA user_version').get()?.user_version),
    10,
  );
  await app.close();

  const env = { ...process.env, MAILUO_DATA_ROOT: dataRoot, MAILUO_LC_CLI: resolve(cli) } as Record<
    string,
    string
  >;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.MAILUO_DEV_URL;
  delete env.MAILUO_REPO_ROOT;
  const desktop = await electron.launch({ args: [resolve('.')], env });
  try {
    const page = await desktop.firstWindow();
    await page.getByRole('button', { name: '任务中心', exact: true }).click();
    const drawer = page.locator('.task-drawer');
    await drawer.getByText('中断', { exact: true }).waitFor();
    await drawer.getByText(/读取进度和摘要未知/).waitFor();
    assert.equal(await drawer.getByRole('button', { name: '取消', exact: true }).count(), 0);
    electronVersion = await desktop.evaluate(() => process.versions.electron);
  } finally {
    await desktop.close();
  }
  assert.equal(historyText(committed.id), committedText);
  assert.equal(historyText(interrupted), recoveredText);
  assert.equal(pending().length, 0);
  assert.equal(await sha(large), expected.physical);
  assert.equal(await sha(small), expected.logical);
} finally {
  await app.close();
  await unlink(large);
}
for (const input of inputs) assert.equal(await sha(input.path), input.sha256);
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const target = { kind: 'baseline', id: 'mailuo-evidence-hash-recovery', sha256: hash(inputs) };
const environment = {
  platform: process.platform,
  build: release(),
  node: process.version,
  electron: electronVersion,
  mode: 'owned-process-exit-and-production-task-panel',
};
const result = {
  format: 'scenario-receipt-v1',
  kind: 'evidence-hash-restart-recovery',
  passed: true,
  inputs,
  scenarios: ['READ-INTERRUPTION', 'COMMITTED-HISTORY', 'PRODUCTION-TASK-PANEL'].map((name) => ({
    id: `P1-08-HASH-${name}`,
    sampleSha256: hash(expected),
    environment,
    target,
    passed: true,
  })),
  workspaceSchema: 10,
  independentSourceHashes: expected,
  priorCommittedRecordUnchanged: true,
  liveOwnerPreserved: true,
  retryUsedNewId: true,
  staleJournalEntriesRemaining: 0,
};
const output = join(root, 'evidence-hash-crash-receipt.json');
await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ passed: true, scenarios: result.scenarios.length, output }));
