/** Real CLI file jobs; oracles are independent Node buffers and fixture recipes. */
import assert from 'node:assert/strict';
import { cp, mkdir, open, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createApplication, type Application } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import type {
  AppResponse,
  CaseRecord,
  EvidenceRecord,
  FileOperationPage,
  FilePage,
  TaskRecord,
  Workspace,
} from '@contracts';
function data<T>(r: AppResponse): T {
  assert(r.ok, r.ok ? '' : `${r.error.code}: ${r.error.message}`);
  return r.data as T;
}
export async function waitFileTask(
  app: Application,
  taskId: string,
  observe?: (task: TaskRecord) => void,
) {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const task = data<Workspace>(await app.invoke({ operation: 'workspace.get' })).tasks.find(
      (t) => t.id === taskId,
    )!;
    observe?.(task);
    if (!['queued', 'running', 'cancelling'].includes(task.state)) return task;
    await new Promise<void>((r) => setTimeout(r, 40));
  }
  throw new Error('File task did not finish');
}
export async function verifyFileOperation(
  app: Application,
  evidenceId: string,
  path: string,
  expected: Buffer,
  destination: string,
) {
  const sha256 = createHash('sha256').update(expected).digest('hex');
  const hash = data<TaskRecord>(await app.invoke({ operation: 'files.hash', evidenceId, path }));
  const hashed = await waitFileTask(app, hash.id);
  assert.equal(hashed.state, 'succeeded', hashed.error);
  assert.equal(hashed.result, sha256);
  if (process.platform === 'win32' && hashed.fileOperation?.sourceFingerprint?.kind === 'file') {
    const ads = data<TaskRecord>(
      await app.invoke({
        operation: 'files.export',
        evidenceId,
        path,
        destination: hashed.fileOperation.sourcePath + ':mailuo',
      }),
    );
    const refused = await waitFileTask(app, ads.id);
    assert.equal(refused.state, 'failed');
    assert.match(refused.error!, /普通文件路径/);
  }
  const exported = data<TaskRecord>(
    await app.invoke({ operation: 'files.export', evidenceId, path, destination }),
  );
  const completed = await waitFileTask(app, exported.id);
  assert.equal(completed.state, 'succeeded', completed.error);
  assert.equal(completed.fileOperation?.result?.outputVerified, true);
  assert.equal(completed.result, sha256);
  assert.deepEqual(await readFile(destination), expected);
  const conflict = data<TaskRecord>(
    await app.invoke({ operation: 'files.export', evidenceId, path, destination }),
  );
  assert.equal((await waitFileTask(app, conflict.id)).state, 'failed');
  assert.deepEqual(await readFile(destination), expected);
  return sha256;
}
export async function findFile(app: Application, evidenceId: string, name: string) {
  const pending = [''];
  for (let i = 0; pending.length && i < 80; i++) {
    const page = data<FilePage>(
      await app.invoke({
        operation: 'files.list',
        evidenceId,
        path: pending.shift()!,
        pageSize: 500,
      }),
    );
    const file = page.items.find((item) => item.name.toLowerCase() === name.toLowerCase());
    if (file) return file;
    pending.push(
      ...page.items.filter((item) => item.kind === 'directory').map((item) => item.path),
    );
  }
  throw new Error(`Missing test file ${name}`);
}
export async function verifyLargeAndNtfs(cliPath: string, root: string) {
  const source = join(root, 'file-jobs-source');
  const workspace = join(root, 'file-jobs-workspace');
  await mkdir(source);
  await mkdir(workspace);
  await writeFile(join(source, 'empty.bin'), Buffer.alloc(0));
  const largeSize = 2 * 1024 ** 3;
  const handle = await open(join(source, 'large.bin'), 'wx');
  await handle.truncate(largeSize);
  await handle.close();
  // A short-request deadline, adjusted only after real process startup, tests that
  // a whole-file job is not tied to one long JSONL request.
  const sessions: { timeoutMs: number }[] = [];
  const native = new NativeEvidenceAdapter(workspace, cliPath, (executable, cwd) => {
    const options = { cwd, timeoutMs: 60_000 };
    sessions.push(options);
    return new LovelyCarveSession(executable, options);
  });
  const options = { dataRoot: workspace, repoRoot: resolve('.'), cliPath, nativePort: native };
  let app = await createApplication(options);
  const checks: string[] = [];
  try {
    const c = data<CaseRecord>(
      await app.invoke({ operation: 'cases.create', name: '真实单文件任务验收' }),
    );
    const evidence = data<EvidenceRecord>(
      await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: source }),
    );
    const empty = await findFile(app, evidence.id, 'empty.bin');
    await verifyFileOperation(
      app,
      evidence.id,
      empty.path,
      Buffer.alloc(0),
      join(root, 'empty-export.bin'),
    );
    checks.push('empty file hash/export/target conflict');
    const large = await findFile(app, evidence.id, 'large.bin');
    const expected = createHash('sha256');
    const zero = Buffer.alloc(1024 ** 2);
    for (let i = 0; i < 2048; i++) expected.update(zero);
    sessions.forEach((options) => (options.timeoutMs = 1000));
    const startedAt = Date.now();
    const task = data<TaskRecord>(
      await app.invoke({ operation: 'files.hash', evidenceId: evidence.id, path: large.path }),
    );
    let progressing = false;
    const completed = await waitFileTask(app, task.id, (task) => {
      if (BigInt(task.progress) > 0n && BigInt(task.progress) < BigInt(largeSize))
        progressing = true;
    });
    const largeElapsedMs = Date.now() - startedAt;
    assert.equal(completed.state, 'succeeded', completed.error);
    assert.equal(completed.result, expected.digest('hex'));
    assert(progressing, 'Real byte progress must be observable');
    assert(Date.now() - startedAt > 1000, 'Whole job must exceed a short-request timeout');
    sessions.forEach((options) => (options.timeoutMs = 60_000));
    checks.push('2 GiB SHA-256 exceeds 1s request deadline; actual intermediate progress');
    const cancelledTarget = join(root, 'cancelled-export.bin');
    const beforeCancellation = (await readdir(root)).sort();
    const cancel = data<TaskRecord>(
      await app.invoke({
        operation: 'files.export',
        evidenceId: evidence.id,
        path: large.path,
        destination: cancelledTarget,
      }),
    );
    let requested = false;
    // Request cancellation after the application/native job has begun.
    for (let i = 0; i < 100; i++) {
      const state = data<Workspace>(await app.invoke({ operation: 'workspace.get' })).tasks.find(
        (t) => t.id === cancel.id,
      )!;
      if (BigInt(state.progress) > 0n) {
        await app.invoke({ operation: 'tasks.cancel', taskId: cancel.id });
        requested = true;
        break;
      }
      await new Promise<void>((r) => setTimeout(r, 20));
    }
    assert(requested);
    assert.equal((await waitFileTask(app, cancel.id)).state, 'cancelled');
    assert(!(await readdir(root)).includes('cancelled-export.bin'));
    assert.deepEqual(
      (await readdir(root)).sort(),
      beforeCancellation,
      'Cancellation must remove its staging file too',
    );
    const beforeFiles = await readdir(source);
    const refused = data<TaskRecord>(
      await app.invoke({
        operation: 'files.export',
        evidenceId: evidence.id,
        path: empty.path,
        destination: join(source, 'forbidden.bin'),
      }),
    );
    assert.equal((await waitFileTask(app, refused.id)).state, 'failed');
    assert.deepEqual(await readdir(source), beforeFiles);
    await findFile(app, evidence.id, 'empty.bin');
    checks.push(
      'real cancellation removes staging; session remains browsable; evidence target refused',
    );
    const oldTask = data<TaskRecord>(
      await app.invoke({ operation: 'files.hash', evidenceId: evidence.id, path: large.path }),
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    const releasing = app.invoke({ operation: 'evidence.closeNative', evidenceId: evidence.id });
    const replacement = await findFile(app, evidence.id, 'empty.bin');
    data(await releasing);
    assert.equal((await waitFileTask(app, oldTask.id)).state, 'cancelled');
    data(
      await app.invoke({
        operation: 'files.preview',
        evidenceId: evidence.id,
        path: replacement.path,
      }),
    );
    checks.push('release cancels old generation; concurrently reopened session remains readable');
    // NTFS corpus is upstream synthetic data. Only copy/read it; never run its mount recipe.
    const ntfs = join(root, 'ntfs-testfs1.img');
    await cp(resolve('third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1'), ntfs);
    const ntfsEvidence = data<EvidenceRecord>(
      await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: ntfs }),
    );
    for (const [name, expected] of [
      ['file-with-12345', Buffer.from('12345')],
      ['1000-bytes-file', Buffer.from('12345'.repeat(200))],
    ] as const) {
      const file = await findFile(app, ntfsEvidence.id, name);
      await verifyFileOperation(
        app,
        ntfsEvidence.id,
        file.path,
        expected,
        join(root, `ntfs-${name}.bin`),
      );
    }
    checks.push('upstream synthetic NTFS resident/nonresident hash/export match generator recipe');
    await writeFile(
      'artifacts/file-job-samples-0.2.0.json',
      JSON.stringify(
        {
          largeBytes: String(largeSize),
          largeSha256: completed.result,
          largeElapsedMs,
          shortRequestTimeoutMs: 1000,
          observedIntermediateProgress: progressing,
          ntfsImageSha256: createHash('sha256')
            .update(await readFile(ntfs))
            .digest('hex'),
          ntfsRecipe: 'vendor/ntfs/testdata/create-testfs1.sh (read only; not executed)',
        },
        null,
        2,
      ) + '\n',
    );
    const before = data<FileOperationPage>(
      await app.invoke({ operation: 'files.operations', caseId: c.id }),
    );
    const shutdownNode = await findFile(app, evidence.id, 'large.bin');
    const shutdownTask = data<TaskRecord>(
      await app.invoke({
        operation: 'files.hash',
        evidenceId: evidence.id,
        path: shutdownNode.path,
      }),
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    await app.close();
    app = await createApplication({ dataRoot: workspace, repoRoot: resolve('.'), cliPath });
    const after = data<FileOperationPage>(
      await app.invoke({ operation: 'files.operations', caseId: c.id }),
    );
    assert.equal(after.total, before.total + 1);
    assert.equal(after.items.find((record) => record.id === shutdownTask.id)?.state, 'cancelled');
    assert.deepEqual(
      after.items.filter((record) => record.id !== shutdownTask.id),
      before.items,
    );
    checks.push(
      'application shutdown cancels active native job, saves outcome and releases sessions',
    );
    checks.push('all completed/cancelled/failed records survive application restart');
    return checks;
  } finally {
    await app.close();
  }
}
