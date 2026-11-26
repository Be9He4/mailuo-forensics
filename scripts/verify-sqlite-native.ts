/** Actual fixed CLI SQLite preflight. Owned synthetic database only; no host collection. */
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, writeFile, readFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createApplication } from '@application';
import { findFile } from './verify-file-operations';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { LovelyCarveSession } from '@adapters/lovelycarve';
const root = await mkdtemp(resolve('.work', 'sqlite-native-'));
const source = join(root, 'source');
await mkdir(source);
const build = join(root, 'build');
await mkdir(build);
const db = new DatabaseSync(join(build, 'known.sqlite'));
db.exec(
  "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE known(id INTEGER PRIMARY KEY, value TEXT, precise INTEGER, payload BLOB); INSERT INTO known VALUES(1,'合成 SQLite',9223372036854775807,x'0001ff');",
);
db.exec(
  "WITH RECURSIVE n(x) AS (VALUES(2) UNION ALL SELECT x+1 FROM n WHERE x<125) INSERT INTO known SELECT x,'row-'||x,-9223372036854775808,NULL FROM n; CREATE VIEW known_view AS SELECT id,value FROM known;",
);
const oracle = db.prepare('SELECT precise FROM known WHERE id=1');
oracle.setReadBigInts(true);
assert.equal(oracle.get()!.precise, 9223372036854775807n);
for (const suffix of ['', '-wal', '-shm'])
  await copyFile(join(build, 'known.sqlite' + suffix), join(source, 'known.sqlite' + suffix));
db.close();
// Use the U4/U5 non-database sample bytes unchanged; the plain sample is a
// separate copy of the existing WAL fixture, with its matching sidecars.
for (const suffix of ['', '-wal', '-shm'])
  await copyFile(join(source, 'known.sqlite' + suffix), join(source, 'sample.sqlite' + suffix));
assert.equal(
  (await readFile(join(source, 'sample.sqlite'))).subarray(0, 16).toString(),
  'SQLite format 3\0',
);
await writeFile(join(source, 'not-sqlite.sqlite'), 'fixture; schema not read');
await writeFile(join(source, 'truncated.sqlite'), 'SQLite format');
await copyFile(
  resolve('third-party/LovelyCarve/src-tauri/vendor/sqlite-core/tests/data/sqlcipher/enc_v4.db'),
  join(source, 'enc_v4.db'),
);
const files = [
  'known.sqlite',
  'known.sqlite-wal',
  'known.sqlite-shm',
  'sample.sqlite',
  'sample.sqlite-wal',
  'sample.sqlite-shm',
  'not-sqlite.sqlite',
  'truncated.sqlite',
  'enc_v4.db',
];
const hashes = async () =>
  Promise.all(
    files.map(async (f) =>
      createHash('sha256')
        .update(await readFile(join(source, f)))
        .digest('hex'),
    ),
  );
