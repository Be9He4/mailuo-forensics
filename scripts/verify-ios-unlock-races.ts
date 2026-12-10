/** Real unlock jobs. Slow key derivation is a freshly minted synthetic fixture. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mintSlowIos } from './synthetic-ios';
import { createApplication } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { waitFileTask } from './verify-file-operations';
const root = await mkdtemp(join(tmpdir(), 'mailuo-ios-races-')),
  work = join(root, 'work'),
  holder = join(root, 'holder'),
  source = join(holder, 'slow');
await mkdir(work);
mintSlowIos(source);
const gate = () => {
  let release = () => {};
  const wait = new Promise<void>((r) => (release = r));
  return { release, wait };
};
let holdSuccess: ReturnType<typeof gate> | undefined,
  reached = gate(),
  successRelease = () => {},
  mismatch = false;
const options: { cwd: string; timeoutMs: number }[] = [];
const live: LovelyCarveSession[] = [];
const native = new NativeEvidenceAdapter(
  work,
  resolve(
    process.env.MAILUO_LC_CLI ??
      'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe',
  ),
  (exe, cwd) => {
    const opt = { cwd, timeoutMs: 60000 };
    options.push(opt);
    const s = new LovelyCarveSession(exe, opt);
    live.push(s);
    const send = s.request.bind(s);
    s.request = async (c, a = {}) => {
      if (c === 'ios-backups jobs create' && mismatch) {
        mismatch = false;
        return send(c, {
          ...a,
          expectedIdentity: { ...(a.expectedIdentity as object), fileId: '0' },
        });
      }
      const v = await send(c, a);
      if (
        c === 'tasks get' &&
        holdSuccess &&
        (v as any)?.status === 'success' &&
        (v as any)?.view?.unlockResult
      ) {
        const held = holdSuccess;
        holdSuccess = undefined;
        reached.release();
        await held.wait;
      }
      return v;
    };
    return s;
  },
);
const app = await createApplication({ dataRoot: work, repoRoot: resolve('.'), nativePort: native });
const data = (r: any): any => {
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
const password = 'test-password-1234';
async function waitRunning(taskId: string) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const task = (await live.at(-1)!.request('tasks get', { taskId })) as any;
    if (!task) {
      await new Promise((r) => setTimeout(r, 20));
      continue;
    }
    if (task.status === 'running') return;
    assert(['queued', 'running'].includes(task.status), 'job ended before running cancellation');
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('job did not run');
}
try {
  const c = data(
      await app.invoke({ operation: 'cases.create', name: 'iOS cancellation synthetic' }),
    ),
    e = data(await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: source }));
  data(await app.invoke({ operation: 'ios.status', evidenceId: e.id }));
  options.forEach((o) => (o.timeoutMs = 1000));
  const begin = async () =>
    data(await app.invoke({ operation: 'ios.unlock', evidenceId: e.id, password }));
  let t = await begin();
  data(await app.invoke({ operation: 'tasks.cancel', taskId: t.id }));
  assert.equal((await waitFileTask(app, t.id)).state, 'cancelled');
  assert(data(await app.invoke({ operation: 'ios.status', evidenceId: e.id })).locked);
  t = await begin();
  await waitRunning(t.id);
  await new Promise((r) => setTimeout(r, 100));
  await assert.rejects(rename(holder, join(root, 'moved-source')), (error) =>
    ['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? ''),
  );
  const conflicting = data(
    await app.invoke({ operation: 'ios.unlock', evidenceId: e.id, password }),
  );
  assert.equal((await waitFileTask(app, conflicting.id)).state, 'failed');
  const view = await app.invoke({ operation: 'ios.view', evidenceId: e.id, view: 'original' });
  assert(!view.ok);
  const searching = data(
    await app.invoke({
      operation: 'searches.start',
      evidenceId: e.id,
      mode: 'name',
      query: 'Manifest',
      encoding: 'UTF-8',
    }),
  );
  assert.equal((await waitFileTask(app, searching.id)).state, 'failed');
  const before = Date.now();
  data(await app.invoke({ operation: 'tasks.cancel', taskId: t.id }));
  const cancelling = data(await app.invoke({ operation: 'workspace.get' })).tasks.find(
    (x: any) => x.id === t.id,
  );
  assert.equal(cancelling.state, 'cancelling');
  assert.equal((await waitFileTask(app, t.id)).state, 'cancelled');
  assert(data(await app.invoke({ operation: 'ios.status', evidenceId: e.id })).locked);
  const acknowledgedAfter = Date.now() - before;
  // A result already successful in the engine must not be attached after its app generation was released.
  holdSuccess = gate();
  successRelease = holdSuccess.release;
  reached = gate();
  t = await begin();
  await reached.wait;
  const closing = app.invoke({ operation: 'evidence.closeNative', evidenceId: e.id });
  const replacement = app.invoke({
    operation: 'files.list',
    evidenceId: e.id,
    path: '',
    pageSize: 100,
  });
  successRelease();
  data(await closing);
  data(await replacement);
  const terminal = await waitFileTask(app, t.id);
  assert.notEqual(terminal.state, 'succeeded');
  const state = data(await app.invoke({ operation: 'ios.status', evidenceId: e.id }));
  assert(state.locked && !state.childAvailable);
  // Controlled expected-identity mismatch checks the actual native rejection path; it is not a filesystem swap test.
  mismatch = true;
  t = await begin();
  const rejected = await waitFileTask(app, t.id);
  assert.equal(rejected.state, 'failed');
  assert.match(rejected.error!, /SOURCE_CHANGED/);
  assert(data(await app.invoke({ operation: 'ios.status', evidenceId: e.id })).locked);
  data(await app.invoke({ operation: 'evidence.closeNative', evidenceId: e.id }));
  await rename(holder, join(root, 'moved-source'));
  await rename(join(root, 'moved-source'), holder);
  console.log(
    JSON.stringify({
      passed: true,
      immediateCancellation: true,
      runningCancellationAcknowledged: true,
      cancelWaitMs: acknowledgedAfter,
      sharedTaskMutualExclusion: true,
      lateSuccessCannotAttachToReplacement: true,
      nativeExpectedIdentityMismatchRejected: true,
      actualAncestorMoveDeniedDuringUnlock: true,
      ancestorMovableAfterRelease: true,
      perRequestDeadlineMs: 1000,
      scope:
        'Real slow synthetic PBKDF2; success response timing and expected identity are controlled for the two final race cases.',
    }),
  );
} finally {
  successRelease();
  await app.close();
  assert(root.startsWith(join(tmpdir(), 'mailuo-ios-races-')));
  await rm(root, { recursive: true, force: true });
}
