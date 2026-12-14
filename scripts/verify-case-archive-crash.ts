/** Exercise real application/SQLite writes and a real native CLI in disposable workspaces. */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { release, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { createApplication, type Application } from '@application';
import type {
  AppRequest,
  CaseRecord,
  CaseRuntime,
  EvidenceRecord,
  NativeCaseRuntime,
  TaskRecord,
} from '@contracts';
import { findFile, waitFileTask } from './verify-file-operations';

const repoRoot = resolve('.');
const cliPath = join(
  repoRoot,
  'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe',
);
const script = resolve('scripts/verify-case-archive-crash.ts');
type Operation = 'cases.archive' | 'cases.restore' | 'evidence.detach' | 'evidence.addNative';
type Boundary = 'before-commit' | 'after-commit' | 'native-close-before-release';

async function call<T>(app: Application, request: AppRequest): Promise<T> {
  const result = await app.invoke(request);
  assert(result.ok, JSON.stringify(result));
  return result.data as T;
}

function readWorkspace(dataRoot: string, caseId: string, evidenceId: string) {
  const db = new DatabaseSync(join(dataRoot, 'workspace.sqlite'), { readOnly: true });
  try {
    const cases = db.prepare('SELECT * FROM cases ORDER BY id').all();
    const target = cases.find((row) => row.id === caseId);
    assert(target);
    const { archivedAt, ...identity } = target;
    const evidence = db.prepare('SELECT * FROM evidence ORDER BY id').all();
    const tracked = evidence.find((row) => row.id === evidenceId);
    assert(tracked);
    return {
      archivedAt,
      detachedAt: tracked.detachedAt,
      bookmarks: db.prepare('SELECT * FROM case_bookmarks ORDER BY id').all(),
      cases: cases.map((row) => (row.id === caseId ? identity : row)),
      evidence: evidence.map((row) =>
        row.id === evidenceId
          ? Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'detachedAt'))
          : row,
      ),
      history: db.prepare('SELECT * FROM file_operations ORDER BY id').all(),
      schema: db.prepare('PRAGMA user_version').get()?.user_version,
      journal: db.prepare('PRAGMA journal_mode').get()?.journal_mode,
      integrity: db.prepare('PRAGMA quick_check').get()?.quick_check,
      brokenReferences: db.prepare('PRAGMA foreign_key_check').all(),
    };
  } finally {
    db.close();
  }
}

function pauseAtBoundary(id: string, evidenceWrite: boolean, boundary: Boundary, marker: string) {
  const pause = () => {
    mkdirSync(marker);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
    throw new Error('Crash checkpoint unexpectedly resumed');
  };
  if (boundary === 'native-close-before-release') {
    // oxlint-disable-next-line typescript/unbound-method -- Forward with the actual receiver below.
    const request = LovelyCarveSession.prototype.request;
    LovelyCarveSession.prototype.request = async function (...args) {
      const result = await request.apply(this, args);
      if (args[0] === 'cases close') pause();
      return result;
    };
    return;
  }
  const method = evidenceWrite ? 'setEvidenceDetachedAt' : 'setCaseArchivedAt';
  const table = evidenceWrite ? 'evidence' : 'cases';
  const column = evidenceWrite ? 'detachedAt' : 'archivedAt';
  const write = SqliteWorkspaceRepository.prototype[method];
  SqliteWorkspaceRepository.prototype[method] = function (rowId, time) {
    assert.equal(rowId, id);
    if (boundary === 'before-commit') {
      const db = (this as unknown as { database: DatabaseSync }).database;
      db.function('case_crash_checkpoint', { directOnly: false }, pause);
      db.exec(`CREATE TEMP TRIGGER case_crash_after_update AFTER UPDATE OF ${column} ON main.${table}
                BEGIN SELECT case_crash_checkpoint(); END;`);
    }
    write.call(this, rowId, time);
    if (boundary === 'after-commit') pause();
  };
}

function evidenceOperation(operation: Operation) {
  return operation === 'evidence.detach' || operation === 'evidence.addNative';
}

function requestFor(
  operation: Operation,
  caseId: string,
  evidenceId: string,
  path: string,
): AppRequest {
  if (operation === 'evidence.addNative') return { operation, caseId, path };
  if (operation === 'evidence.detach') return { operation, caseId, evidenceId };
  return { operation, caseId };
}

