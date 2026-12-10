import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rename,
  symlink,
  readdir,
  rmdir,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createApplication } from '../packages/application/src/index.ts';
import { NativeEvidenceAdapter } from '../packages/adapters/src/native-evidence.ts';
import { LovelyCarveSession } from '../packages/adapters/src/lovelycarve.ts';
import { waitFileTask, findFile } from '../scripts/verify-file-operations.ts';
const root = await mkdtemp(join(tmpdir(), 'mailuo-review-020-'));
const workspace = join(root, 'workspace'),
  source = join(root, 'source'),
  output = join(root, 'output');
await Promise.all([mkdir(workspace), mkdir(source), mkdir(output)]);
await writeFile(join(source, 'known.txt'), 'CONTROLLED REVIEW SYNTHETIC BYTES');
let swap = false;
const cli = resolve(
  process.env.MAILUO_LC_CLI ?? 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe',
);
class ControlledSession extends LovelyCarveSession {
  override async request(command: string, args: Record<string, unknown> = {}) {
    if (swap && command === 'files jobs create') {
      swap = false;
      await rename(output, output + '-original');
      await symlink(source, output, 'junction');
    }
    return super.request(command, args);
  }
}
const native = new NativeEvidenceAdapter(
  workspace,
  cli,
  (exe, cwd) => new ControlledSession(exe, { cwd }),
);
const app = await createApplication({
  dataRoot: workspace,
  repoRoot: resolve('.'),
  nativePort: native,
});
const data = (r: any): any => {
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
try {
  const c = data(await app.invoke({ operation: 'cases.create', name: 'Synthetic review only' }));
  const e = data(await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: source }));
  const node = await findFile(app, e.id, 'known.txt');
  swap = true;
  const originalEntries = await readdir(source);
  const destination = join(output, 'export.txt');
  const started = data(
    await app.invoke({ operation: 'files.export', evidenceId: e.id, path: node.path, destination }),
  );
  const task = await waitFileTask(app, started.id);
  assert.equal(task.state, 'failed');
  assert.match(task.error!, /EXPORT_TARGET_CHANGED/);
  assert.equal(task.fileOperation?.result, undefined);
  assert.deepEqual(await readdir(source), originalEntries);
  await rmdir(output);
  await rename(output + '-original', output);
  const retry = data(
    await app.invoke({ operation: 'files.export', evidenceId: e.id, path: node.path, destination }),
  );
  const completed = await waitFileTask(app, retry.id);
  assert.equal(completed.state, 'succeeded', completed.error);
  assert.equal(completed.fileOperation?.result?.outputVerified, true);
  assert.equal(await readFile(destination, 'utf8'), 'CONTROLLED REVIEW SYNTHETIC BYTES');
  await rename(output, output + '-released');
  const result = {
    passed: true,
    scenario: 'destination-parent junction replacement after target validation',
    taskState: task.state,
    error: task.error,
    evidenceEntriesUnchanged: true,
    savedState: task.fileOperation?.state,
    healthySessionRetry: completed.state,
    parentRenameAfterSuccess: true,
  };
  await writeFile(resolve('artifacts/output-boundary-0.2.1.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  await app.close();
  // Remove only this generated junction, then the generated temporary workspace.
  await rmdir(output).catch(() => undefined);
  assert(root.startsWith(join(tmpdir(), 'mailuo-review-020-')));
  await rm(root, { recursive: true, force: true });
}
