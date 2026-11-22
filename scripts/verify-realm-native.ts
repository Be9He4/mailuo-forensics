/** Fixed CLI -> app Realm wire differential over pinned official test files.
 * This compares the same parser's native/app outputs; it is not an independent Realm parser oracle.
 */
import { mkdtemp, mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { createApplication } from '@application';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { findFile } from './verify-file-operations';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  fixtures = resolve('.work/realm-fixtures-core-f8752e1');
const provenance = JSON.parse(await readFile(join(fixtures, 'manifest.json'), 'utf8'));
const root = await mkdtemp(resolve('.work', 'realm-native-')),
  source = join(root, 'source');
await mkdir(source);
const sha = async (p: string) =>
  createHash('sha256')
    .update(await readFile(p))
    .digest('hex');
for (const f of provenance.files) {
  assert.equal(await sha(join(fixtures, f.name)), f.sha256);
  await copyFile(join(fixtures, f.name), join(source, f.name));
}
const bad = Buffer.alloc(24);
bad.write('T-DB', 16);
bad[20] = 23;
bad[21] = 0;
await writeFile(join(source, 'unsupported.synthetic.realm'), bad);
await writeFile(join(source, 'broken.synthetic.realm'), 'NOT_REALM');
const app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
const native = new LovelyCarveSession(
  process.env.MAILUO_LC_CLI ??
    resolve(
      'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli' +
        (process.platform === 'win32' ? '.exe' : ''),
    ),
  { timeoutMs: 60000 },
);
const call = async (operation: string, args: any = {}) => {
  const r = await app.invoke({ operation, ...args });
  assert(r.ok, JSON.stringify(r));
  return r.data as any;
};
// Independent wire normalization, deliberately not using the product schemas.
function normalize(v: any, key = '', parent: any = {}): any {
  if (Array.isArray(v))
    return key === 'rowNumbers' ? v.map(String) : v.map((x) => normalize(x, '', v));
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalize(x, k, v)]));
  if (
    v !== null &&
    [
      'index',
      'tableNumber',
      'rowCount',
      'bytesRead',
      'size',
      'targetTableNumber',
      'rowNumber',
      'originTableNumber',
      'originColumnNumber',
      'offset',
      'total',
    ].includes(key)
  )
    return String(v);
  if (key === 'value' && parent.kind === 'int') return String(v);
  return v;
}
try {
  const c = await call('cases.create', { name: 'REALM OFFICIAL CORPUS ACCEPTANCE' }),
    e = await call('evidence.addNative', { caseId: c.id, path: source });
  const opened = (await native.request('images open', { path: source })) as any,
    queue = [''],
    nodes: any[] = [];
  for (let i = 0; i < 10 && queue.length; i++) {
    const p = (await native.request('files list', {
      imageId: opened.id,
      parentId: queue.shift(),
      pageSize: 100,
    })) as any;
    nodes.push(...p.items);
    queue.push(...p.items.filter((n: any) => n.kind === 'dir').map((n: any) => n.id));
  }
  const results = [];
  for (const f of provenance.files) {
    const file = await findFile(app, e.id, f.name);
    assert(file);
    const args = { evidenceId: e.id, path: file.path },
      n = nodes.find((n) => n.name === f.name);
    assert(n);
    const raw = (await native.request('files realm get', {
      imageId: opened.id,
      nodeId: n.id,
    })) as any;
    const digest = await call('files.realmSchema', args);
    assert.deepEqual(digest.data, normalize(raw));
    assert.equal(digest.source.evidenceId, e.id);
    let totalRows = 0,
      pages = 0;
    const kinds = new Set<string>();
    for (const t of digest.data.tables) {
      if (t.error || t.rowCount === null) continue;
      const count = Number(t.rowCount);
      assert(Number.isSafeInteger(count) && count < 100000, 'Fixture exceeded planned bound');
      for (let offset = 0; offset < count; offset += 50) {
        const rawRows = (await native.request('files realm rows list', {
          imageId: opened.id,
          nodeId: n.id,
          tableNumber: BigInt(t.tableNumber),
          offset,
          limit: 50,
        })) as any;
        const rows = await call('files.realmRows', {
          ...args,
          tableNumber: t.tableNumber,
          offset: String(offset),
        });
        const data = {
          ...rows.data,
          rows: rows.data.rows.map(({ sourceRef, ...row }: any) => {
            assert.equal(sourceRef.basis, 'logical-only');
            assert.equal(sourceRef.recordBasis, 'realm-record');
            assert.equal(sourceRef.tableNumber, t.tableNumber);
            assert.equal(sourceRef.rowIndex, row.index);
            assert.equal(sourceRef.ranges, undefined);
            return row;
          }),
        };
        assert.deepEqual(data, normalize(rawRows));
        assert.equal(rows.data.rows.length, Math.min(50, count - offset));
        assert.equal(rows.data.total, t.rowCount);
        for (const row of rows.data.rows) for (const cell of row.cells) kinds.add(cell.kind);
        totalRows += rows.data.returned;
        pages++;
      }
      const end = await call('files.realmRows', {
        ...args,
        tableNumber: t.tableNumber,
        offset: '18446744073709551615',
      });
      assert.equal(end.data.offset, t.rowCount);
      assert.equal(end.data.returned, 0);
      assert.equal(end.requestedOffset, '18446744073709551615');
    }
    assert.equal(await sha(join(source, f.name)), f.sha256);
    results.push({
      name: f.name,
      sha256: f.sha256,
      tables: digest.data.tables.length,
      rowsCompared: totalRows,
      pagesCompared: pages,
      cellKindsObserved: [...kinds],
      nativeAppWireIdentical: true, // Native projection excluding the asserted app-only SourceRef.
      sourceRefsVerified: true,
      sourceUnchanged: true,
    });
  }
  for (const name of ['unsupported.synthetic.realm', 'broken.synthetic.realm']) {
    const file = await findFile(app, e.id, name);
    assert(file);
    const error = await app.invoke({
      operation: 'files.realmSchema',
      evidenceId: e.id,
      path: file.path,
    });
    assert(!error.ok, 'Invalid/unsupported fixture returned success');
    if (name === 'unsupported.synthetic.realm')
      assert(
        error.error.message.includes('Unsupported Realm format version'),
        'Wrong failure branch for format-version control',
      );
  }
  const result = {
    passed: true,
    root,
    caseId: c.id,
    evidenceId: e.id,
    corpusCommit: provenance.commit,
    results,
    parserOracleAvailable: false,
    verificationScope: 'fixed CLI vs app typed wire differential; original corpus not modified',
    syntheticUnsupportedAndCorruptRejected: true,
    newCollectionExecuted: false,
  };
  await writeFile(
    join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', `realm-${version}-native.json`),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result));
} finally {
  await native.close();
  await app.close();
}