async function crashAt(
  dataRoot: string,
  caseId: string,
  evidenceId: string,
  operation: Operation,
  boundary: Boundary,
  marker: string,
  atCheckpoint: () => void,
) {
  const child = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      script,
      '--child',
      dataRoot,
      caseId,
      evidenceId,
      join(dataRoot, '..', 'source'),
      operation,
      boundary,
      marker,
    ],
    { cwd: repoRoot, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
  );
  let stderr = '';
  child.stderr?.setEncoding('utf8').on('data', (part) => (stderr += part));
  const exited = new Promise<{ code: number | null; signal: string | null; error?: Error }>(
    (done) => {
      child.once('exit', (code, signal) => done({ code, signal }));
      child.once('error', (error) => done({ code: null, signal: null, error }));
    },
  );
  let result: Awaited<typeof exited>;
  try {
    const until = Date.now() + 30_000;
    while (!existsSync(marker)) {
      const earlyExit = await Promise.race([exited, delay(25)]);
      assert(
        !earlyExit,
        `Child exited before ${boundary}: ${JSON.stringify(earlyExit)}\n${stderr}`,
      );
      assert(Date.now() < until, `No ${boundary} checkpoint: ${stderr}`);
    }
    atCheckpoint();
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    result = await exited;
  }
  assert.equal(
    result.signal,
    'SIGKILL',
    `Expected abrupt exit: ${JSON.stringify(result)}\n${stderr}`,
  );
}

async function scenario(root: string, operation: Operation, boundary: Boundary) {
  const run = await mkdtemp(join(root, 'run-'));
  const dataRoot = join(run, 'workspace');
  const source = join(run, 'source');
  await mkdir(source);
  const original = 'CASE_ARCHIVE_CRASH_ORACLE\n';
  await writeFile(join(source, 'known.txt'), original);
  const start = () => createApplication({ dataRoot, repoRoot, cliPath });
  const app = await start();
  let a: CaseRecord;
  let b: CaseRecord;
  let target: EvidenceRecord;
  let other: EvidenceRecord;
  const nativeIds: string[] = [];
  try {
    a = await call<CaseRecord>(app, { operation: 'cases.create', name: 'Target' });
    b = await call<CaseRecord>(app, { operation: 'cases.create', name: 'Other' });
    const register = (caseId: string) =>
      call<EvidenceRecord>(app, { operation: 'evidence.addNative', caseId, path: source });
    target = await register(a.id);
    other = await register(b.id);
    for (const e of [target, other]) {
      const native = await call<NativeCaseRuntime>(app, {
        operation: 'cases.nativeOpen',
        caseId: e.caseId,
        evidenceId: e.id,
      });
      assert(native.nativeCaseId);
      nativeIds.push(native.nativeCaseId);
      const file = await findFile(app, e.id, 'known.txt');
      assert(file?.path);
      await call(app, {
        operation: 'bookmarks.save',
        caseId: e.caseId,
        evidenceId: e.id,
        target: { kind: 'file', nodeId: file.path },
        note: 'crash fixture',
      });
      const task = await call<TaskRecord>(app, {
        operation: 'files.hash',
        evidenceId: e.id,
        path: file.path,
      });
      assert.equal((await waitFileTask(app, task.id)).state, 'succeeded');
    }
    assert.notEqual(target.id, other.id);
    assert.notEqual(nativeIds[0], nativeIds[1]);
    if (operation === 'evidence.addNative')
      await call(app, requestFor('evidence.detach', a.id, target.id, source));
    if (operation === 'cases.restore')
      await call<CaseRecord>(app, { operation: 'cases.archive', caseId: a.id });
  } finally {
    await app.close();
  }
  const before = readWorkspace(dataRoot, a.id, target.id);
  assert.equal(before.schema, 11);
  assert.equal(before.journal, 'wal');
  assert.equal(before.integrity, 'ok');
  assert.deepEqual(before.brokenReferences, []);
  assert.equal(before.evidence.length, 2);
  assert.equal(before.history.length, 2);
  assert.equal(Boolean(before.archivedAt), operation === 'cases.restore');
  assert.equal(before.bookmarks.length, 2);
  const committed = boundary === 'after-commit';
  const expectArchived =
    evidenceOperation(operation) || !committed
      ? Boolean(before.archivedAt)
      : operation === 'cases.archive';
  const expectDetached =
    evidenceOperation(operation) && committed
      ? operation === 'evidence.detach'
      : Boolean(before.detachedAt);
  function checkStorage() {
    const now = readWorkspace(dataRoot, a.id, target.id);
    assert.equal(Boolean(now.archivedAt), expectArchived);
    assert.equal(Boolean(now.detachedAt), expectDetached);
    const { archivedAt: _, detachedAt: _detach, ...rest } = now;
    const { archivedAt: __, detachedAt: __detach, ...unchanged } = before;
    assert.deepEqual(rest, unchanged);
    if (boundary === 'before-commit') assert.equal(now.archivedAt, before.archivedAt);
    return JSON.stringify([now.archivedAt, now.detachedAt]);
  }
  let atCrash: unknown;
  await crashAt(dataRoot, a.id, target.id, operation, boundary, join(run, 'checkpoint'), () => {
    atCrash = checkStorage();
  });
  assert.equal(checkStorage(), atCrash);
  const reopened = await start();
  try {
    const runtime = await call<CaseRuntime>(reopened, { operation: 'cases.runtime', caseId: a.id });
    assert.equal(runtime.state, expectArchived ? 'closed' : 'open');
    if (expectArchived) {
      const denied = await reopened.invoke({
        operation: 'files.list',
        evidenceId: target.id,
        path: '',
        page: 0,
        pageSize: 10,
      });
      assert(!denied.ok);
      assert.equal(denied.error.code, 'CASE_ARCHIVED');
      await call(reopened, { operation: 'delivery.prepare', caseId: a.id });
    }
    if (expectDetached) {
      const denied = await reopened.invoke({
        operation: 'files.list',
        evidenceId: target.id,
        path: '',
        pageSize: 10,
      });
      assert(!denied.ok);
      assert.equal(denied.error.code, 'EVIDENCE_DETACHED');
    }
    // Retry the interrupted request, including the committed/no-op form.
    if (evidenceOperation(operation)) {
      const retried = await call<EvidenceRecord>(
        reopened,
        requestFor(operation, a.id, target.id, source),
      );
      assert.equal(retried.id, target.id);
      assert.equal(Boolean(retried.detachedAt), operation === 'evidence.detach');
      if (operation === 'evidence.detach')
        assert.equal(
          (
            await call<EvidenceRecord>(
              reopened,
              requestFor('evidence.addNative', a.id, target.id, source),
            )
          ).id,
          target.id,
        );
    } else {
      const retried = await call<CaseRecord>(
        reopened,
        requestFor(operation, a.id, target.id, source),
      );
      assert.equal(Boolean(retried.archivedAt), operation === 'cases.archive');
    }
    if (operation === 'cases.archive')
      await call(reopened, { operation: 'cases.restore', caseId: a.id });
    for (const [i, e] of [target, other].entries()) {
      const reopenedNative = await call<NativeCaseRuntime>(reopened, {
        operation: 'cases.nativeOpen',
        caseId: e.caseId,
        evidenceId: e.id,
      });
      assert.equal(reopenedNative.nativeCaseId, nativeIds[i]);
      assert(await findFile(reopened, e.id, 'known.txt'));
    }
    const final = readWorkspace(dataRoot, a.id, target.id);
    assert.equal(final.archivedAt, null);
    assert.equal(final.detachedAt, null);
    assert.deepEqual(final.bookmarks, before.bookmarks);
    assert.deepEqual(final.cases, before.cases);
    assert.deepEqual(final.evidence, before.evidence);
    assert.deepEqual(final.history, before.history);
    assert.equal(final.integrity, 'ok');
    assert.deepEqual(final.brokenReferences, []);
    assert.equal(await readFile(join(source, 'known.txt'), 'utf8'), original);
  } finally {
    await reopened.close();
  }
  return {
    operation,
    boundary,
    archivedAfterRestart: expectArchived,
    detachedAfterRestart: expectDetached,
    bookmarksPreserved: true,
    forcedExit: true,
    storageAndHistoryPreserved: true,
    retrySucceeded: true,
    bothNativeCaseIdsPreserved: true,
  };
}

