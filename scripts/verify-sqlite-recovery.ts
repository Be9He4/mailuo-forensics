/** Real fixed CLI recovery and SQLCipher fixtures; synthetic sources only. */
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, copyFile, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { createApplication } from '@application';
import { findFile } from './verify-file-operations';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const root = await mkdtemp(resolve('.work', 'sqlite-recovery-')),
  source = join(root, 'source');
await mkdir(source);
const path = join(source, 'deleted.sqlite');
const db = new DatabaseSync(path);
db.exec(
  'PRAGMA page_size=1024; PRAGMA secure_delete=OFF; CREATE TABLE recovered(id INTEGER PRIMARY KEY,note TEXT); BEGIN;',
);
const insert = db.prepare('INSERT INTO recovered VALUES(?,?)');
for (let i = 1; i <= 200; i++)
  insert.run(i, `DELETED_ROW_${String(i).padStart(3, '0')}_` + 'x'.repeat(180));
db.exec('COMMIT; DELETE FROM recovered WHERE id BETWEEN 11 AND 150;');
const live = new Set(
  db
    .prepare('SELECT note FROM recovered')
    .all()
    .map((r) => String(r.note)),
);
assert.equal(live.size, 60);
db.close();
const fixtureRoot = resolve(
  'third-party/LovelyCarve/src-tauri/vendor/sqlite-core/tests/data/sqlcipher',
);
for (const f of ['enc_v4.db', 'enc_v3.db', 'enc_rawkey.db'])
  await copyFile(join(fixtureRoot, f), join(source, f));
await writeFile(join(source, 'broken.sqlite'), 'SYNTHETIC_NOT_SQLITE');
const hash = async (p: string) =>
  createHash('sha256')
    .update(await readFile(p))
    .digest('hex');
const names = await readdir(source),
  before = await Promise.all(names.map((n) => hash(join(source, n))));
