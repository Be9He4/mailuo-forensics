import { execFileSync } from 'node:child_process';
/** Controlled timings over real CLI responses; no protocol peer or invented result. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, cp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApplication } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { waitFileTask } from './verify-file-operations';
const fourKn = process.argv.includes('--4kn');
const dynamic = process.argv.includes('--dynamic');
const vhdx = process.argv.includes('--vhdx');
const version = JSON.parse(await readFile(resolve('package.json'), 'utf8')).version as string;
const root = await mkdtemp(join(tmpdir(), 'mailuo-bde-races-')),
  work = join(root, 'work'),
  source = join(root, vhdx ? 'disk.vhdx' : 'disk.img');
await mkdir(work);
execFileSync('python', [
  resolve(
    fourKn
      ? 'scripts/synthetic-bitlocker-4kn.py'
      : vhdx
        ? 'scripts/synthetic-bitlocker-vhdx.py'
        : 'scripts/synthetic-bitlocker.py',
  ),
  join(root, 'fixture'),
  ...(dynamic ? ['--container', 'dynamic'] : []),
]);
await cp(
  join(
    root,
    vhdx
      ? 'fixture/encrypted.vhdx'
      : fourKn
        ? 'fixture/encrypted.img'
        : 'fixture/two-bitlocker.img',
  ),
  source,
);
const gate = () => {
  let release = () => {};
  const wait = new Promise<void>((r) => (release = r));
  return { wait, release };
};
let held: ReturnType<typeof gate> | undefined,
  reached = gate(),
  mismatch = false;
const live: LovelyCarveSession[] = [];
const native = new NativeEvidenceAdapter(
  work,
  resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
  (exe, cwd) => {
    const s = new LovelyCarveSession(exe, { cwd, timeoutMs: 1000 }),
      send = s.request.bind(s);
    live.push(s);
    s.request = async (c, a = {}) => {
      if (mismatch && c === 'bitlocker jobs create') {
        mismatch = false;
        return send(c, {
          ...a,
          expectedFingerprint: { ...(a.expectedFingerprint as object), fileId: '0' },
        });
      }
      const value = await send(c, a);
      if (
        held &&
        c === 'tasks get' &&
        (value as any)?.status === 'success' &&
        (value as any)?.view?.unlockResult
      ) {
        const g = held;
        held = undefined;
        reached.release();
        await g.wait;
      }
      return value;
    };
    return s;
  },
);
const app = await createApplication({ dataRoot: work, repoRoot: resolve('.'), nativePort: native });
const data = (r: any): any => {
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
const invoke = async (operation: string, args: any = {}) =>
  data(await app.invoke({ operation, ...args }));
let unblock = () => {};
try {
  const c = await invoke('cases.create', { name: 'BitLocker races' }),
    e = await invoke('evidence.addNative', { caseId: c.id, path: source });
  const args = { evidenceId: e.id },
    p = (await invoke('bitlocker.status', args)).partitions[0];
  const select = () => invoke('bitlocker.select', { ...args, partitionId: p.id });
  await select();
  const start = () =>
    invoke('bitlocker.unlock', {
      ...args,
      partitionId: p.id,
      recoveryPassword: Array(8).fill('111111').join('-'),
    });
  held = gate();
  unblock = held.release;
  reached = gate();
  const old = await start();
  await reached.wait;
  const closing = app.invoke({ operation: 'evidence.closeNative', ...args });
  const replacement = invoke('bitlocker.status', args);
  unblock();
  data(await closing);
  assert((await replacement).partitions[0].locked);
  assert.notEqual((await waitFileTask(app, old.id)).state, 'succeeded');
  assert((await invoke('bitlocker.status', args)).partitions[0].locked);
  await select();
  mismatch = true;
  const rejected = await waitFileTask(app, (await start()).id);
  assert.equal(rejected.state, 'failed');
  assert.match(rejected.error!, /SOURCE_CHANGED/);
  assert((await invoke('bitlocker.status', args)).partitions[0].locked);
  // Unloading in the actual native session during KDF must revoke its publication target.
  await select();
  const running = await start();
  const s = live.at(-1)!;
  for (let i = 0; i < 100; i++) {
    const t = (await s.request('tasks get', { taskId: running.id })) as any;
    if (t?.status === 'running') break;
    await new Promise((r) => setTimeout(r, 5));
  }
  const images = (await s.request('images list')) as any[];
  await s.request('images close', { imageId: images[0].id });
  const stopped = await waitFileTask(app, running.id);
  assert.notEqual(stopped.state, 'succeeded');
  const report = {
    passed: true,
    lateSuccessCannotAttachToReplacement: true,
    nativeFingerprintMismatchRejected: true,
    nativeUnloadPreventsCommit: true,
    requestDeadlineMs: 1000,
    scope: 'Real CLI; delivery timing and fingerprint mismatch are deliberately controlled.',
  };
  await writeFile(
    resolve(
      `artifacts/bitlocker-${version}${fourKn ? '-4kn' : ''}${dynamic ? '-dynamic' : ''}${vhdx ? '-vhdx' : ''}-races.json`,
    ),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
} finally {
  unblock();
  await app.close();
}
