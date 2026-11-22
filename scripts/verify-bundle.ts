import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createApplication } from '@application';
import { DatabaseSync } from 'node:sqlite';
import { makeBundle, digest } from '../tests/bundle-fixture';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  root = await mkdtemp(resolve('.work', `bundle-${version}-`));
let app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
async function call(r: any): Promise<any> {
  const v = await app.invoke(r);
  assert(v.ok, JSON.stringify(v));
  return v.data;
}
async function wait(caseId: string, bundleId: string): Promise<any> {
  for (let n = 0; n < 2400; n++) {
    const r = await call({ operation: 'acquisition.bundle', caseId, bundleId });
    if (r.record.state !== 'running') return r;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('bundle timeout');
}
async function importAt(caseId: string, path: string) {
  const task = await call({ operation: 'acquisition.importBundle', caseId, path });
  return wait(caseId, task.bundleId);
}
try {
  const caseId = (await call({ operation: 'cases.create', name: '附件合成验收' })).id;
  const source = join(root, 'normal');
  const expected = await makeBundle(source, { count: 105 });
  const good = await importAt(caseId, source);
  assert.equal(good.record.state, 'complete', JSON.stringify(good.record));
  assert.equal(good.run.origin, 'external');
  assert.equal(good.run.executableSha256, undefined);
  const common = { caseId, bundleId: good.record.id };
  const page = await call({ operation: 'acquisition.attachments', ...common });
  assert.equal(page.total, 110);
  assert.equal(page.items.length, 50);
  const all = [];
  for (let p = 0; p < 3; p++)
    all.push(...(await call({ operation: 'acquisition.attachments', ...common, page: p })).items);
  for (const item of all) {
    const bytes = await readFile(item.destination);
    assert.equal(digest(bytes), item.actualSha256);
    assert.deepEqual(bytes, expected.get(item.relativePath));
  }
  assert.equal(
    (await call({ operation: 'acquisition.raw', caseId, reportId: good.record.reportId })).raw,
    expected.get('report.json')!.toString('utf8'),
  );
  const other = (await call({ operation: 'cases.create', name: '隔离案件' })).id;
  assert.equal(
    (await app.invoke({ operation: 'acquisition.bundle', ...common, caseId: other })).ok,
    false,
  );
  assert.equal(
    (await app.invoke({ operation: 'acquisition.attachments', ...common, caseId: other })).ok,
    false,
  );
  assert.equal((await call({ operation: 'workspace.get' })).evidence.length, 0);
  const badPath = join(root, 'bad');
  await makeBundle(badPath);
  await writeFile(join(badPath, 'evidence/中文 空格.txt'), 'CHANGED');
  await writeFile(join(badPath, 'extra.txt'), 'UNLISTED');
  let manifest = await readFile(join(badPath, 'manifest_sha256.txt'), 'utf8');
  manifest += `missing.bin\t10\t${'0'.repeat(64)}\r\n../outside.txt\t1\t${'0'.repeat(64)}\r\n`;
  await writeFile(join(badPath, 'manifest_sha256.txt'), manifest);
  const bad = await importAt(caseId, badPath);
  const taskWorkspace = await call({ operation: 'workspace.get' });
  const partialTask = taskWorkspace.tasks.find((t: any) => t.bundleId === bad.record.id);
  assert.equal(partialTask.state, 'partial');
  assert.equal(partialTask.sourceState, 'partial');
  assert.equal(partialTask.error, bad.record.issues.join('；'));
  assert(partialTask.result);
  assert.equal(bad.record.state, 'partial');
  assert(bad.record.reportId);
  const badRows = (
    await call({ operation: 'acquisition.attachments', caseId, bundleId: bad.record.id })
  ).items;
  for (const state of ['mismatch', 'missing', 'unsafe', 'unlisted'])
    assert(
      badRows.some((i: any) => i.status === state),
      state,
    );
  const mismatch = badRows.find((i: any) => i.status === 'mismatch');
  assert.equal(await readFile(mismatch.destination, 'utf8'), 'CHANGED');
  const legacyPath = join(root, 'legacy');
  await makeBundle(legacyPath, { legacy: true });
  const legacy = await importAt(caseId, legacyPath);
  assert.equal(legacy.record.state, 'partial');
  assert.equal(legacy.record.manifestState, 'verified');
  assert.equal(legacy.record.exportWarnings, null);
  await app.close();
  app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
  assert.equal(
    (await call({ operation: 'acquisition.bundle', ...common })).record.state,
    'complete',
  );
  for (const [name, b] of expected)
    assert.deepEqual(await readFile(join(source, ...name.split('/'))), b);
  const auditDb = new DatabaseSync(join(root, 'workspace', 'workspace.sqlite'), { readOnly: true });
  const schema = Number(auditDb.prepare('PRAGMA user_version').get()!.user_version);
  auditDb.close();
  assert.equal(schema, 10);
  await writeFile(
    `artifacts/bundle-${version}-api.json`,
    JSON.stringify(
      {
        passed: true,
        checks: [
          'real CLI directory session and verified export, no user evidence registration',
          '110 files, 50-row pagination, byte-for-byte output and BOM report preserved',
          'mismatch copied, missing/unsafe/unlisted separate, valid report retained',
          'partial native bundle result and issues preserved in task outcome',
          'legacy warning unknown, case isolation, restart and source bytes unchanged',
        ],
        privateWorkspace: root.split(/[\\/]/).at(-1),
        native: true,
        schema,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, files: 110 }));
} finally {
  await app.close();
}
