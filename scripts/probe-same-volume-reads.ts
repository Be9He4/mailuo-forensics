/** Observe whether two different evidence files on one volume can read concurrently. */
import assert from 'node:assert/strict';
import { mkdtemp, open, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplication } from '@application';
import type { AppRequest, CaseRecord, EvidenceRecord, TaskRecord, Workspace } from '@contracts';
import { syntheticFat12 } from './synthetic-fat12';

const root = await mkdtemp(resolve('.work/same-volume-reads-'));
const fixture = syntheticFat12([Buffer.from('MAILUO_SAME_VOLUME_PROBE\n')]);
const paths = [join(root, 'one.img'), join(root, 'two.img')];
const cliPath = resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe');
const app = await createApplication({
  dataRoot: join(root, 'workspace'),
  repoRoot: resolve('.'),
  cliPath,
});
const active = (task: TaskRecord) => task.state === 'running' || task.state === 'cancelling';
async function call<T>(request: AppRequest): Promise<T> {
  const response = await app.invoke(request);
  assert(response.ok, response.ok ? '' : JSON.stringify(response.error));
  return response.data as T;
}
async function taskStates(ids: string[]) {
  const workspace = await call<Workspace>({ operation: 'workspace.get' });
  return ids.map((id) => {
    const task = workspace.tasks.find((entry) => entry.id === id);
    assert(task);
    return task;
  });
}

let result;
try {
  const records = [];
  for (const [index, path] of paths.entries()) {
    const handle = await open(path, 'wx');
    try {
      await handle.writeFile(fixture);
      await handle.truncate(2 * 1024 ** 3);
    } finally {
      await handle.close();
    }
    const c = await call<CaseRecord>({
      operation: 'cases.create',
      name: `SYNTHETIC VOLUME PROBE ${index + 1}`,
    });
    records.push(
      await call<EvidenceRecord>({ operation: 'evidence.addNative', caseId: c.id, path }),
    );
  }
  const [first, second] = records;
  assert(first.sourceFingerprint && second.sourceFingerprint);
  assert.equal(first.sourceFingerprint.device, second.sourceFingerprint.device);
  assert.notEqual(first.sourceFingerprint.fileId, second.sourceFingerprint.fileId);

  const startHash = (evidenceId: string) =>
    app.invoke({ operation: 'evidence.hash', evidenceId, scope: 'source-file' });
  const started = await startHash(first.id);
  assert(started.ok);
  const taskOne = started.data as TaskRecord;
  const duplicate = await startHash(first.id);
  assert(!duplicate.ok && duplicate.error.code === 'FILE_TASK_BUSY');
  const contender = await startHash(second.id);
  let simultaneousProgress: { first: string; second: string } | undefined;
  let terminalStates: TaskRecord['state'][];
  const ids = [taskOne.id];
  if (contender.ok) ids.push((contender.data as TaskRecord).id);
  const deadline = performance.now() + 10_000;
  while (performance.now() < deadline) {
    const [a, b] = await taskStates(ids);
    if (!active(a) || !b || !active(b)) break;
    if (BigInt(a.progress) > 0n && BigInt(b.progress) > 0n) {
      simultaneousProgress = { first: a.progress, second: b.progress };
      break;
    }
    await delay(5);
  }
  for (const task of await taskStates(ids))
    if (active(task)) await call({ operation: 'tasks.cancel', taskId: task.id });
  const endDeadline = performance.now() + 10_000;
  for (;;) {
    const tasks = await taskStates(ids);
    if (tasks.every((task) => !active(task))) {
      terminalStates = tasks.map((task) => task.state);
      break;
    }
    assert(performance.now() < endDeadline, 'Owned tasks did not finish');
    await delay(10);
  }
  result = {
    kind: 'same-volume-source-hash-observation',
    logicalBytesPerSource: first.sourceFingerprint.size,
    distinctFileIds: true,
    equalVolumeIdentity: true,
    sameEvidenceRejected: duplicate.error.code,
    secondEvidenceAccepted: contender.ok,
    secondEvidenceError: contender.ok ? undefined : contender.error.code,
    simultaneousProgress,
    defaultLimitViolationObserved: simultaneousProgress !== undefined,
    terminalStates,
  };
} finally {
  await app.close();
  for (const path of paths)
    await unlink(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
}
await writeFile(
  join(root, 'same-volume-observation.json'),
  JSON.stringify(result, null, 2) + '\n',
  { flag: 'wx' },
);
console.log(JSON.stringify(result));
if (result.defaultLimitViolationObserved) process.exitCode = 2;
