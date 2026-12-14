import { compareText } from '@domain/event-order';
/** Real production application and resident CLI; owned fixtures only. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, unlink, open, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createApplication } from '@application';
import { findFile, waitFileTask } from './verify-file-operations';
const root = await mkdtemp(join(tmpdir(), 'mailuo-batch-'));
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const source = join(root, 'source');
await mkdir(source);
const expected = new Map([
  ['a.txt', Buffer.from('BATCH_REAL_ORACLE')],
  ['中文.txt', Buffer.from('批量导出\n')],
  ['empty.bin', Buffer.alloc(0)],
  ['x' + '🧪'.repeat(60) + '.txt', Buffer.from('UNICODE_FILENAME_ORACLE')],
]);
for (const [name, bytes] of expected) await writeFile(join(source, name), bytes);
await writeFile(join(source, 'missing.txt'), 'remove after enumeration');
const app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
const invoke = async (operation: string, args: any = {}): Promise<any> => {
  const response = await app.invoke({ operation, ...args } as any);
  assert(response.ok, JSON.stringify(response));
  return response.data;
};
const checks: string[] = [];
try {
  const c = await invoke('cases.create', { name: 'Batch real CLI' });
  const e = await invoke('evidence.addNative', { caseId: c.id, path: source });
  const nodes = [];
  for (const name of expected.keys()) nodes.push(await findFile(app, e.id, name));
  const missing = await findFile(app, e.id, 'missing.txt');
  await unlink(join(source, 'missing.txt'));
  const failed = await waitFileTask(
    app,
    (
      await invoke('files.batchHash', {
        evidenceId: e.id,
        paths: [nodes[0].path, missing.path, nodes[1].path, nodes[0].path],
      })
    ).id,
  );
  assert.equal(failed.state, 'failed', JSON.stringify(failed));
  assert.deepEqual(
    [failed.batch?.total, failed.batch?.completed, failed.batch?.succeeded, failed.batch?.failed],
    [3, 3, 2, 1],
  );
  checks.push('real disappeared file fails individually; later file succeeds; duplicate removed');
  const longOutput = process.platform === 'win32' ? join(root, 'output-'.repeat(13)) : root;
  if (longOutput !== root) await mkdir(longOutput);
  const exported = await waitFileTask(
    app,
    (
      await invoke('files.batchExport', {
        evidenceId: e.id,
        paths: nodes.map((n) => n.path),
        destinationRoot: longOutput,
      })
    ).id,
  );
  assert.equal(exported.state, 'succeeded', JSON.stringify(exported));
  const manifest = JSON.parse(await readFile(exported.batch!.manifest!, 'utf8'));
  if (process.platform === 'win32') {
    assert(manifest.items.some((item: any) => item.operation.destination.length >= 260));
    assert(manifest.items.every((item: any) => !item.operation.destination.startsWith('\\\\?\\')));
  }
  for (const item of manifest.items) {
    assert.equal(item.historySaved, true);
    const record = item.operation;
    const bytes = await readFile(record.destination);
    assert.deepEqual(bytes, expected.get(record.context.node.name));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.result.sha256);
    assert(record.result.outputVerified);
  }
  const refused = await waitFileTask(
    app,
    (
      await invoke('files.batchExport', {
        evidenceId: e.id,
        paths: [nodes[0].path],
        destinationRoot: source,
      })
    ).id,
  );
  assert.equal(refused.state, 'failed');
  assert(!(await readdir(source)).some((n) => n.startsWith('mailuo-export-')));
  checks.push(
    'empty/Chinese files export with independently rehashed manifest; evidence parent rejected before mkdir',
  );
  const largePath = join(source, 'large.bin');
  const large = await open(largePath, 'wx');
  await large.truncate(512 * 1024 * 1024);
  await large.close();
  await invoke('evidence.closeNative', { evidenceId: e.id });
  const big = await findFile(app, e.id, 'large.bin');
  const batch = await invoke('files.batchExport', {
    evidenceId: e.id,
    paths: [big.path, nodes[0].path],
    destinationRoot: root,
  });
  for (let n = 0; ; n++) {
    const t = (await invoke('workspace.get')).tasks.find((t: any) => t.id === batch.id);
    if (BigInt(t.batch?.bytes ?? '0') > 0n) break;
    assert.equal(t.state, 'running');
    assert(n < 1000);
    await new Promise((r) => setTimeout(r, 10));
  }
  const busy = await app.invoke({ operation: 'files.hash', evidenceId: e.id, path: big.path });
  assert(!busy.ok && busy.error.code === 'FILE_TASK_BUSY');
  await invoke('evidence.closeNative', { evidenceId: e.id });
  const stopped = await waitFileTask(app, batch.id);
  assert.equal(stopped.state, 'cancelled');
  const cancelled = JSON.parse(await readFile(stopped.batch!.manifest!, 'utf8'));
  assert.equal(cancelled.items[1].state, 'not-started');
  const retained = cancelled.items
    .filter((i: any) => i.state === 'succeeded')
    .map((i: any) => i.operation.destination.split(/[\\/]/).pop());
  assert.deepEqual(
    (await readdir(stopped.batch!.destination!)).sort(compareText),
    ['manifest.json', ...retained].sort(compareText),
  );
  await findFile(app, e.id, 'a.txt');
  checks.push(
    'actual byte progress, reserved evidence, release cancels current export and leaves later item unstarted; session reopens normally',
  );
  const history = await invoke('files.operations', { caseId: c.id, pageSize: 100 });
  assert(history.items.every((r: any) => r.batch && r.sourceFingerprint));
  await app.close();
  const restarted = await createApplication({
    dataRoot: join(root, 'workspace'),
    repoRoot: resolve('.'),
  });
  const persisted = await restarted.invoke({
    operation: 'files.operations',
    caseId: c.id,
    pageSize: 100,
  });
  assert(persisted.ok);
  assert.equal((persisted.data as any).total, history.total);
  assert((persisted.data as any).items.every((r: any) => r.batch));
  await restarted.close();
  checks.push(
    'batch ids, individual source/deletion metadata and terminal results persist across restart',
  );
  const result = {
    passed: true,
    version,
    root,
    checks,
    persistedOperations: history.total,
    scope:
      'Real CLI on owned folder, disappeared file, 512 MiB zero file and actual export cancellation; no protocol peer',
  };
  await writeFile(`artifacts/batch-${version}-native.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  await app.close();
}
