import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '@application';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import type {
  AppRequest,
  BrowseLocation,
  CaseRecord,
  EvidenceRecord,
  ExtensionCounts,
  FileIdentification,
  FilePage,
  FileStrings,
  FlatPage,
  MactimeReceipt,
  TaskRecord,
} from '@contracts';
import { sha256, sourceHashes } from './lc08-lc12-fixtures';
import { asciiMarker, makeE2Fixtures, utf16Marker } from './lc08-lc12-e2-fixtures';
import { waitFileTask } from './verify-file-operations';

const cli = process.env.MAILUO_LC_CLI;
assert(cli, 'Set MAILUO_LC_CLI to the fixed LovelyCarve CLI');
const f = await makeE2Fixtures('native');
console.log(f.root);
const before = await sourceHashes(f.sources);
const app = await createApplication({
  dataRoot: f.workspace,
  repoRoot: resolve('.'),
  cliPath: cli,
});
const direct = new LovelyCarveSession(cli, { cwd: f.direct, requireV3: true });
const compared = new Set<string>();
const details: Record<string, unknown> = {};
const keepNumbers = new Set([
  'inode',
  'size',
  'total',
  'fileLen',
  'offset',
  'bytesRead',
  'count',
  'linesWritten',
  'bytesWritten',
  'len',
  'syntheticBytes',
]);
const wire = (value: unknown) =>
  JSON.parse(
    JSON.stringify(value, (key, data) =>
      keepNumbers.has(key) && typeof data === 'number' ? String(data) : data,
    ),
  );
async function call<T>(request: AppRequest): Promise<T> {
  const r = await app.invoke(request);
  assert(r.ok, r.ok ? '' : `${request.operation}: ${r.error.code}: ${r.error.message}`);
  return r.data as T;
}
async function reject(request: AppRequest, code?: string) {
  const r = await app.invoke(request);
  assert(!r.ok, JSON.stringify(request));
  if (code) assert.equal(r.error.code, code, r.error.message);
  return r.error;
}
function diff(operation: string, actual: unknown, expected: unknown) {
  assert.deepEqual(actual, expected, operation);
  compared.add(operation);
  console.log(operation, '一致');
}

async function openDirect(path: string) {
  const { id: imageId } = (await direct.request('images open', { path })) as { id: string };
  return {
    imageId,
    q: (command: string, args: Record<string, unknown> = {}) =>
      direct.request(command, { imageId, ...args }, 120_000),
  };
}

async function indexDirect(imageId: string, volumeKey: string) {
  const until = Date.now() + 60_000;
  while (Date.now() < until) {
    const rows = (await direct.request('indexes list')) as {
      imageId: string;
      volumeKey: string;
      indexed: boolean;
      stale: boolean;
      truncated: boolean;
    }[];
    if (
      rows.some(
        (row) =>
          row.imageId === imageId &&
          row.volumeKey === volumeKey &&
          row.indexed &&
          !row.stale &&
          !row.truncated,
      )
    )
      return;
    await new Promise((ready) => setTimeout(ready, 100));
  }
  assert.fail('Direct CLI index did not publish: ' + volumeKey);
}

