/** Differential against the fixed CLI, with deterministic timestamp and evidence-integrity assertions. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '@application';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import type {
  CaseBookmark,
  CaseRecord,
  EvidenceRecord,
  FilePage,
  FileRecord,
  TimezoneState,
  TaskRecord,
} from '@contracts';
import { makeTimezoneFixtures, timezoneFixtureFraction } from './lc20-timezone-fixtures';
import { waitFileTask } from './verify-file-operations';

const cli = process.env.MAILUO_LC_CLI;
assert(cli, 'Set MAILUO_LC_CLI to the fixed LovelyCarve CLI');
const f = await makeTimezoneFixtures('native');
console.log(f.root);
process.env.TZ = 'Pacific/Honolulu';
const app = await createApplication({
  dataRoot: f.workspace,
  repoRoot: resolve('.'),
  cliPath: cli,
});
const nativeDir = join(f.root, 'direct');
await mkdir(nativeDir);
const nativeCase = join(nativeDir, 'case');
await mkdir(nativeCase);
let native = new LovelyCarveSession(cli, { cwd: nativeDir, requireV3: true });

async function digest(dir: string): Promise<Record<string, string>> {
  const sums: Record<string, string> = {};
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(sums, await digest(path));
    else if (entry.isFile())
      sums[relative(f.sources, path)] = createHash('sha256')
        .update(await readFile(path))
        .digest('hex');
  }
  return sums;
}

async function call<T>(request: unknown) {
  const r = await app.invoke(request);
  assert(r.ok, r.ok ? '' : `${r.error.code}: ${r.error.message}`);
  return r.data as T;
}
async function fail(request: unknown, code: string) {
  const r = await app.invoke(request);
  assert(!r.ok, JSON.stringify(r));
  assert.equal(r.error.code, code, r.error.message);
}
type WireNode = {
  id: string;
  name: string;
  kind: string;
  timestamps: { modified?: string };
  timestampsOriginal?: { modified?: string };
  timestampTimeZone?: number;
  timestampUnconvertedFields?: string[];
  timestampDisplay?: FileRecord['timestampDisplay'];
};
type WirePage = { items: WireNode[]; timestampDisplay: FilePage['timestampDisplay'] };
const before = await digest(f.sources);
const reports: unknown[] = [];

try {
  const c = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'LC20 synthetic differential',
  });
  const add = (path: string) =>
    call<EvidenceRecord>({ operation: 'evidence.addNative', caseId: c.id, path });
  async function directOpen(path: string) {
    return ((await native.request('images open', { path })) as { id: string }).id;
  }
  const get = (e: EvidenceRecord) =>
    call<TimezoneState>({ operation: 'timezones.get', evidenceId: e.id });
  const set = (q: EvidenceRecord, zone: string, scope = 'session') => ({
    operation: 'timezones.set',
    evidenceId: q.id,
    zone,
    scope,
  });
  const appList = (e: EvidenceRecord, path: string) =>
    call<FilePage>({ operation: 'files.list', evidenceId: e.id, path, page: 0, pageSize: 100 });
  async function compareState(e: EvidenceRecord, imageId: string) {
    const direct = (await native.request('timezones get', { imageId })) as TimezoneState;
    const state = await get(e);
    assert.deepEqual(state, { ...direct, warnings: direct.effective.warnings });
    return state;
  }
  async function compareFiles(
    e: EvidenceRecord,
    imageId: string,
    expected: Record<string, string>,
  ) {
    let parentId = '';
    let path = '';
    let page!: FilePage;
    let wire!: WirePage;
    for (let depth = 0; depth < 3; depth++) {
      page = await appList(e, path);
      wire = (await native.request('files list', { imageId, parentId, pageSize: 100 })) as WirePage;
      assert.deepEqual(page.timestampDisplay, wire.timestampDisplay);
      if (page.items.some((row) => Object.hasOwn(expected, row.name))) break;
      const dir = page.items.find((row) => row.kind === 'directory');
      assert(dir, 'No volume root in listing');
      path = dir.path;
      parentId = wire.items.find((item) => item.name === dir.name)!.id;
    }
    const selected: Record<string, FileRecord> = {};
    for (const [name, display] of Object.entries(expected)) {
      const row = page.items.find((file) => file.name === name);
      const node = wire.items.find((file) => file.name === name);
      assert(row && node, name);
      const meta = await call<FileRecord>({
        operation: 'files.get',
        evidenceId: e.id,
        path: row.path,
      });
      const wireGet = (await native.request('files get', { imageId, nodeId: node.id })) as WireNode;
      assert.equal(node.timestamps.modified, display);
      assert.equal(wireGet.timestamps.modified, display);
      for (const [actual, raw] of [
        [row, node],
        [meta, wireGet],
      ] as const) {
        const original = raw.timestampsOriginal?.modified ?? raw.timestamps.modified;
        const unconverted =
          raw.timestampUnconvertedFields ?? raw.timestampDisplay?.unconvertedFields ?? [];
        assert.equal(actual.modifiedAt, original);
        assert.equal(
          actual.displayModifiedAt,
          unconverted.includes('modified') ? undefined : display,
        );
        assert.equal(actual.timestampsOriginal?.modified, raw.timestampsOriginal?.modified);
        assert.deepEqual(actual.timestampUnconvertedFields ?? [], unconverted);
      }
      assert.deepEqual(meta.timestampDisplay, wireGet.timestampDisplay);
      assert.deepEqual(row.timestampDisplay?.timeZone, meta.timestampDisplay?.timeZone);
      assert.equal(
        row.timestampDisplay?.unconvertedReason,
        meta.timestampDisplay?.unconvertedReason,
      );
      selected[name] = meta;
    }
    return selected;
  }

  const e = await add(f.detected);
  let imageId = await directOpen(f.detected);
  const initial = await compareState(e, imageId);
  assert.equal(initial.effective.source, 'evidenceTzif');
  assert.match(initial.effective.zone, /^TZif:sha256:[0-9a-f]{64}$/);
  assert.equal(initial.candidates[0].configuration, 'root/etc/localtime');
  const dst = {
    'winter.txt': `2023-12-31T19:00:00.${timezoneFixtureFraction}-05:00`,
    'summer.txt': `2024-06-30T20:00:00.${timezoneFixtureFraction}-04:00`,
  };
  const first = await compareFiles(e, imageId, dst);
  const file = first['winter.txt'];
  const bookmark = await call<CaseBookmark>({
    operation: 'bookmarks.save',
    caseId: c.id,
    evidenceId: e.id,
    note: 'LC20',
    target: { kind: 'file', nodeId: file.path },
  });
  for (const [zone, expected] of [
    ['evidence', dst],
    ['America/New_York', dst],
    ['+05:45', { 'winter.txt': `2024-01-01T05:45:00.${timezoneFixtureFraction}+05:45` }],
    ['UTC', { 'winter.txt': `2024-01-01T00:00:00.${timezoneFixtureFraction}+00:00` }],
    ['auto', dst],
  ] as const) {
    assert.deepEqual(
      await call(set(e, zone)),
      await native.request('timezones set', { imageId, zone, scope: 'session' }),
    );
    const state = await compareState(e, imageId);
    const files = await compareFiles(e, imageId, expected);
    assert.equal(files['winter.txt'].modifiedAt, file.modifiedAt);
    if (zone === 'UTC') assert.equal(files['winter.txt'].timestampsOriginal, undefined);
    const located = await call<{ node: FileRecord }>({
      operation: 'bookmarks.locate',
      caseId: c.id,
      evidenceId: e.id,
      bookmarkId: bookmark.id,
    });
    assert.equal(located.node.modifiedAt, file.modifiedAt);
    assert.equal(located.node.displayModifiedAt, files['winter.txt'].displayModifiedAt);
    if (zone === '+05:45') {
      const queued = await call<TaskRecord>({
        operation: 'files.hash',
        evidenceId: e.id,
        path: file.path,
      });
      const finished = await waitFileTask(app, queued.id);
      assert.equal(finished.state, 'succeeded', finished.error);
      assert.equal(finished.fileOperation?.context?.node.modifiedAt, file.modifiedAt);
      assert.equal(finished.fileOperation?.result?.node.modifiedAt, file.modifiedAt);
    }
    reports.push({
      zone,
      source: state.effective.source,
      displays: expected,
      bookmarkLocated: true,
    });
  }
  for (const zone of ['Mars/Olympus', '-00:00', 'case']) {
    await assert.rejects(
      zone === 'case'
        ? native.request('timezones get', { imageId }, undefined, { timezone: zone })
        : native.request('timezones set', { imageId, zone }),
      { code: 'invalidInput' },
    );
    await fail(set(e, zone), 'invalidInput');
  }
  await compareFiles(e, imageId, dst);
  await fail(set(e, 'UTC', 'image'), 'CASE_NOT_OPEN');

  await call({ operation: 'cases.nativeOpen', caseId: c.id, evidenceId: e.id });
  await native.request('cases create', { dir: nativeCase, name: 'LC20 direct' });
  async function persist(zone: string, scope: 'image' | 'case') {
    assert.deepEqual(
      await call(set(e, zone, scope)),
      await native.request('timezones set', { imageId, zone, scope }),
    );
  }
  async function reopen() {
    await call({ operation: 'evidence.closeNative', evidenceId: e.id });
    await fail({ operation: 'timezones.get', evidenceId: e.id }, 'ENGINE_SESSION_CLOSED');
    await appList(e, '');
    await native.request('cases close');
    await native.close();
    native = new LovelyCarveSession(cli!, { cwd: nativeDir, requireV3: true });
    await native.request('cases open', { dir: nativeCase });
    imageId = (
      (await native.request('searches sources open', {
        path: e.sourcePath,
        expectedIdentity: e.sourceFingerprint,
      })) as { id: string }
    ).id;
  }
  await persist('UTC', 'case');
  await persist('Asia/Shanghai', 'image');
  await reopen();
  assert.equal((await compareState(e, imageId)).effective.source, 'imageSetting');
  await compareFiles(e, imageId, {
    'winter.txt': `2024-01-01T08:00:00.${timezoneFixtureFraction}+08:00`,
  });
  await persist('auto', 'image');
  await reopen();
  assert.equal((await compareState(e, imageId)).effective.source, 'caseSetting');
  await compareFiles(e, imageId, { 'winter.txt': file.modifiedAt });
  assert.deepEqual(
    await call(set(e, 'case')),
    await native.request('timezones set', { imageId, zone: 'case' }),
  );
  assert.equal((await compareState(e, imageId)).policy, 'case');
  await fail(set(e, 'auto', 'case'), 'TIMEZONE_POLICY_ACTIVE');
  await call(set(e, 'auto'));
  await native.request('timezones set', { imageId, zone: 'auto' });
  await call({ operation: 'cases.nativeLock', caseId: c.id, evidenceId: e.id, locked: true });
  for (const scope of ['image', 'case']) await fail(set(e, '+05:45', scope), 'CASE_LOCKED');
  assert.equal((await compareState(e, imageId)).effective.zone, 'UTC');
  await compareFiles(e, imageId, { 'winter.txt': file.modifiedAt });
  await call({ operation: 'cases.nativeLock', caseId: c.id, evidenceId: e.id, locked: false });
  await call({ operation: 'evidence.closeNative', evidenceId: e.id });
  await native.request('cases close');
  reports.push({
    persistedAndReopened: ['imageSetting', 'caseSetting'],
    lockedWritesRejected: true,
  });

  for (const [path, source] of [
    [f.text, 'evidenceConfiguration'],
    [f.conflict, 'fallback'],
    [f.unknown, 'fallback'],
  ] as const) {
    const other = await add(path);
    const otherImage = await directOpen(path);
    const state = await compareState(other, otherImage);
    assert.equal(state.effective.source, source);
    if (path === f.text) assert.equal(state.candidates[0].configuration, 'root/etc/timezone');
    else {
      assert.equal(state.effective.zone, 'UTC');
      assert(state.warnings?.length);
      await fail(set(other, 'evidence'), 'timezoneUnknown');
      const stillAuto = await get(other);
      assert.equal(stillAuto.policy, 'auto');
      if (path === f.conflict) assert.deepEqual(state.unresolvedVolumes, ['root']);
    }
    await compareFiles(other, otherImage, {
      'winter.txt':
        source === 'fallback'
          ? file.modifiedAt
          : `2024-01-01T08:00:00.${timezoneFixtureFraction}+08:00`,
    });
    reports.push({ sample: relative(f.sources, path), state });
    await call({ operation: 'evidence.closeNative', evidenceId: other.id });
  }

  const fat = await add(f.fat);
  const fatImage = await directOpen(f.fat);
  await call(set(fat, '+05:45'));
  await native.request('timezones set', { imageId: fatImage, zone: '+05:45' });
  const rawFat = '2024-01-02T13:14:16.000';
  const fatFiles = await compareFiles(fat, fatImage, { 'KNOWN.TXT': rawFat });
  assert.deepEqual(fatFiles['KNOWN.TXT'].timestampUnconvertedFields, ['modified']);
  assert.match(fatFiles['KNOWN.TXT'].timestampDisplay!.unconvertedReason!, /无已知 UTC 偏移/);
  reports.push({ fat12Unconverted: rawFat });
  const after = await digest(f.sources);
  assert.deepEqual(after, before);
  const db = new DatabaseSync(join(f.workspace, 'workspace.sqlite'), { readOnly: true });
  try {
    const schema = db.prepare('PRAGMA user_version').get()?.user_version;
    assert.equal(schema, 11);
    const result = { passed: true, schema, hostTZ: process.env.TZ, sourceSha256: before, reports };
    await writeFile(join(f.root, 'result.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify({ ...result, sourceSha256: Object.keys(before).length }));
  } finally {
    db.close();
  }
} finally {
  await native.close();
  await app.close();
}
