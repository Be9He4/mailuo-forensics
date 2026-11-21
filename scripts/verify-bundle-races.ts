/** Controlled timing over real native reads; no protocol result substitution. */
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rename,
  symlink,
  rm,
  open,
  readdir,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createApplication } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { makeBundle } from '../tests/bundle-fixture';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  root = await mkdtemp(resolve('.work', `bundle-race-${version}-`));
const source = join(root, 'source'),
  outside = join(root, 'outside'),
  work = join(root, 'workspace'),
  saved = join(source, 'saved-evidence'),
  link = join(source, 'evidence');
await makeBundle(source);
await mkdir(work);
await mkdir(outside);
await writeFile(join(outside, 'empty.bin'), 'OUTSIDE BYTES');
await writeFile(join(outside, '中文 空格.txt'), 'OUTSIDE BYTES');
let swapped = false,
  attempted = false,
  targetNode = '';
const restore = async () => {
  if (swapped) {
    await rm(link);
    await rename(saved, link);
    swapped = false;
  }
};
const native = new NativeEvidenceAdapter(
  work,
  resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
  (executable, cwd) => {
    const session = new LovelyCarveSession(executable, { cwd, timeoutMs: 60000 }),
      send = session.request.bind(session);
    session.request = async (command, args = {}) => {
      if (
        command === 'files jobs create' &&
        targetNode !== '' &&
        args.nodeId === targetNode &&
        !attempted
      ) {
        attempted = true;
        await rename(link, saved);
        await symlink(outside, link, 'junction');
        swapped = true;
      }
      try {
        const result: any = await send(command, args);
        if (command === 'files list') {
          const file = result.items?.find((i: any) => i.name === 'empty.bin');
          if (file) targetNode = file.id;
        }
        if (
          command === 'tasks get' &&
          swapped &&
          ['success', 'failed', 'cancel', 'offline'].includes(result.status)
        )
          await restore();
        return result;
      } catch (e) {
        await restore();
        throw e;
      }
    };
    return session;
  },
);
let app = await createApplication({ dataRoot: work, repoRoot: resolve('.'), nativePort: native });
async function call(r: any): Promise<any> {
  const v = await app.invoke(r);
  assert(v.ok, JSON.stringify(v));
  return v.data;
}
async function wait(caseId: string, bundleId: string) {
  for (let n = 0; n < 2400; n++) {
    const r = await call({ operation: 'acquisition.bundle', caseId, bundleId });
    if (r.record.state !== 'running') return r.record;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('race timeout');
}
try {
  const caseId = (await call({ operation: 'cases.create', name: '附件边界与取消验收' })).id;
  const task = await call({ operation: 'acquisition.importBundle', caseId, path: source }),
    result = await wait(caseId, task.bundleId);
  assert(attempted);
  assert.equal(result.state, 'partial');
  assert(result.reportId);
  const items = (
    await call({ operation: 'acquisition.attachments', caseId, bundleId: task.bundleId })
  ).items;
  assert(items.some((i: any) => i.status === 'failed' && i.error?.includes('SOURCE_OUTSIDE_ROOT')));
  assert(items.some((i: any) => i.relativePath.startsWith('evidence/') && i.status === 'failed'));
  for (const item of items)
    if (item.destination)
      assert(!(await readFile(item.destination)).includes(Buffer.from('OUTSIDE BYTES')));
  await app.close();
  await restore();
  app = await createApplication({ dataRoot: work, repoRoot: resolve('.') });
  const cancelSource = join(root, 'cancel');
  await makeBundle(cancelSource);
  const file = await open(join(cancelSource, 'z-large.bin'), 'wx');
  await file.truncate(2 * 1024 ** 3);
  await file.close();
  await writeFile(
    join(cancelSource, 'manifest_sha256.txt'),
    (await readFile(join(cancelSource, 'manifest_sha256.txt'), 'utf8')) +
      `z-large.bin\t${2 * 1024 ** 3}\t${'0'.repeat(64)}\n`,
  );
  const cancelTask = await call({
    operation: 'acquisition.importBundle',
    caseId,
    path: cancelSource,
  });
  let started = false;
  for (let n = 0; n < 2400; n++) {
    const task = (await call({ operation: 'workspace.get' })).tasks.find(
      (t: any) => t.id === cancelTask.id,
    );
    if (task?.stage?.includes('z-large.bin')) {
      started = true;
      break;
    }
    if (task && task.state !== 'running') break;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert(started, 'actual large file copy must start');
  await call({ operation: 'tasks.cancel', taskId: cancelTask.id });
  const cancelled = await wait(caseId, cancelTask.bundleId);
  assert.equal(cancelled.state, 'cancelled');
  assert(cancelled.reportId);
  assert(
    !(await readdir(cancelled.destination)).some(
      (n) => n === 'z-large.bin' || n.includes('.partial'),
    ),
  );
  await app.close();
  app = await createApplication({ dataRoot: work, repoRoot: resolve('.') });
  assert.equal(
    (await call({ operation: 'acquisition.bundle', caseId, bundleId: cancelTask.bundleId })).record
      .state,
    'cancelled',
  );
  const closingTask = await call({
    operation: 'acquisition.importBundle',
    caseId,
    path: cancelSource,
  });
  let closingStarted = false;
  for (let n = 0; n < 2400; n++) {
    const task = (await call({ operation: 'workspace.get' })).tasks.find(
      (t: any) => t.id === closingTask.id,
    );
    if (task?.stage?.includes('z-large.bin')) {
      closingStarted = true;
      break;
    }
    if (task && task.state !== 'running') break;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert(closingStarted);
  await app.close();
  app = await createApplication({ dataRoot: work, repoRoot: resolve('.') });
  assert.equal(
    (await call({ operation: 'acquisition.bundle', caseId, bundleId: closingTask.bundleId })).record
      .state,
    'cancelled',
  );
  await writeFile(
    `artifacts/bundle-${version}-races.json`,
    JSON.stringify(
      {
        passed: true,
        checks: [
          'actual junction replacement after enumeration rejected by native handle read; no outside bytes published',
          'real 2 GiB native copy cancellation, valid report retained, unfinished output removed',
          'cancelled state persists after restart',
          'application close aborts its active native copy and persists cancelled state',
        ],
        privateWorkspace: root.split(/[\\/]/).at(-1),
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} finally {
  await app.close();
  await restore();
}