try {
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'LC08 LC12 E2 differential',
  });
  const add = async (path: string) =>
    (await call<EvidenceRecord>({ operation: 'evidence.addNative', path, caseId })).id;
  const list = (evidenceId: string, path: string) =>
    call<FilePage>({ operation: 'files.list', evidenceId, path, page: 0, pageSize: 100 });
  const ext = await add(f.ext4);
  const extDirect = await openDirect(f.ext4);
  const rootId = (await list(ext, '')).items.find((r) => r.kind === 'directory')!.path;
  const sample = (await list(ext, rootId)).items.find((r) => r.name === 'sample')!.path;
  const directories = (await list(ext, sample)).items.filter((r) => r.kind === 'directory');
  const parentIds = [sample, ...directories.map((r) => r.path)];
  const parentId = sample;
  const q = extDirect.q;
  const flatArgs = { parentId, allowAllFiles: true as const, sort: 'path' as const, limit: 2 };
  const page = (
    args: Partial<
      Pick<
        Extract<AppRequest, { operation: 'files.flatList' }>,
        'skip' | 'keyword' | 'filter' | 'refresh'
      >
    >,
  ) => call<FlatPage>({ operation: 'files.flatList', evidenceId: ext, ...flatArgs, ...args });
  const first = await page({});
  const second = await page({ skip: 2 });
  const filteredArgs = { keyword: 'pixel', filter: { extensions: ['png'] }, refresh: true };
  const filtered = await page(filteredArgs);
  diff(
    'files.flatList',
    [first, second, filtered],
    await Promise.all(
      [{}, { skip: 2 }, filteredArgs].map(async (args) =>
        wire(await q('files flat list', { ...flatArgs, ...args })),
      ),
    ),
  );
  assert.equal(first.total, '4');
  assert.equal(filtered.items[0]?.node.name, 'pixel.png');
  const counts = await call<ExtensionCounts>({
    operation: 'files.extCounts',
    parentId,
    evidenceId: ext,
  });
  const expectedCounts = (await q('files extensions count', { parentId })) as {
    counts: Record<string, number>;
    total: number;
  };
  diff('files.extCounts', counts, {
    ...wire(expectedCounts),
    counts: Object.fromEntries(
      Object.entries(expectedCounts.counts).map(([key, value]) => [key, String(value)]),
    ),
  });
  assert.deepEqual(counts.counts, { txt: '1', png: '1', json: '1', bin: '1' });
  const files = [...first.items, ...second.items].map(({ node }) => node);
  const txt = files.find((node) => node.name === 'a.txt')!;
  const lookup = {
    operation: 'files.lookup',
    evidenceId: ext,
    rootId,
    path: 'sample/inner/deep/pixel.png',
  } as const;
  const location = await call<BrowseLocation>(lookup);
  diff('files.lookup', location, await q('files lookup', { rootId, path: lookup.path }));
  assert.equal(location.nodeId, filtered.items[0].node.id);
  const error = await reject({ ...lookup, path: 'sample/not-here' });
  await assert.rejects(q('files lookup', { rootId, path: 'sample/not-here' }), {
    code: error.code,
  });
  await call(lookup);
  const anc = { operation: 'files.ancestors', evidenceId: ext, nodeId: txt.id } as const;
  await reject(anc, 'CASE_NOT_OPEN');
  await assert.rejects(q('files ancestors list', { nodeId: txt.id }), /先打开案件/);
  await direct.request('cases create', { dir: join(f.direct, 'case'), name: 'E2 native' });
  const publishedExt = await openDirect(f.ext4);
  assert.equal(publishedExt.imageId, extDirect.imageId);
  await indexDirect(publishedExt.imageId, rootId);
  await call({ operation: 'cases.nativeOpen', evidenceId: ext, caseId });
  await list(ext, '');
  await list(ext, rootId);
  await list(ext, sample);
  const end = Date.now() + 60_000;
  let empties: Record<string, boolean> = {};
  while (Date.now() < end) {
    empties = await call({ operation: 'files.emptyDirs', evidenceId: ext, parentIds });
    if (parentIds.every((id) => id in empties)) break;
    await new Promise((ready) => setTimeout(ready, 100));
  }
  const emptyId = directories.find((d) => d.name === 'empty')!.path;
  const innerId = directories.find((d) => d.name === 'inner')!.path;
  diff('files.emptyDirs', empties, await q('files empty-dirs list', { parentIds }));
  assert.equal(empties[emptyId], true);
  assert.equal(empties[innerId], false);
  const childCounts = await call({ operation: 'files.childCounts', evidenceId: ext, parentIds });
  const directChildren = (await q('files children count', { parentIds })) as Record<string, number>;
  diff(
    'files.childCounts',
    childCounts,
    Object.fromEntries(Object.entries(directChildren).map(([key, value]) => [key, String(value)])),
  );
  assert.deepEqual(childCounts, { [emptyId]: '0', [innerId]: '3', [sample]: '3' });
  diff('files.ancestors', await call(anc), await q('files ancestors list', { nodeId: txt.id }));
  await page({});
  await page({ skip: 2 });
  const ids: Record<string, FileIdentification> = {};
  for (const name of ['pixel.png', 'data.json', 'a.txt']) {
    const nodeId = files.find((node) => node.name === name)!.id;
    const result = await call<FileIdentification>({
      operation: 'files.identify',
      evidenceId: ext,
      nodeId,
    });
    diff('files.identify', result, wire(await q('files identify', { nodeId })));
    ids[name] = result;
  }
  assert.equal(ids['pixel.png'].label, 'png');
  details.identification = ids;
  const strings = [];
  for (const [encoding, name, marker, offset] of [
    ['ascii', 'a.txt', asciiMarker, '6'],
    ['utf-16le', 'wide.bin', utf16Marker, '8'],
  ] as const) {
    const nodeId = files.find((node) => node.name === name)!.id;
    const args = { nodeId, encoding, minLength: 4, limit: 40 };
    const result = await call<FileStrings>({
      operation: 'files.strings',
      evidenceId: ext,
      ...args,
      offset: '0',
      length: '1024',
    });
    const native = wire(await q('files strings list', { ...args, offset: 0, length: 1024 }));
    assert(result.taskId && native.taskId && result.taskId !== native.taskId);
    diff('files.strings', { ...result, taskId: null }, { ...native, taskId: null });
    assert.deepEqual(result.strings, [{ offset, text: marker, truncated: false }]);
    strings.push({ encoding, items: result.strings });
  }
  details.browse = { flatTotal: first.total, counts, empties, childCounts, location, strings };

  const ntfs = await add(f.ntfs);
  const volume = (await list(ntfs, '')).items.find((r) => r.kind === 'directory')!.path;
  const fixtureFile = (await list(ntfs, volume)).items.find((r) => r.name === f.ntfsFile)!;
  const fixturePreview = await call<{ hex: string }>({
    operation: 'files.preview',
    evidenceId: ntfs,
    path: fixtureFile.path,
    offset: '0',
    length: 5,
  });
  assert.equal(Buffer.from(fixturePreview.hex, 'hex').toString(), 'E2LOG');
  await reject({ operation: 'timeline.range', evidenceId: ntfs }, 'CASE_NOT_OPEN');
  await call({ operation: 'cases.nativeOpen', caseId, evidenceId: ntfs });
  await reject({ operation: 'timeline.types', evidenceId: ntfs }, 'TIMELINE_NOT_READY');
  const build = await call<TaskRecord>({ operation: 'timeline.build', evidenceId: ntfs });
  assert.equal((await waitFileTask(app, build.id)).state, 'succeeded');
  const nativeNtfs = await openDirect(f.ntfs);
  await indexDirect(nativeNtfs.imageId, volume);
  await nativeNtfs.q('timeline build');
  const types = await call({ operation: 'timeline.types', evidenceId: ntfs });
  const range = await call({ operation: 'timeline.range', evidenceId: ntfs });
  const buckets = await call({
    operation: 'timeline.buckets',
    evidenceId: ntfs,
    filter: { kind: 'file' },
    unit: 'day',
    limit: 2,
    offset: 0,
  });
  diff('timeline.types', types, wire(await nativeNtfs.q('timeline types list')));
  diff('timeline.range', range, await nativeNtfs.q('timeline range get'));
  diff(
    'timeline.buckets',
    buckets,
    wire(
      await nativeNtfs.q('timeline buckets list', {
        limit: 2,
        offset: 0,
        query: {
          start: null,
          end: null,
          time_zone_hours: 0,
          time_unit: 'day',
          from_apps: [],
          data_types: [],
          pairs: [{ from_app: volume, data_type: 1 }],
          text: null,
          show_delete: true,
        },
      }),
    ),
  );
  details.timeline = { types, range, buckets };

  const destination = join(f.output, 'timeline.body');
  const exportRequest = {
    operation: 'files.mactimeExport',
    evidenceId: ntfs,
    nodeId: volume,
    destination,
  } as const;
  await reject({ ...exportRequest, destination: f.ntfs }, 'EVIDENCE_WRITE');
  await reject(
    { ...exportRequest, destination: join(f.workspace, 'forbidden.body') },
    'WORKSPACE_WRITE',
  );
  const task = await call<TaskRecord>(exportRequest);
  assert.equal(task.cancellable, false);
  const terminal = await waitFileTask(app, task.id);
  assert.equal(terminal.state, 'succeeded', terminal.error);
  const receipt = JSON.parse(terminal.result!) as MactimeReceipt;
  const oraclePath = join(f.direct, 'timeline.body');
  const nativeReceipt = wire(
    await nativeNtfs.q('files timeline export', { nodeId: volume, destination: oraclePath }),
  );
  const { bytes, sha256: digest, verifiedAt, destination: published, ...summary } = receipt;
  diff('files.mactimeExport', summary, nativeReceipt);
  assert.equal(bytes, summary.bytesWritten);
  assert(BigInt(summary.linesWritten) > 0n);
  assert.equal(published, destination);
  assert(verifiedAt);
  assert.deepEqual(await readFile(destination), await readFile(oraclePath));
  assert.equal(await sha256(destination), digest);
  await reject(exportRequest, 'OUTPUT_EXISTS');
  assert.deepEqual(await readdir(f.output), ['timeline.body']);
  details.export = receipt;
  assert.equal(compared.size, 12);
  const db = new DatabaseSync(join(f.workspace, 'workspace.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, 11);
    const journal = db
      .prepare("SELECT json_extract(record, '$.kind') AS kind, state FROM task_runs WHERE id = ?")
      .get(task.id)!;
    assert.equal(journal.kind, 'mactime-export');
    assert.equal(journal.state, 'succeeded');
  } finally {
    db.close();
  }
  const after = await sourceHashes(f.sources);
  assert.deepEqual(after, before);
  await writeFile(
    join(f.root, 'result.json'),
    JSON.stringify(
      {
        passed: true,
        compared: [...compared],
        ntfsOrigin: f.ntfsOrigin,
        details,
        sourceHashes: after,
      },
      null,
      2,
    ),
  );
} finally {
  await app.close();
  await direct.close();
}
