/** Real CLI; only request/identity response timing is controlled. */
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createApplication } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { waitFileTask, findFile } from './verify-file-operations';
const gate = () => {
  let release = () => {};
  const wait = new Promise<void>((r) => (release = r));
  return { wait, release };
};
const root = await mkdtemp(join(tmpdir(), 'mailuo-refresh-repairs-')),
  source = join(root, 'source'),
  work = join(root, 'work');
await mkdir(source);
await mkdir(work);
await writeFile(join(source, 'known.txt'), 'TOKEN original');
let closeGate: ReturnType<typeof gate> | undefined,
  closeReached: ReturnType<typeof gate> | undefined,
  readGate: ReturnType<typeof gate> | undefined,
  readReached: ReturnType<typeof gate> | undefined;
const native = new NativeEvidenceAdapter(
  work,
  resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
  (exe, cwd) => {
    const s = new LovelyCarveSession(exe, { cwd });
    const send = s.request.bind(s);
    s.request = async (c, a = {}) => {
      const v = await send(c, a);
      if (c === 'images close' && closeGate) {
        const g = closeGate;
        closeGate = undefined;
        closeReached!.release();
        await g.wait;
      }
      if (c === 'files read' && readGate) {
        const g = readGate;
        readGate = undefined;
        readReached!.release();
        await g.wait;
      }
      return v;
    };
    return s;
  },
);
const internal = native as unknown as { identity: (e: any) => Promise<string> };
const identity = internal.identity.bind(native);
let identityGate: ReturnType<typeof gate> | undefined,
  identityReached: ReturnType<typeof gate> | undefined;
internal.identity = async (e) => {
  const value = await identity(e);
  if (identityGate) {
    const g = identityGate;
    identityGate = undefined;
    identityReached!.release();
    await g.wait;
  }
  return value;
};
const app = await createApplication({ dataRoot: work, repoRoot: resolve('.'), nativePort: native });
const data = (v: any) => {
  assert(v.ok, JSON.stringify(v));
  return v.data;
};
let releaseClose = () => {},
  releaseRead = () => {},
  releaseIdentity = () => {};
try {
  const c = data(
      await app.invoke({ operation: 'cases.create', name: 'Refresh ordering synthetic' }),
    ),
    e = data(await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: source }));
  const start = async () =>
    data(
      await app.invoke({
        operation: 'searches.start',
        evidenceId: e.id,
        mode: 'content',
        query: 'TOKEN',
        encoding: 'UTF-8',
      }),
    );
  const first = await start();
  assert.equal((await waitFileTask(app, first.id)).state, 'succeeded');
  const hit = data(
    await app.invoke({
      operation: 'searches.page',
      searchId: first.id,
      pageSize: 50,
      cursor: null,
    }),
  ).items[0];
  const arm = () => {
    closeGate = gate();
    closeReached = gate();
    releaseClose = closeGate.release;
  };
  const preview = (path: string) =>
    app.invoke({ operation: 'files.preview', evidenceId: e.id, path, offset: '0', length: 64 });
  const busy = (r: any) => {
    assert(!r.ok, JSON.stringify(r));
    assert.equal(r.error.code, 'EVIDENCE_REFRESHING');
  };
  // An already completed native read may finish returning before the refresh resumes.
  let f = await findFile(app, e.id, 'known.txt');
  readGate = gate();
  readReached = gate();
  releaseRead = readGate.release;
  let read = preview(f.path);
  await readReached.wait;
  arm();
  let task = await start();
  await closeReached!.wait;
  releaseRead();
  assert.equal(data(await read).text, 'TOKEN original');
  releaseClose();
  assert.equal((await waitFileTask(app, task.id)).state, 'succeeded');
  // A read still checking identity must be rejected before it enters the closed-image queue.
  f = await findFile(app, e.id, 'known.txt');
  identityGate = gate();
  identityReached = gate();
  releaseIdentity = identityGate.release;
  read = preview(f.path);
  await identityReached.wait;
  arm();
  task = await start();
  await closeReached!.wait;
  releaseIdentity();
  busy(await read);
  releaseClose();
  assert.equal((await waitFileTask(app, task.id)).state, 'succeeded');
  // New preview, listing and historical locate requests cannot cancel a refresh.
  f = await findFile(app, e.id, 'known.txt');
  arm();
  task = await start();
  await closeReached!.wait;
  const responses = await Promise.all([
    preview(f.path),
    app.invoke({ operation: 'files.list', evidenceId: e.id, path: '', pageSize: 100 }),
    app.invoke({ operation: 'searches.locate', searchId: first.id, hit: hit.id }),
  ]);
  responses.forEach(busy);
  releaseClose();
  assert.equal((await waitFileTask(app, task.id)).state, 'succeeded');
  assert.equal(
    data(await preview((await findFile(app, e.id, 'known.txt')).path)).text,
    'TOKEN original',
  );
  // Explicit release belongs to the old generation, while a replacement remains usable.
  arm();
  task = await start();
  await closeReached!.wait;
  const closing = app.invoke({ operation: 'evidence.closeNative', evidenceId: e.id });
  const replacement = app.invoke({
    operation: 'files.list',
    evidenceId: e.id,
    path: '',
    pageSize: 100,
  });
  releaseClose();
  data(await closing);
  data(await replacement);
  assert.equal((await waitFileTask(app, task.id)).state, 'cancelled');
  assert.equal(
    data(await preview((await findFile(app, e.id, 'known.txt')).path)).text,
    'TOKEN original',
  );
  console.log(
    JSON.stringify({
      passed: true,
      admittedReadCompletes: true,
      identityWaitCannotEnterRefresh: true,
      previewListLocateBusyWithoutCancelling: true,
      refreshSearchSucceeds: true,
      explicitReleaseAndReplacementIsolated: true,
    }),
  );
} finally {
  releaseClose();
  releaseRead();
  releaseIdentity();
  await app.close();
  assert(root.startsWith(join(tmpdir(), 'mailuo-refresh-repairs-')));
  await rm(root, { recursive: true, force: true });
}