const app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
const call = async (operation: string, args: any = {}) => {
  const r = await app.invoke({ operation, ...args });
  assert(r.ok, JSON.stringify(r));
  return r.data as any;
};
try {
  const c = await call('cases.create', { name: 'SYNTHETIC SQLITE RECOVERY CIPHER' }),
    e = await call('evidence.addNative', { caseId: c.id, path: source });
  const args = async (name: string) => {
    const f = await findFile(app, e.id, name);
    assert(f);
    return { evidenceId: e.id, path: f.path };
  };
  const recovered = await call('files.sqliteRecovery', await args('deleted.sqlite'));
  assert.equal(recovered.kind, 'recovery');
  assert.equal(recovered.readBasis, 'native-recovery-read');
  for (const { sourceRef, page, offset, walFrame, overflowPages, rowid, link, origin } of recovered
    .data.records) {
    assert.equal(sourceRef.basis, 'logical-only');
    assert.equal(sourceRef.recordBasis, 'sqlite-recovery');
    assert.equal(sourceRef.page, page ?? undefined);
    assert.equal(sourceRef.pageOffset, offset ?? undefined);
    assert.equal(sourceRef.walFrame, walFrame ?? undefined);
    assert.equal(sourceRef.rowId, rowid ?? undefined);
    assert.deepEqual(sourceRef.overflowPages, overflowPages);
    assert.equal(sourceRef.link, link);
    assert.equal(sourceRef.origin, origin);
    assert.equal(sourceRef.ranges, undefined);
  }
  const markers = recovered.data.records
    .flatMap((r: any) =>
      r.values.filter((v: any) => v.kind === 'text').map((v: any) => String(v.value)),
    )
    .filter((s: string) => s.startsWith('DELETED_ROW_'));
  const recoveredIds = new Set<number>();
  for (const text of markers) {
    const id = Number(/^DELETED_ROW_(\d+)_/.exec(text)?.[1]);
    assert(id >= 11 && id <= 150, 'Live/unknown marker reported as recovered');
    recoveredIds.add(id);
  }
  assert(recoveredIds.size > 0, 'No known deleted marker recovered');
  const cipherResults = [];
  const rawFixtureSalt = (await readFile(join(source, 'enc_rawkey.db')))
    .subarray(0, 16)
    .toString('hex');
  for (const [name, key] of [
    ['enc_v4.db', { passphrase: 'correct horse battery staple' }],
    [
      'enc_v3.db',
      {
        passphrase: 'correct horse battery staple',
        compatibility: 3,
        pageSize: 1024,
        kdfIter: 64000,
      },
    ],
    [
      'enc_rawkey.db',
      { rawHexKey: '2b7e151628aed2a6abf7158809cf4f3c762e7160f38b4da56a784d9045190cfe' },
    ],
    [
      'enc_rawkey.db',
      {
        rawHexKey:
          '0x 2b7e151628aed2a6abf7158809cf4f3c762e7160f38b4da56a784d9045190cfe ' + rawFixtureSalt,
      },
    ],
  ] as const) {
    const encryptedArgs = await args(name);
    for (const badKey of [undefined, { passphrase: 'SYNTHETIC_WRONG_KEY' }]) {
      const bad = await app.invoke({
        operation: 'files.sqliteSchema',
        ...encryptedArgs,
        key: badKey,
      });
      assert(!bad.ok, 'Missing/wrong key returned success');
      assert(
        bad.error.message.includes('SQLITE_LOCKED'),
        'Database error unexpectedly invalidated the selected node',
      );
    }
    const digest = await call('files.sqliteSchema', { ...encryptedArgs, key });
    assert(digest.data.encrypted);
    const rows = await call('files.sqliteRows', {
      ...encryptedArgs,
      key,
      table: 't',
      orderBy: 'id',
    });
    assert.deepEqual(
      rows.data.rows.map((r: any) => r.map((v: any) => v.value)),
      [
        ['1', 'alpha', '100'],
        ['2', 'bravo', '200'],
        ['3', 'unicode-snow', '300'],
      ],
    );
    const saltedRaw =
      'rawHexKey' in key &&
      key.rawHexKey.trim().replace(/^0x/, '').replace(/\s/g, '').length === 96;
    if (saltedRaw) {
      const rejected = await app.invoke({
        operation: 'files.sqliteRecovery',
        ...encryptedArgs,
        key,
      });
      assert(
        !rejected.ok &&
          rejected.error.code === 'unsupportedFormat' &&
          rejected.error.message.includes('salt'),
      );
      const stillReadable = await call('files.sqliteRows', { ...encryptedArgs, key, table: 't' });
      assert.equal(stillReadable.data.total, '3');
    } else {
      const recovery = await call('files.sqliteRecovery', { ...encryptedArgs, key });
      assert.equal(typeof recovery.data.cipher, 'string');
    }
    cipherResults.push({
      name,
      profile:
        'rawHexKey' in key
          ? `raw-${key.rawHexKey.trim().replace(/^0x/, '').replace(/\s/g, '').length}`
          : 'compatibility' in key
            ? 'passphrase-v3-explicit-params'
            : 'passphrase-v4',
      sha256: await hash(join(source, name)),
      schemaAndRows: true,
      recoveryDecryption: !saltedRaw,
      saltedRawRecoveryUnsupported: saltedRaw,
      noKeyAndWrongKeyRejected: true,
    });
  }
  const broken = await app.invoke({
    operation: 'files.sqliteRecovery',
    ...(await args('broken.sqlite')),
  });
  assert(!broken.ok, 'Corrupt database returned empty success');
  assert.deepEqual(await Promise.all(names.map((n) => hash(join(source, n)))), before);
  await writeFile(join(root, 'recovery-result.json'), JSON.stringify(recovered, null, 2));
  const result = {
    passed: true,
    root,
    caseId: c.id,
    evidenceId: e.id,
    knownDeletedRows: 140,
    knownRecoveredUnique: recoveredIds.size,
    knownUnrecoveredRows: 140 - recoveredIds.size,
    allKnownDeletedRecovered: recoveredIds.size === 140,
    verificationScope:
      'pipeline and known-marker comparison; not complete recovery or zero false positives for all candidates',
    returnedCandidates: recovered.data.records.length,
    omitted: recovered.data.omitted,
    liveMarkersReturned: 0,
    cipherFixtures: cipherResults,
    fixtureProvenance:
      'upstream SQLCipher 4.17 generated test corpus; exact commands in tests/data/README.md',
    sourceFilesUnchanged: true,
    corruptRecoveryRejected: true,
    newCollectionExecuted: false,
  };
  await writeFile(
    join(
      process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts',
      `sqlite-${version}-recovery-native.json`,
    ),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result));
} finally {
  await app.close();
}
