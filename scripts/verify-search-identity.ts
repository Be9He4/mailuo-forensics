/** Controlled images-open replacement during directory search refresh; real CLI only. */
import { mkdtemp, mkdir, writeFile, rename, symlink, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createApplication } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { waitFileTask, findFile } from './verify-file-operations';
import type { AppResponse, CaseRecord, EvidenceRecord, TaskRecord, FilePage } from '@contracts';
const data = <T>(r: AppResponse): T => {
  assert(r.ok, JSON.stringify(r));
  return r.data as T;
};
const root = await mkdtemp(join(tmpdir(), 'mailuo-search-identity-'));
const source = join(root, 'source'),
  outside = join(root, 'outside'),
  saved = join(root, 'saved'),
  workspace = join(root, 'workspace');
await Promise.all([mkdir(source), mkdir(outside), mkdir(workspace)]);
await writeFile(join(source, 'inside.txt'), 'INSIDE!!');
await writeFile(join(outside, 'outside.txt'), 'OUTSIDE!');
let legacyPublish = false,
  legacyIndexObserved = false;
let swap = false,
  failOpen = false;
const native = new NativeEvidenceAdapter(
  workspace,
  resolve(
    process.env.MAILUO_LC_CLI ??
      'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe',
  ),
  (exe, cwd) => {
    const session = new LovelyCarveSession(exe, { cwd });
    const send = session.request.bind(session);
    session.request = async (command, args = {}) => {
      if (['images open', 'searches sources open'].includes(command) && failOpen) {
        failOpen = false;
        return send(command, { ...args, path: join(root, 'missing') });
      }
      if (!['images open', 'searches sources open'].includes(command) || !swap)
        return send(command, args);
      swap = false;
      await rename(source, saved);
      await symlink(outside, source, 'junction');
      try {
        const opened = await send(
          legacyPublish ? 'images open' : command,
          legacyPublish ? { path: args.path } : args,
        );
        if (legacyPublish) {
          const imageId = (opened as { id: string }).id;
          for (let attempt = 0; attempt < 100; attempt++) {
            const indexes = (await send('indexes list')) as { imageId: string; indexed: boolean }[];
            if (indexes.some((x) => x.imageId === imageId && x.indexed)) {
              legacyIndexObserved = true;
              break;
            }
            await new Promise((r) => setTimeout(r, 20));
          }
          assert(legacyIndexObserved, 'legacy unverified open must publish the wrong-root index');
        }
        return opened;
      } finally {
        await rmdir(source);
        await rename(saved, source);
      }
    };
    return session;
  },
);
const app = await createApplication({
  dataRoot: workspace,
  repoRoot: resolve('.'),
  nativePort: native,
});
try {
  const c = data<CaseRecord>(
    await app.invoke({ operation: 'cases.create', name: 'Search identity synthetic' }),
  );
  const e = data<EvidenceRecord>(
    await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: source }),
  );
  swap = true;
  const task = data<TaskRecord>(
    await app.invoke({
      operation: 'searches.start',
      evidenceId: e.id,
      mode: 'content',
      query: 'OUTSIDE',
      encoding: 'UTF-8',
    }),
  );
  const failed = await waitFileTask(app, task.id);
  assert.equal(failed.state, 'failed');
  assert.match(failed.error!, /目录与登记身份不符/);
  await rename(outside, outside + '-released');
  await rename(outside + '-released', outside);
  const node = await findFile(app, e.id, 'inside.txt');
  assert.equal(node.name, 'inside.txt');
  const queue = [''];
  const names = [];
  for (let i = 0; queue.length && i < 10; i++) {
    const page = data<FilePage>(
      await app.invoke({
        operation: 'files.list',
        evidenceId: e.id,
        path: queue.shift()!,
        pageSize: 100,
      }),
    );
    for (const item of page.items) {
      names.push(item.name);
      if (item.kind === 'directory') queue.push(item.path);
    }
  }
  assert(!names.includes('outside.txt'));
  // Emulate an older client publishing a root before validating its identity.
  legacyPublish = true;
  swap = true;
  const legacy = data<TaskRecord>(
    await app.invoke({
      operation: 'searches.start',
      evidenceId: e.id,
      mode: 'content',
      query: 'OUTSIDE',
      encoding: 'UTF-8',
    }),
  );
  assert.equal((await waitFileTask(app, legacy.id)).state, 'failed');
  legacyPublish = false;
  assert(legacyIndexObserved);
  assert.equal((await findFile(app, e.id, 'inside.txt')).name, 'inside.txt');
  data(await app.invoke({ operation: 'evidence.closeNative', evidenceId: e.id }));
  swap = true;
  const reopening = await app.invoke({
    operation: 'files.list',
    evidenceId: e.id,
    path: '',
    pageSize: 100,
  });
  assert(!reopening.ok);
  assert.match(JSON.stringify(reopening), /目录与登记身份不符/);
  assert.equal((await findFile(app, e.id, 'inside.txt')).name, 'inside.txt');
  failOpen = true;
  const missing = data<TaskRecord>(
    await app.invoke({
      operation: 'searches.start',
      evidenceId: e.id,
      mode: 'content',
      query: 'INSIDE',
      encoding: 'UTF-8',
    }),
  );
  assert.equal((await waitFileTask(app, missing.id)).state, 'failed');
  assert.equal((await findFile(app, e.id, 'inside.txt')).name, 'inside.txt');
  console.log(
    JSON.stringify({
      passed: true,
      wrongRootRejected: true,
      caseReopenWrongRootRejected: true,
      legacyWrongRootIndexRetired: legacyIndexObserved,
      failedSessionClosed: true,
      normalReopenUsesOriginalRoot: true,
      refreshOpenFailureReleasesInvalidSession: true,
    }),
  );
} finally {
  await app.close();
  assert(root.startsWith(join(tmpdir(), 'mailuo-search-identity-')));
  await rm(root, { recursive: true, force: true });
}
