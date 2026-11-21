/** Independent post-run source hash/time audit, skips content reads of rejected sparse files. */
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  meta = JSON.parse(await readFile(`artifacts/media-${version}-native.json`, 'utf8')),
  oracle = JSON.parse(await readFile(join(meta.root, 'fixture-oracles.json'), 'utf8')),
  files = [];
for (const [name, record] of Object.entries(oracle.files) as Array<[string, any]>) {
  const path = join(meta.source, name),
    s = await stat(path, { bigint: true });
  assert.equal(String(s.size), record.bytes);
  assert.equal(String(s.mtimeNs), record.mtimeNs);
  if (record.sha256) {
    const hash = createHash('sha256');
    for await (const bytes of createReadStream(path)) hash.update(bytes);
    assert.equal(hash.digest('hex'), record.sha256);
  }
  files.push({
    name,
    bytes: record.bytes,
    sha256: record.sha256 ?? null,
    mtimeUnchanged: true,
    contentHashed: !!record.sha256,
  });
}
const db = new DatabaseSync(join(meta.root, 'workspace', 'workspace.sqlite'), { readOnly: true });
assert([7, 8].includes(Number(db.prepare('PRAGMA user_version').get()!.user_version)));
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM file_operations').get()!.n, 0);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM collection_jobs').get()!.n, 0);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cases').get()!.n, 2);
db.close();
await writeFile(
  `artifacts/media-${version}-source-audit.json`,
  JSON.stringify(
    {
      passed: true,
      root: meta.root,
      files,
      schema: 7,
      noPersistedFileExports: true,
      noCollectionJobs: true,
      newCollectionExecuted: false,
    },
    null,
    2,
  ),
);
console.log(JSON.stringify({ passed: true }));
