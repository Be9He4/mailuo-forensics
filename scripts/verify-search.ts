/** Real CLI search acceptance; all sources are disposable synthetic fixtures. */
import { mkdtemp, mkdir, writeFile, readFile, rm, cp, open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createApplication, type Application } from '@application';
import type {
  AppResponse,
  CaseRecord,
  EvidenceRecord,
  SearchPage,
  SearchRun,
  SearchLocation,
  TaskRecord,
} from '@contracts';
import { waitFileTask } from './verify-file-operations';
import { syntheticFat12 } from './synthetic-fat12';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
const data = <T>(r: AppResponse): T => {
  assert(r.ok, JSON.stringify(r));
  return r.data as T;
};
const root = await mkdtemp(join(tmpdir(), 'mailuo-search-030-'));
const version = JSON.parse(await readFile(resolve('package.json'), 'utf8')).version as string;
const source = join(root, 'source'),
  workspace = join(root, 'workspace');
await mkdir(join(source, 'nested'), { recursive: true });
const keyword = 'TOKEN_030';
const known = Buffer.from('prefix\nTOKEN_030 中文\nTOKEN_030 end');
await writeFile(join(source, 'nested', 'known-中文.txt'), known);
const unicode = Buffer.from('开头 关键词 结尾', 'utf16le');
await writeFile(join(source, 'unicode.bin'), unicode);
const cross = Buffer.concat([Buffer.alloc(4 * 1024 * 1024 - 3, 0x41), Buffer.from(keyword)]);
await writeFile(join(source, 'cross.bin'), cross);
const options = { dataRoot: workspace, repoRoot: resolve('.') };
const settings: { cwd: string; timeoutMs: number }[] = [];
async function application() {
  const cli = resolve(
    process.env.MAILUO_LC_CLI ??
      'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe',
  );
  const nativePort = new NativeEvidenceAdapter(workspace, cli, (exe, cwd) => {
    const opts = { cwd, timeoutMs: 60000 };
    settings.push(opts);
    return new LovelyCarveSession(exe, opts);
  });
  return createApplication({ ...options, nativePort });
}
let app: Application = await application();
const checks: string[] = [];
async function start(
  evidenceId: string,
  mode: 'name' | 'content',
  query: string,
  encoding: 'UTF-8' | 'UTF-16LE' = 'UTF-8',
) {
  const task = data<TaskRecord>(
    await app.invoke({ operation: 'searches.start', evidenceId, mode, query, encoding }),
  );
  const ended = await waitFileTask(app, task.id);
  assert.equal(ended.state, 'succeeded', ended.error);
  return task.id;
}
async function page(id: string, cursor: string | null = null, pageSize = 50) {
  return data<SearchPage>(
    await app.invoke({ operation: 'searches.page', searchId: id, cursor, pageSize }),
  );
}
try {
  const c = data<CaseRecord>(
    await app.invoke({ operation: 'cases.create', name: 'Synthetic search acceptance' }),
  );
  const e = data<EvidenceRecord>(
    await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: source }),
  );
  const nameId = await start(e.id, 'name', 'known');
  const names = await page(nameId, null, 1);
  assert.equal(names.items[0].name, 'known-中文.txt');
  const named = data<SearchLocation>(
    await app.invoke({ operation: 'searches.locate', searchId: nameId, hit: names.items[0].id }),
  );
  assert.equal(named.node.deleted, false);
  assert.equal(named.encoding, undefined);
  checks.push('filename index and nested node resolution without prior directory browsing');
  const id = await start(e.id, 'content', keyword);
  const hits = [];
  let cursor: string | null = null;
  do {
    const p = await page(id, cursor, 1);
    assert.equal(p.partial, false);
    hits.push(...p.items);
    cursor = p.nextCursor;
  } while (cursor);
  assert.equal(hits.length, 3);
  assert.equal(new Set(hits.map((h) => h.id)).size, 3);
  assert.deepEqual(
    hits
      .filter((h) => h.name === 'known-中文.txt')
      .map((h) => h.offset)
      .sort(),
    [String(known.indexOf(keyword)), String(known.lastIndexOf(keyword))].sort(),
  );
  const crossed = hits.find((h) => h.name === 'cross.bin')!;
  assert.equal(crossed.offset, String(cross.indexOf(keyword)));
  const selected = hits.find((h) => h.name === 'known-中文.txt')!;
  const location = data<SearchLocation>(
    await app.invoke({ operation: 'searches.locate', searchId: id, hit: selected.id }),
  );
  assert.equal(location.matchOffset, selected.offset);
  assert.equal(location.encoding, 'UTF-8');
  assert.equal(
    Buffer.from(location.preview.hex, 'hex')
      .subarray(
        Number(BigInt(selected.offset) - BigInt(location.preview.offset)),
        Number(BigInt(selected.offset) - BigInt(location.preview.offset)) + keyword.length,
      )
      .toString(),
    keyword,
  );
  const hash = data<TaskRecord>(
    await app.invoke({ operation: 'files.hash', evidenceId: e.id, path: location.node.path }),
  );
  const hashed = await waitFileTask(app, hash.id);
  assert.equal(hashed.state, 'succeeded');
  assert(hashed.fileOperation?.displayPath.endsWith('/nested/known-中文.txt'));
  const target = join(root, 'export.bin');
  const exp = data<TaskRecord>(
    await app.invoke({
      operation: 'files.export',
      evidenceId: e.id,
      path: location.node.path,
      destination: target,
    }),
  );
  assert.equal((await waitFileTask(app, exp.id)).state, 'succeeded');
  assert.deepEqual(await readFile(target), known);
  checks.push(
    'UTF-8 exact byte offsets, 4 MiB crossing, pagination, locate, hash and verified export',
  );
  const utfId = await start(e.id, 'content', '关键词', 'UTF-16LE');
  const utf = (await page(utfId)).items[0];
  assert.equal(utf.offset, String(unicode.indexOf(Buffer.from('关键词', 'utf16le'))));
  assert.equal(utf.length, '6');
  data(await app.invoke({ operation: 'searches.locate', searchId: utfId, hit: utf.id }));
  checks.push('UTF-16LE Chinese byte offsets and locate');
  await writeFile(join(source, 'added-known.txt'), 'new file');
  const refreshed = await start(e.id, 'name', 'known');
  assert.equal((await page(refreshed)).items.length, 2);
  checks.push('new filename visible after logical-directory index refresh');
  await app.close();
  app = await application();
  const history = data<SearchRun[]>(
    await app.invoke({ operation: 'searches.history', evidenceId: e.id }),
  );
  assert(history.some((r) => r.id === id));
  assert.equal((await page(id)).items.length, 3);
  assert.equal(
    (await app.invoke({ operation: 'searches.page', searchId: nameId, cursor: null, pageSize: 1 }))
      .ok,
    false,
  );
  checks.push(
    'restart history and offline persisted content hits; name history requires re-execution',
  );
  await writeFile(
    join(source, 'nested', 'known-中文.txt'),
    Buffer.from(known.toString().replaceAll(keyword, 'OTHER_030')),
  );
  const changed = await app.invoke({
    operation: 'searches.locate',
    searchId: id,
    hit: selected.id,
  });
  assert(!changed.ok);
  if (!changed.ok) assert.equal(changed.error.code, 'HIT_CHANGED');
  checks.push('changed historical content is rejected during locate');
  const ntfs = join(root, 'ntfs.img');
  await cp(resolve('third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1'), ntfs);
  const n = data<EvidenceRecord>(
    await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: ntfs }),
  );
  const nid = await start(n.id, 'content', '12345');
  assert((await page(nid)).items.length > 0);
  checks.push('upstream synthetic NTFS indexed content search');
  const fat = join(root, 'two-fat12.img');
  await writeFile(
    fat,
    syntheticFat12([Buffer.from('FAT12 SEARCH_A'), Buffer.from('FAT12 SEARCH_B')]),
  );
  const f = data<EvidenceRecord>(
    await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: fat }),
  );
  const fn = await start(f.id, 'name', 'known');
  let fc: string | null = null;
  const files = [];
  do {
    const p = await page(fn, fc, 1);
    files.push(...p.items);
    fc = p.nextCursor;
  } while (fc);
  assert.equal(files.length, 2);
  assert.equal(new Set(files.map((h) => h.nodeId)).size, 2);
  const fs = await start(f.id, 'content', 'FAT12 SEARCH');
  assert.equal((await page(fs)).items.length, 2);
  checks.push('two-volume FAT12 filename pagination and content matches');
  for (let i = 0; i < 21; i++) await start(f.id, 'content', 'FAT12 SEARCH');
  assert.equal((await page(fs)).expired, true);
  assert(
    data<SearchRun[]>(await app.invoke({ operation: 'searches.history', evidenceId: f.id })).some(
      (r) => r.id === fs,
    ),
  );
  checks.push(
    'native 20-search retention expires old hits explicitly while application summary remains',
  );
  const large = await open(join(source, 'large.bin'), 'wx');
  await large.truncate(512 * 1024 * 1024);
  await large.close();
  const pending = data<TaskRecord>(
    await app.invoke({
      operation: 'searches.start',
      evidenceId: e.id,
      mode: 'content',
      query: 'NOT_PRESENT',
      encoding: 'UTF-8',
    }),
  );
  const deadline = Date.now() + 30000;
  let observed = false;
  while (Date.now() < deadline) {
    const state = data<{ tasks: TaskRecord[] }>(
      await app.invoke({ operation: 'workspace.get' }),
    ).tasks.find((t) => t.id === pending.id)!;
    if (state.stage === '搜索内容' && state.state === 'running') {
      await page(pending.id);
      observed = true;
      await app.invoke({ operation: 'tasks.cancel', taskId: pending.id });
      break;
    }
    assert(
      ['running', 'cancelling'].includes(state.state),
      state.error ?? 'search finished before cancellation observation',
    );
    await new Promise((r) => setTimeout(r, 10));
  }
  assert(observed);
  assert.equal((await waitFileTask(app, pending.id)).state, 'cancelled');
  assert.equal((await page(pending.id)).partial, true);
  const early = data<TaskRecord>(
    await app.invoke({
      operation: 'searches.start',
      evidenceId: e.id,
      mode: 'content',
      query: 'NOT_PRESENT',
      encoding: 'UTF-8',
    }),
  );
  await app.invoke({ operation: 'tasks.cancel', taskId: early.id });
  assert.equal((await waitFileTask(app, early.id)).state, 'cancelled');
  checks.push(
    'real running search pagination does not orphan active task; running and immediate cancellation acknowledged',
  );
  const longer = await open(join(source, 'large.bin'), 'r+');
  await longer.truncate(2 * 1024 ** 3);
  await longer.close();
  settings.forEach((s) => (s.timeoutMs = 1000));
  const began = Date.now();
  const complete = await start(e.id, 'content', 'NOT_PRESENT');
  const elapsed = Date.now() - began;
  assert(elapsed > 1000, 'long search must outlast the short request deadline');
  assert.equal((await page(complete)).total, '0');
  assert.equal((await page(complete)).partial, false);
  checks.push(`2 GiB source scanned successfully in ${elapsed}ms with per-request deadline 1000ms`);
  const result = {
    passed: true,
    checks,
    limits:
      'Synthetic directory, invented two-volume FAT12, upstream NTFS and 2 GiB zero file; not all formats or real-device acceptance.',
  };
  await writeFile(
    resolve(
      process.env.MAILUO_SEARCH_VERIFICATION_OUTPUT ??
        `artifacts/search-${version}-verification.json`,
    ),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result));
} finally {
  await app.close();
  assert(root.startsWith(join(tmpdir(), 'mailuo-search-030-')));
  await rm(root, { recursive: true, force: true });
}
