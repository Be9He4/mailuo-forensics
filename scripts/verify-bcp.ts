/** Actual fixed CLI vs independent Python XML/text oracles on new synthetic cases. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, symlink, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '@application';
import { LovelyCarveSession } from '../packages/adapters/src/lovelycarve';
import { waitFileTask } from './verify-file-operations';
import { bcpCatalogSchema } from '@contracts';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  root = await mkdtemp(resolve('.work', 'bcp-')),
  source = join(root, 'sources');
execFileSync('python', [resolve('scripts/synthetic-bcp.py'), source], { stdio: 'inherit' });
const oracle = JSON.parse(await readFile(join(root, 'bcp-oracles.json'), 'utf8'));
const app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
async function call(operation: string, args: any = {}) {
  const r = await app.invoke({ operation, ...args });
  assert(r.ok, JSON.stringify(r));
  return r.data as any;
}
try {
  const c = await call('cases.create', { name: 'SYNTHETIC BCP A' }),
    b = await call('cases.create', { name: 'SYNTHETIC BCP B' }),
    e = await call('evidence.addNative', { caseId: c.id, path: join(source, 'indexed') });
  let catalog = await call('bcp.catalog', { evidenceId: e.id });
  assert.equal(
    catalog.data.datasets.find((d: any) => d.code === 'WA_MAIN').rows,
    oracle.declaredMain,
  );
  assert(catalog.notes.some((n: string) => n.includes('missing.bcp')));
  const cli = new LovelyCarveSession(
    process.env.MAILUO_LC_CLI ?? resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli' + (process.platform === 'win32' ? '.exe' : '')),
    { cwd: root },
  );
  try {
    const image = (await cli.request('images open', { path: join(source, 'indexed') })) as any;
    const raw = await cli.request('bcp tables list', { imageId: image.id });
    assert.deepEqual(catalog.data, bcpCatalogSchema.parse(raw));
  } finally {
    await cli.close();
  }
  const originalSnapshot = catalog.snapshotId;
  catalog.data.datasets[0].code = 'CALLER_MUTATION';
  const all = [],
    pages = [];
  let cursor = null;
  for (let n = 0; n < 4; n++) {
    const page = await call('bcp.rows', {
      evidenceId: e.id,
      snapshotId: originalSnapshot,
      code: 'WA_MAIN',
      cursor,
    });
    all.push(...page.data.rows.map((r: any) => r.values));
    pages.push(page);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  assert.deepEqual(all, oracle.expected);
  assert.deepEqual(
    pages.map((p) => p.data.rows.length),
    [100, 100, 5],
  );
  assert(pages[0].data.rows.some((r: any) => r.fileName === 'one.bcp'));
  assert(pages[0].data.rows.some((r: any) => r.fileName === 'two.bcp'));
  assert(pages[0].notes.some((n: string) => n.includes('列数')));
  assert(pages[2].notes.some((n: string) => n.includes('实际205')));
  const wrong = await app.invoke({
    operation: 'bcp.rows',
    evidenceId: e.id,
    snapshotId: originalSnapshot,
    code: 'WA_GBK',
    cursor: pages[0].nextCursor,
  });
  assert(!wrong.ok);
  assert.equal(wrong.error.code, 'BCP_CURSOR');
  const gbk = [],
    base = { evidenceId: e.id, snapshotId: originalSnapshot };
  let gbkCursor = null;
  for (let i = 0; i < 2; i++) {
    const p = await call('bcp.rows', { ...base, code: 'WA_GBK', cursor: gbkCursor });
    gbk.push(...p.data.rows.map((r: any) => r.values));
    gbkCursor = p.nextCursor;
  }
  assert.deepEqual(gbk, oracle.gbk);
  for (const code of ['WA_UNKNOWN', 'WA_MISSING', 'WA_LONG', 'NOT_A_TABLE']) {
    const failed = await app.invoke({ operation: 'bcp.rows', ...base, code });
    assert(!failed.ok, code);
    assert((await call('bcp.rows', { ...base, code: 'WA_MAIN' })).data.rows.length === 100);
  }
  const replacement = await call('bcp.rows', { ...base, code: 'WA_REPLACEMENT' });
  assert.equal(replacement.data.rows[0].values[0], 'bad\uFFFD');
  assert(replacement.notes.some((s: string) => s.includes('替换字符')));
  const eB = await call('evidence.addNative', { caseId: b.id, path: join(source, 'indexed') });
  const cross = await app.invoke({
    operation: 'bcp.rows',
    evidenceId: eB.id,
    snapshotId: originalSnapshot,
    code: 'WA_MAIN',
    cursor: pages[0].nextCursor,
  });
  assert(!cross.ok);
  assert.equal(cross.error.code, 'BCP_EXPIRED');
  const fresh = await call('bcp.catalog', { evidenceId: e.id });
  assert.notEqual(fresh.snapshotId, originalSnapshot);
  const stale = await app.invoke({ operation: 'bcp.rows', ...base, code: 'WA_MAIN' });
  assert(!stale.ok);
  assert.equal(stale.error.code, 'BCP_EXPIRED');
  await call('evidence.closeNative', { evidenceId: e.id });
  const old = await app.invoke({
    operation: 'bcp.rows',
    evidenceId: e.id,
    snapshotId: fresh.snapshotId,
    code: 'WA_MAIN',
  });
  assert(!old.ok);
  assert.equal(old.error.code, 'BCP_EXPIRED');
  const fallback = await call('evidence.addNative', {
      caseId: c.id,
      path: join(source, 'fallback'),
    }),
    fc = await call('bcp.catalog', { evidenceId: fallback.id }),
    fp = await call('bcp.rows', {
      evidenceId: fallback.id,
      snapshotId: fc.snapshotId,
      code: 'WA_FALLBACK',
    });
  assert.equal(fc.source.indexPresent, false);
  assert.equal(fc.data.totalRows, '3');
  // Without an index, file enumeration is the native filesystem order, not lexical order.
  // Check the exact content, source filename, and preserved order for the reported inventory.
  const fallbackData = new Map([
    ['one-WA_FALLBACK-a.bcp', [['a', '1'], ['b', '2']]],
    ['two-WA_FALLBACK-b.bcp', [['c', '3']]],
  ]);
  const files = bcpCatalogSchema.parse(fc.data).datasets.find((d) => d.code === 'WA_FALLBACK')!.files;
  assert.deepEqual(files.map(({ name }) => name).sort(), [...fallbackData.keys()]);
  assert.deepEqual(
    fp.data.rows.map(({ fileName, values }: { fileName: string; values: string[] }) => ({ fileName, values })),
    files.flatMap(({ name }) => fallbackData.get(name)!.map((values) => ({ fileName: name, values }))),
  );
  await call('evidence.closeNative', { evidenceId: fallback.id });
  for (const name of ['unsafe', 'empty', 'bad-index']) {
    const ev = await call('evidence.addNative', { caseId: c.id, path: join(source, name) }),
      failed = await app.invoke({ operation: 'bcp.catalog', evidenceId: ev.id });
    assert(!failed.ok, name);
    await call('evidence.closeNative', { evidenceId: ev.id });
  }
  const dup = await call('evidence.addNative', { caseId: c.id, path: join(source, 'duplicate') }),
    dc = await call('bcp.catalog', { evidenceId: dup.id });
  assert(dc.notes.some((n: string) => n.includes('重复')));
  assert(
    !(
      await app.invoke({
        operation: 'bcp.rows',
        evidenceId: dup.id,
        snapshotId: dc.snapshotId,
        code: 'WA_DUP',
      })
    ).ok,
  );
  await call('evidence.closeNative', { evidenceId: dup.id });
  const mut = await call('evidence.addNative', { caseId: c.id, path: join(source, 'mutable') }),
    mc = await call('bcp.catalog', { evidenceId: mut.id }),
    before = JSON.stringify(
      (await call('workspace.get')).evidence.find((v: any) => v.id === mut.id).sourceFingerprint,
    );
  await writeFile(join(source, 'mutable', 'data.bcp'), 'CONTROLLED_SOURCE_CHANGE\t2\n');
  const changed = await app.invoke({
    operation: 'bcp.rows',
    evidenceId: mut.id,
    snapshotId: mc.snapshotId,
    code: 'WA_MUTABLE',
  });
  assert(!changed.ok);
  assert(['BCP_SOURCE_CHANGED', 'SOURCE_CHANGED'].includes(changed.error.code));
  assert.equal(
    JSON.stringify(
      (await call('workspace.get')).evidence.find((v: any) => v.id === mut.id).sourceFingerprint,
    ),
    before,
  );
  await call('evidence.closeNative', { evidenceId: mut.id });
  // New linked input only: never change the normal indexed source.
  const linked = join(source, 'linked');
  await import('node:fs/promises').then((fs) => fs.mkdir(linked));
  await symlink(join(source, 'fallback'), join(linked, 'linked.bcp'), 'junction');
  const le = await call('evidence.addNative', { caseId: c.id, path: linked });
  const blocked = await app.invoke({ operation: 'bcp.catalog', evidenceId: le.id });
  assert(!blocked.ok);
  assert.equal(blocked.error.code, 'BCP_SOURCE');
  await call('evidence.closeNative', { evidenceId: le.id });
  const cc = await call('bcp.catalog', { evidenceId: e.id });
  const close = await call('cases.close', { caseId: c.id });
  assert.equal((await waitFileTask(app, close.id)).state, 'succeeded');
  const denied = await app.invoke({ operation: 'bcp.catalog', evidenceId: e.id });
  assert(!denied.ok);
  assert.equal(denied.error.code, 'CASE_CLOSED');
  await call('cases.open', { caseId: c.id });
  const expired = await app.invoke({
    operation: 'bcp.rows',
    evidenceId: e.id,
    snapshotId: cc.snapshotId,
    code: 'WA_MAIN',
  });
  assert(!expired.ok);
  assert.equal(expired.error.code, 'BCP_EXPIRED');
  for (const [path, expected] of Object.entries(oracle.files) as Array<[string, any]>) {
    if (path.startsWith('mutable/')) continue;
    const bytes = await readFile(join(source, path)),
      s = await stat(join(source, path), { bigint: true });
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.sha256);
    assert.equal(String(s.mtimeNs), expected.mtimeNs);
  }
  const db = new DatabaseSync(join(root, 'workspace', 'workspace.sqlite'), { readOnly: true });
  const schema = db.prepare('PRAGMA user_version').get()!.user_version;
  assert.equal(schema, 10);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM file_operations').get()!.n, 0);
  db.close();
  await writeFile(
    join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', `bcp-${version}-native.json`),
    JSON.stringify(
      {
        passed: true,
        root,
        source,
        caseId: c.id,
        otherCaseId: b.id,
        evidenceId: e.id,
        pages: [100, 100, 5],
        mainRows: 205,
        gbkRows: 105,
        nativeCatalogEqualsApplication: true,
        exactDeclaredCount: oracle.declaredMain,
        cursorCaseTableAndGenerationBound: true,
        sourceChangesRejectedWithoutRebaseline: true,
        negativeInputsExplicit: true,
        sourceShaAndTimesUnchanged: true,
        controlledMutableSourceExcludedFromStaticAudit: true,
        schema,
        newCollectionExecuted: false,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} finally {
  await app.close();
}
