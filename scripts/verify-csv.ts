/** Real fixed CLI + application; Python stdlib csv supplies compatible-subset content oracles. */
import { mkdtemp, mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { createApplication } from '@application';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { findFile, waitFileTask } from './verify-file-operations';
const root = await mkdtemp(resolve('.work', 'csv-')),
  source = join(root, 'source');
const generated = spawnSync('python', ['scripts/synthetic-csv.py', source], { encoding: 'utf8' });
assert.equal(generated.status, 0, generated.stderr);
console.log(generated.stdout.trim());
const oracle = JSON.parse(await readFile(join(root, 'csv-oracles.json'), 'utf8'));
const app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
const native = new LovelyCarveSession(
  process.env.MAILUO_LC_CLI ?? resolve(
    'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli' + (process.platform === 'win32' ? '.exe' : ''),
  ),
  { cwd: root, timeoutMs: 120000 },
);
async function call(operation: string, args: any = {}) {
  const r = await app.invoke({ operation, ...args });
  assert(r.ok, JSON.stringify(r));
  return r.data as any;
}
async function rejected(operation: string, args: any) {
  const r = await app.invoke({ operation, ...args });
  assert(!r.ok, 'Expected explicit error');
  return r;
}
try {
  const c = await call('cases.create', { name: 'SYNTHETIC CSV A' }),
    b = await call('cases.create', { name: 'SYNTHETIC CSV B' }),
    e = await call('evidence.addNative', { caseId: c.id, path: source });
  const otherSource = join(root, 'other-source');
  await mkdir(otherSource);
  await writeFile(join(otherSource, 'other.csv'), 'OTHER,CASE\n');
  const other = await call('evidence.addNative', { caseId: b.id, path: otherSource });
  const otherFile = await findFile(app, other.id, 'other.csv');
  assert(otherFile);
  const nodes: Record<string, any> = {},
    results = [];
  for (const name of Object.keys(oracle.files)) {
    nodes[name] = await findFile(app, e.id, name);
    assert(nodes[name]);
  }
  const opened = (await native.request('images open', { path: source })) as any;
  const queue = [''],
    directNodes: any[] = [];
  for (let i = 0; i < 10 && queue.length; i++) {
    const p = (await native.request('files list', {
      imageId: opened.id,
      parentId: queue.shift(),
      pageSize: 100,
    })) as any;
    directNodes.push(...p.items);
    queue.push(...p.items.filter((n: any) => n.kind === 'dir').map((n: any) => n.id));
  }
  for (const [name, expected] of Object.entries(oracle.cases) as [string, any][]) {
    const n = directNodes.find((n) => n.name === name);
    assert(n);
    const args = { evidenceId: e.id, path: nodes[name].path, delimiter: expected.delimiter };
    const raw = (await native.request('files csv get', {
      imageId: opened.id,
      nodeId: n.id,
      delimiter: expected.delimiter,
    })) as any;
    const r = await call('files.csv', args);
    assert.deepEqual(r.data, {
      ...raw,
      colCount: String(raw.colCount),
      totalRows: String(raw.totalRows),
    });
    assert.deepEqual(r.data.rows, expected.rows, name);
    assert.equal(r.data.delimiter, expected.delimiter);
    assert.equal(r.data.sniffed, false);
    assert.equal(r.source.evidenceId, e.id);
    assert.equal(r.node.size, oracle.files[name].bytes);
    assert.deepEqual(r.node.timestamps, nodes[name].raw.timestamps);
    const auto = await call('files.csv', { ...args, delimiter: 'auto' });
    assert.equal(auto.data.delimiter, expected.autoDelimiter, name);
    assert.equal(auto.data.sniffed, true);
    results.push({
      name,
      rows: r.data.rows.length,
      delimiter: r.data.delimiter,
      independentPythonContentEqual: true,
      nativeAppWireEqual: true,
    });
  }
  const mainArgs = { evidenceId: e.id, path: nodes['main.csv'].path };
  const explicitWrong = await call('files.csv', { ...mainArgs, delimiter: '|' });
  assert(explicitWrong.data.colCount !== '3');
  assert(!explicitWrong.data.sniffed);
  const invalid = await call('files.csv', { evidenceId: e.id, path: nodes['invalid.csv'].path });
  assert.deepEqual(invalid.data.rows, [
    ['a', 'b'],
    ['1', '\uFFFD'],
  ]);
  assert(invalid.notes.some((n: string) => n.includes('结果含替换')));
  const unclosed = await call('files.csv', {
    evidenceId: e.id,
    path: nodes['unterminated.csv'].path,
  });
  assert.deepEqual(unclosed.data.rows, [['a', 'b'], ['open,value']]);
  assert(!unclosed.data.truncatedBytes);
  const emptyQuoted = await call('files.csv', {
    evidenceId: e.id,
    path: nodes['empty-quoted.csv'].path,
  });
  assert.deepEqual(emptyQuoted.data.rows, []);
  assert(emptyQuoted.notes.some((n: string) => n.includes('空引号')));
  const many = await call('files.csv', { evidenceId: e.id, path: nodes['many.csv'].path });
  assert.equal(many.data.totalRows, '50003');
  assert.equal(many.data.rows.length, 50000);
  assert(many.data.truncatedRows);
  assert(!many.data.truncatedBytes);
  assert.deepEqual(many.data.rows[49999], ['49999', 'v49999']);
  const capped = await call('files.csv', { evidenceId: e.id, path: nodes['capped.csv'].path });
  assert.equal(capped.data.totalRows, '50004');
  assert.equal(capped.data.rows.length, 50000);
  assert(capped.data.truncatedRows && capped.data.truncatedBytes);
  await rejected('files.csv', { ...mainArgs, delimiter: ',;' });
  await rejected('files.csv', { ...mainArgs, path: otherFile.path });
  await rejected('files.csv', { ...mainArgs, path: 'C:\\arbitrary.csv' });
  const dirNode = (await call('files.list', { evidenceId: e.id })).items.find(
    (n: any) => n.kind === 'directory',
  );
  assert(dirNode);
  await rejected('files.csv', { evidenceId: e.id, path: dirNode.path });
  const before = JSON.stringify((await call('workspace.get')).evidence);
  const close = await call('cases.close', { caseId: c.id });
  assert.equal((await waitFileTask(app, close.id)).state, 'succeeded');
  await rejected('files.csv', mainArgs);
  await call('cases.open', { caseId: c.id });
  await rejected('files.csv', mainArgs); // no silent reuse of old native nodes
  const refreshed = await findFile(app, e.id, 'main.csv');
  assert(refreshed);
  assert.equal(
    (await call('files.csv', { ...mainArgs, path: refreshed.path })).data.totalRows,
    '125',
  );
  assert.equal(JSON.stringify((await call('workspace.get')).evidence), before);
  for (const [name, expected] of Object.entries(oracle.files) as [string, any][]) {
    const p = join(source, name),
      s = await stat(p, { bigint: true });
    assert.equal(
      createHash('sha256')
        .update(await readFile(p))
        .digest('hex'),
      expected.sha256,
    );
    assert.equal(String(s.mtimeNs), expected.mtimeNs);
  }
  const db = new DatabaseSync(join(root, 'workspace', 'workspace.sqlite'), { readOnly: true });
  const schema = db.prepare('PRAGMA user_version').get()!.user_version;
  assert.equal(schema, 10);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM file_operations').get()!.n, 0);
  db.close();
  await writeFile(
    join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', 'csv-0.10.0-native.json'),
    JSON.stringify(
      {
        passed: true,
        root,
        caseId: c.id,
        otherCaseId: b.id,
        evidenceId: e.id,
        mainNode: refreshed.path,
        results,
        rowCap: { actual: '50003', returned: 50000 },
        byteCap: { prefixBytes: 16777216, totalRows: capped.data.totalRows, returned: 50000 },
        knownEmptyQuotedLimitationReproduced: true,
        invalidUtf8ReplacementPreserved: true,
        unclosedQuotesPermissive: true,
        ownershipAndCloseRejected: true,
        sourceShaAndTimesUnchanged: true,
        schema,
        fileOperations: 0,
        newCollectionExecuted: false,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, results: results.length }));
} finally {
  await native.close();
  await app.close();
}