const before = await hashes();
const session = new LovelyCarveSession(
  process.env.MAILUO_LC_CLI ??
    resolve(
      'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli' +
        (process.platform === 'win32' ? '.exe' : ''),
    ),
  { timeoutMs: 60_000 },
);
try {
  const opened = (await session.request('images open', { path: source })) as any;
  let found: any;
  const queue = [''];
  for (let i = 0; i < 10 && queue.length && !found; i++) {
    const parentId = queue.shift()!;
    const page = (await session.request('files list', {
      imageId: opened.id,
      parentId,
      pageSize: 100,
    })) as any;
    found = page.items.find((n: any) => n.name === 'known.sqlite');
    if (found) found.parent = parentId;
    else queue.push(...page.items.filter((n: any) => n.kind === 'dir').map((n: any) => n.id));
  }
  assert(found);
  const args = { imageId: opened.id, nodeId: found.id, parentId: found.parent };
  const schema = await session.request('files sqlite get', args);
  const rows = await session.request('files sqlite rows list', {
    ...args,
    table: 'known',
    offset: 0,
    limit: 50,
  });
  await writeFile(join(root, 'result.json'), JSON.stringify({ schema, rows }, null, 2));
  assert((schema as any).sidecars.includes('known.sqlite-wal'));
  assert.equal((rows as any).total, 125);
} finally {
  await session.close();
}
const app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
const call = async (operation: string, args: any = {}) => {
  const r = await app.invoke({ operation, ...args });
  assert(r.ok, JSON.stringify(r));
  return r.data as any;
};
try {
  const c = await call('cases.create', { name: 'SYNTHETIC SQLITE WAL ACCEPTANCE' });
  const evidence = await call('evidence.addNative', { caseId: c.id, path: source });
  const file = await findFile(app, evidence.id, 'known.sqlite');
  assert(file);
  const args = { evidenceId: evidence.id, path: file.path };
  const digest = await call('files.sqliteSchema', args);
  assert.equal(digest.kind, 'schema');
  assert(digest.data.sidecars.includes('known.sqlite-wal'));
  assert.equal(digest.data.tables.find((t: any) => t.name === 'known').rowCount, '125');
  const first = await call('files.sqliteRows', { ...args, table: 'known', orderBy: 'id' });
  assert.equal(first.data.returned, 50);
  assert.equal(first.rowSources.length, first.data.rows.length);
  assert.equal(first.rowSources[0].basis, 'logical-only');
  assert.equal(first.rowSources[0].recordBasis, 'sqlite-record');
  assert.equal(first.rowSources[0].rowIndex, '0');
  assert.equal(first.rowSources[0].rowId, undefined);
  assert.equal(first.rowSources[0].ranges, undefined);
  assert.equal(first.data.total, '125');
  assert.equal(first.data.rows[0][2].value, '9223372036854775807');
  assert.equal(first.data.rows[1][2].value, '-9223372036854775808');
  assert.deepEqual(first.data.rows[0][3], { kind: 'blob', value: { size: '3' } });
  const middle = await call('files.sqliteRows', {
    ...args,
    table: 'known',
    orderBy: 'id',
    offset: '50',
  });
  assert.equal(middle.data.returned, 50);
  assert.equal(middle.data.rows[0][0].value, '51');
  const last = await call('files.sqliteRows', {
    ...args,
    table: 'known',
    orderBy: 'id',
    offset: '100',
  });
  assert.equal(last.data.returned, 25);
  assert.equal(last.data.rows[0][0].value, '101');
  const desc = await call('files.sqliteRows', {
    ...args,
    table: 'known',
    orderBy: 'id',
    descending: true,
  });
  assert.equal(desc.data.rows[0][0].value, '125');
  const empty = await call('files.sqliteRows', { ...args, table: 'known', offset: '125' });
  assert.equal(empty.data.returned, 0);
  const bad = await app.invoke({
    operation: 'files.sqliteRows',
    ...args,
    table: 'known',
    orderBy: 'NONEXISTENT_COLUMN',
  });
  assert(!bad.ok);
  const sqliteAt = async (name: string) => {
    const selected = await findFile(app, evidence.id, name);
    assert(selected);
    return { operation: 'files.sqliteSchema', evidenceId: evidence.id, path: selected.path };
  };
  const diagnostics = [];
  for (const name of ['not-sqlite.sqlite', 'truncated.sqlite', 'enc_v4.db']) {
    const result = await app.invoke(await sqliteAt(name));
    assert(!result.ok, name);
    assert.equal(result.error.sqliteFailure, 'format-unrecognized', JSON.stringify(result.error));
    assert(result.error.code && result.error.message);
    diagnostics.push({ name, ...result.error });
  }
  const enc = { ...(await sqliteAt('enc_v4.db')), formatHint: 'sqlcipher' };
  for (const key of [undefined, { passphrase: 'SYNTHETIC_WRONG_KEY' }]) {
    const result = await app.invoke({ ...enc, key });
    assert(!result.ok);
    assert.equal(result.error.sqliteFailure, 'key-required');
    assert.match(result.error.message, /^SQLITE_LOCKED:/);
    diagnostics.push(result.error);
  }
  const unlocked = await call('files.sqliteSchema', {
    ...enc,
    key: { passphrase: 'correct horse battery staple' },
  });
  assert.equal(unlocked.data.encrypted, true);
  assert.equal(unlocked.data.tables.find((t: any) => t.name === 't').rowCount, '3');
  assert.deepEqual(await hashes(), before);
  await writeFile(
    join(root, 'application-rows.json'),
    JSON.stringify([first, middle, last].flatMap((page) => page.data.rows)),
  );
  const version = JSON.parse(await readFile('package.json', 'utf8')).version;
  await writeFile(
    join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', `sqlite-${version}-native.json`),
    JSON.stringify(
      {
        passed: true,
        root,
        caseId: c.id,
        evidenceId: evidence.id,
        rows: 125,
        walRead: true,
        sourceFilesUnchanged: true,
        exactSignedIntegers: true,
        blobSizeOnly: true,
        boundedPages: [50, 50, 25, 0],
        sourceHashes: Object.fromEntries(files.map((name, index) => [name, before[index]])),
        descendingSort: true,
        invalidSortRejected: true,
        encryptedAccepted: true,
        diagnostics,
        deletedRecoveryAccepted: false,
        newHostCollectionExecuted: false,
      },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({
      passed: true,
      rows: 125,
      walRead: true,
      sourceFilesUnchanged: true,
      exactSignedIntegers: true,
    }),
  );
} finally {
  await app.close();
}
