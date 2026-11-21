/** Actual native cancellation/release and readable controlled-deletion NTFS export. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, open, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createApplication } from '@application';
import { waitFileTask } from './verify-file-operations';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const root = await mkdtemp(join(tmpdir(), 'mailuo-dir-life-')),
  source = join(root, 'source');
await mkdir(source);
await writeFile(join(source, 'later.txt'), 'LATER');
const largePath = join(source, '000-large.bin');
const handle = await open(largePath, 'wx');
await handle.truncate(512 * 1024 ** 2);
await handle.close();
const app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
const invoke = async (operation: string, args: any = {}): Promise<any> => {
  const r = await app.invoke({ operation, ...args } as any);
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
const checks: string[] = [];
try {
  const c = await invoke('cases.create', { name: 'Directory lifecycle real CLI' }),
    e = await invoke('evidence.addNative', { caseId: c.id, path: source });
  for (const release of [false, true]) {
    if (release) await invoke('files.list', { evidenceId: e.id, path: '' });
    const task = await invoke('files.exportDirectory', {
      evidenceId: e.id,
      path: '',
      destinationRoot: root,
    });
    for (let n = 0; ; n++) {
      const t = (await invoke('workspace.get')).tasks.find((t: any) => t.id === task.id);
      if (BigInt(t.batch?.bytes ?? '0') > 0n) break;
      assert.equal(t.state, 'running', JSON.stringify(t));
      assert(n < 2000);
      await new Promise((r) => setTimeout(r, 10));
    }
    if (release) await invoke('evidence.closeNative', { evidenceId: e.id });
    else await invoke('tasks.cancel', { taskId: task.id });
    const t = await waitFileTask(app, task.id);
    assert.equal(t.state, 'cancelled', JSON.stringify(t));
    const m = JSON.parse(await readFile(t.batch!.manifest!, 'utf8'));
    assert.equal(m.result.state, 'cancelled');
    assert.equal(
      m.result.items.find((i: any) => i.selection?.node.name === 'later.txt').state,
      'not-started',
    );
    checks.push(
      release
        ? 'actual release waits for cancellation and preserves manifest'
        : 'actual cancellation during 512MiB export prevents later files',
    );
  }
  await invoke('files.list', { evidenceId: e.id, path: '' });
  checks.push('fresh session remains usable after release');
  const fixture = resolve('.work/bitlocker-0.6.3-matrix/xts256');
  const oracle = JSON.parse(await readFile(join(fixture, 'oracle.json'), 'utf8'));
  const ntfs = await invoke('evidence.addNative', {
    caseId: c.id,
    path: join(fixture, 'dynamic.vhdx'),
  });
  await invoke('bitlocker.select', { evidenceId: ntfs.id, partitionId: 0 });
  const unlock = await waitFileTask(
    app,
    (
      await invoke('bitlocker.unlock', {
        evidenceId: ntfs.id,
        partitionId: 0,
        recoveryPassword: Array(8).fill('111111').join('-'),
      })
    ).id,
  );
  assert.equal(unlock.state, 'succeeded');
  for (let n = 0; ; n++) {
    const s = await invoke('bitlocker.status', { evidenceId: ntfs.id });
    if (s.partitions[0].indexState === 'ready') break;
    assert(n < 1200);
    await new Promise((r) => setTimeout(r, 50));
  }
  const task = await waitFileTask(
    app,
    (
      await invoke('files.exportDirectory', {
        evidenceId: ntfs.id,
        path: '',
        destinationRoot: root,
      })
    ).id,
  );
  const m = JSON.parse(await readFile(task.batch!.manifest!, 'utf8'));
  for (const expected of oracle.files) {
    const item = m.result.items.find(
      (i: any) => i.operation?.result?.node.name === expected.path.split('/').at(-1),
    );
    assert(item, expected.path);
    assert.equal(item.state, 'succeeded', JSON.stringify(item));
    assert.equal(item.operation.result.node.deleted, expected.deleted);
    assert.equal(
      createHash('sha256')
        .update(await readFile(item.operation.destination))
        .digest('hex'),
      expected.sha256,
    );
  }
  checks.push(
    'dynamic VHDX / XTS256 / 4Kn NTFS recursive export matches all 132 independent user-file oracles including deleted file',
  );
  await writeFile(
    `artifacts/directory-${version}-lifecycle.json`,
    JSON.stringify(
      { passed: true, root, checks, ntfsTask: task, ntfsIssues: m.result.issues },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, checks }));
} finally {
  await app.close();
  await unlink(largePath);
}
