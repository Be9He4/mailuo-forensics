/** Actual resident CLI, owned folder fixtures and independent exported-byte hashes. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApplication } from '@application';
async function waitFileTask(app: Awaited<ReturnType<typeof createApplication>>, id: string) {
  const deadline = Date.now() + 900_000;
  while (Date.now() < deadline) {
    const r = await app.invoke({ operation: 'workspace.get' });
    assert(r.ok);
    const task = (r.data as any).tasks.find((t: any) => t.id === id);
    if (!['running', 'cancelling'].includes(task.state)) return task;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('directory export deadline');
}
const root = await mkdtemp(join(tmpdir(), 'mailuo-directory-'));
const source = join(root, 'source');
await mkdir(join(source, 'nested', 'empty'), { recursive: true });
await writeFile(join(source, '中文.txt'), 'DIRECTORY_CHINESE_ORACLE');
await writeFile(join(source, 'nested', 'inside.bin'), Buffer.from([0, 255, 10, 40]));
for (let i = 0; i < 502; i++)
  await writeFile(join(source, `page-${String(i).padStart(3, '0')}.txt`), `PAGE_${i}`);
let app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
const invoke = async (operation: string, args: any = {}): Promise<any> => {
  const r = await app.invoke({ operation, ...args } as any);
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
const checks: string[] = [];
try {
  const c = await invoke('cases.create', { name: 'Recursive directory real CLI' });
  const e = await invoke('evidence.addNative', { caseId: c.id, path: source });
  const task = await waitFileTask(
    app,
    (await invoke('files.exportDirectory', { evidenceId: e.id, path: '', destinationRoot: root }))
      .id,
  );
  assert.equal(task.state, 'succeeded', JSON.stringify(task));
  assert.equal(task.journalKind, 'directory-export');
  assert.equal(task.batch?.total, 504);
  assert.equal(task.total, '504');
  const manifest = JSON.parse(await readFile(task.batch!.manifest!, 'utf8'));
  assert.equal(manifest.formatVersion, '2.0');
  assert.deepEqual(manifest.baseline, JSON.parse(await readFile('baseline.lock.json', 'utf8')));
  assert.equal(manifest.result.enumerationComplete, true);
  for (const item of manifest.result.items) {
    assert.equal(item.historySaved, true);
    assert.equal(item.operation.baselineRef, 'root');
    assert(!('baseline' in item.operation));
    const bytes = await readFile(item.operation.destination);
    const sha = createHash('sha256').update(bytes).digest('hex');
    assert.equal(sha, item.operation.result.sha256);
    assert.equal(item.operation.result.outputVerified, true);
    const originalName = item.operation.result.node.name;
    if (originalName.startsWith('page-'))
      assert.equal(bytes.toString(), `PAGE_${Number(originalName.slice(5, 8))}`);
    if (originalName === '中文.txt') assert.equal(bytes.toString(), 'DIRECTORY_CHINESE_ORACLE');
    if (originalName === 'inside.bin') assert.deepEqual(bytes, Buffer.from([0, 255, 10, 40]));
  }
  const empty = manifest.result.directories.find((d: any) => d.name === 'empty');
  assert(empty);
  assert.deepEqual(await readdir(join(task.batch!.destination!, empty.relativePath)), []);
  checks.push(
    '504 real files over 500-node page, nested/empty directories and Unicode preserved; all outputs independently rehashed',
  );
  const refused = await waitFileTask(
    app,
    (await invoke('files.exportDirectory', { evidenceId: e.id, path: '', destinationRoot: source }))
      .id,
  );
  assert.equal(refused.state, 'failed');
  assert.match(refused.error!, /证据源/);
  checks.push('evidence output boundary rejects directory creation');
  await app.close();
  app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
  const history = await invoke('evidence.operations', { evidenceId: e.id });
  assert.equal(history.total, 2);
  const summary = await invoke('evidence.operationSummaries', { evidenceId: e.id });
  const latest = summary.items.find((r: any) => r.id === task.id);
  assert(!('baseline' in latest) && !('items' in latest.result));
  const page = await invoke('exports.items', {
    id: task.id,
    evidenceId: e.id,
    page: 5,
    pageSize: 100,
  });
  assert.equal(page.total, 504);
  assert.deepEqual(
    page.items.map((item: any) => item.index),
    [500, 501, 502, 503],
  );
  assert.equal(history.items.find((r: any) => r.id === task.id).result.succeeded, 504);
  assert((await stat(task.batch!.manifest!)).isFile());
  checks.push('terminal root records survive restart including preflight failure');
  const version = JSON.parse(await readFile('package.json', 'utf8')).version;
  await writeFile(
    `artifacts/directory-${version}-native.json`,
    JSON.stringify({ passed: true, root, checks, task, records: history.total }, null, 2),
  );
  console.log(JSON.stringify({ passed: true, root, checks }));
} finally {
  await app.close();
}