if (process.argv[2] === '--child') {
  const [root, caseId, evidenceId, source, rawOperation, boundary, marker] = process.argv.slice(3);
  const app = await createApplication({ dataRoot: root, repoRoot, cliPath });
  const operation = rawOperation as Operation;
  if (operation === 'cases.archive' || operation === 'evidence.detach')
    await call(app, { operation: 'cases.nativeOpen', caseId, evidenceId });
  const evidenceWrite = evidenceOperation(operation);
  pauseAtBoundary(evidenceWrite ? evidenceId : caseId, evidenceWrite, boundary as Boundary, marker);
  await call(app, requestFor(operation, caseId, evidenceId, source));
  throw new Error('Mutation returned without reaching the crash checkpoint');
} else {
  const scratch = await mkdtemp(join(tmpdir(), 'mailuo-case-archive-crash-'));
  const results = [];
  if (process.argv[2] === '--evidence-boundaries') {
    for (const operation of ['evidence.detach', 'evidence.addNative'] as const)
      for (const boundary of ['before-commit', 'after-commit'] as const)
        results.push(await scenario(scratch, operation, boundary));
    results.push(await scenario(scratch, 'cases.archive', 'native-close-before-release'));
  } else {
    for (const operation of ['cases.archive', 'cases.restore'] as const)
      for (const boundary of ['before-commit', 'after-commit'] as const)
        results.push(await scenario(scratch, operation, boundary));
  }
  console.log(
    JSON.stringify(
      {
        passed: true,
        gate: 'P1-04',
        schemaVersion: 11,
        journal: 'wal',
        surface: 'application-process-with-fixed-lovelycarve-cli',
        platform: process.platform,
        osVersion: release(),
        node: process.version,
        nativeVersion: execFileSync(cliPath, ['--version'], {
          encoding: 'utf8',
          windowsHide: true,
        }).trim(),
        results,
      },
      null,
      2,
    ),
  );
}
