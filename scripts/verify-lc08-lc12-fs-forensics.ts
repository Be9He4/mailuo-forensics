/** Compare all six application operations with the pinned CLI and known synthetic contents. */
import assert from 'node:assert/strict';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '@application';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import {
  streamExportReceiptSchema,
  type CaseRecord,
  type EvidenceRecord,
  type FilePage,
  type DirStats,
  type Ext4Journal,
  type Ext4JournalBlocks,
  type StreamPreview,
  type Streams,
  type TaskRecord,
} from '@contracts';
import { makeFilesystemFixtures, sha256, sourceHashes } from './lc08-lc12-fixtures';
import { waitFileTask } from './verify-file-operations';

const cli = process.env.MAILUO_LC_CLI;
assert(cli, 'Set MAILUO_LC_CLI to the fixed LovelyCarve CLI');
const f = await makeFilesystemFixtures('native');
console.log(f.root);
const before = await sourceHashes(f.sources);
const app = await createApplication({
  dataRoot: f.workspace,
  repoRoot: resolve('.'),
  cliPath: cli,
});
const native = new LovelyCarveSession(cli, { cwd: f.direct, requireV3: true });

async function call<T>(request: unknown) {
  const r = await app.invoke(request);
  assert(r.ok, r.ok ? '' : `${r.error.code}: ${r.error.message}`);
  return r.data as T;
}
async function fail(request: unknown, expected: string | RegExp) {
  const r = await app.invoke(request);
  assert(!r.ok, JSON.stringify(request));
  if (typeof expected === 'string') assert.equal(r.error.code, expected, r.error.message);
  else assert.match(r.error.message, expected);
  return r.error;
}

type NativeNode = { id: string; name: string };
const integerKeys = new Set([
  'size',
  'inode',
  'fileCount',
  'dirCount',
  'totalBytes',
  'count',
  'bytes',
  'sequence',
  'fsBlock',
  'journalOffset',
  'blockSize',
  'transactions',
  'revokedTotal',
  'total',
]);
const asTransport = (wire: unknown) =>
  JSON.parse(
    JSON.stringify(wire, (key, value) => {
      if (typeof value === 'number' && integerKeys.has(key)) return String(value);
      if (key === 'revoked') return value.map(String);
      return value;
    }),
  );

async function treeStats(path: string) {
  let files = 0,
    directories = 0,
    bytes = 0n;
  const extensions = new Map<string, { count: bigint; bytes: bigint }>();
  async function walk(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        directories++;
        await walk(path);
      } else {
        files++;
        const size = (await stat(path, { bigint: true })).size;
        bytes += size;
        const key = entry.name.includes('.') ? entry.name.split('.').at(-1)! : '(none)';
        const acc = extensions.get(key) ?? { count: 0n, bytes: 0n };
        acc.count++;
        acc.bytes += size;
        extensions.set(key, acc);
      }
    }
  }
  await walk(path);
  return {
    fileCount: String(files),
    dirCount: String(directories),
    totalBytes: String(bytes),
    extensions: [...extensions]
      .map(([extension, data]) => ({
        extension,
        count: String(data.count),
        bytes: String(data.bytes),
      }))
      .sort((a, b) => a.extension.localeCompare(b.extension)),
  };
}

try {
  const c = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'LC08 / LC12 synthetic differential',
  });
  const add = (path: string) =>
    call<EvidenceRecord>({ operation: 'evidence.addNative', caseId: c.id, path });
  const appList = (e: EvidenceRecord, path: string) =>
    call<FilePage>({ operation: 'files.list', evidenceId: e.id, path, page: 0, pageSize: 100 });
  async function directOpen(path: string) {
    const { id: imageId } = (await native.request('images open', { path })) as { id: string };
    return (command: string, args: Record<string, unknown>) =>
      native.request(command, { imageId, ...args });
  }

  const e = await add(f.ads);
  const q = await directOpen(f.ads);
  const vol = (await appList(e, '')).items.find((r) => r.kind === 'directory')!;
  assert(vol);
  const ntfsEntries = (await appList(e, vol.path)).items;
  const file = ntfsEntries.find((r) => r.name === 'file-with-12345')!;
  const ntfsDir = ntfsEntries.find((r) => r.name === 'many_subdirs')!;
  const volStats = await call<DirStats>({
    operation: 'files.dirStats',
    evidenceId: e.id,
    path: vol.path,
  });
  assert.deepEqual(
    volStats,
    asTransport(await q('files stats get', { nodeId: vol.path, pathHint: volStats.path })),
  );
  const nativeFailure = await fail(
    {
      operation: 'files.dirStats',
      evidenceId: e.id,
      path: ntfsDir.path,
    },
    /directory node not found/,
  );
  await assert.rejects(q('files stats get', { nodeId: ntfsDir.path, pathHint: '/many_subdirs' }), {
    message: nativeFailure.message,
    code: nativeFailure.code,
  });
  const wire = (await q('files list', { parentId: vol.path, pageSize: 100 })) as {
    items: NativeNode[];
  };
  const nodeId = wire.items.find((r) => r.name === file.name)!.id;
  assert.equal(file.path, nodeId);
  const node = { evidenceId: e.id, path: file.path };
  const streams = await call<Streams>({ operation: 'files.streams', ...node });
  assert.deepEqual(streams, asTransport(await q('files streams list', { nodeId })));
  assert.deepEqual(
    streams.map((x) => [x.name, x.resident]),
    [
      ['', true],
      ['binary', true],
      ['large', false],
      ['note', true],
    ],
  );
  for (const [streamName, maxBytes] of [
    ['note', 1_048_576],
    ['binary', 1_048_576],
    ['large', 1_048_576],
  ] as const) {
    const bytes = await readFile(join(f.oracle, streamName));
    assert.equal(streams.find((item) => item.name === streamName)?.size, String(bytes.length));
    const preview = await call<StreamPreview>({
      operation: 'files.streamPreview',
      ...node,
      streamName,
    });
    const raw = (await q('files streams get', { nodeId, streamName, maxBytes })) as {
      data: string;
      encoding: string;
    };
    assert.equal(preview.encoding, raw.encoding);
    assert(Buffer.from(preview.data, 'hex').equals(Buffer.from(raw.data, 'hex')));
    assert(Buffer.from(preview.data, 'hex').equals(bytes.subarray(0, maxBytes)));
    assert.equal(preview.reachedLimit, streamName === 'large');
    assert.equal(preview.utf8Replaced, streamName !== 'note');
    assert.equal(preview.sourceRef.streamName, streamName);
    assert.equal(preview.sourceRef.nodeId, nodeId);
    assert.equal(preview.sourceRef.basis, 'logical-only');
  }
  const missing = { operation: 'files.streamPreview', ...node, streamName: 'absent' };
  await fail(missing, /absent/);
  assert.deepEqual(await call({ operation: 'files.streams', ...node }), streams);
  await fail({ operation: 'files.streams', evidenceId: e.id, path: vol.path }, 'NODE_CONTEXT');

  const exportRequest = { operation: 'files.streamExport', ...node, streamName: 'large' };
  const destination = join(f.output, 'exported-large');
  const directFile = join(f.direct, 'native-large');
  const count = await q('files streams export', {
    nodeId,
    streamName: 'large',
    destination: directFile,
  });
  const task = await call<TaskRecord>({ ...exportRequest, destination });
  const db = new DatabaseSync(join(f.workspace, 'workspace.sqlite'), { readOnly: true });
  try {
    const taskRow = () =>
      db.prepare('SELECT state, record FROM task_runs WHERE id = ?').get(task.id) as {
        state: string;
        record: string;
      };
    assert.equal(JSON.parse(taskRow().record).kind, 'stream-export');
    const done = await waitFileTask(app, task.id);
    assert.equal(done.state, 'succeeded', done.error);
    const receipt = streamExportReceiptSchema.parse(JSON.parse(done.result!));
    assert.equal(receipt.bytes, String(count));
    assert.equal(receipt.destination, destination);
    assert.equal(receipt.sha256, await sha256(join(f.oracle, 'large')));
    assert.equal(receipt.sha256, await sha256(directFile));
    assert((await readFile(destination)).equals(await readFile(directFile)));
    assert.equal(taskRow().state, 'succeeded');
    assert.equal(JSON.parse(taskRow().record).summary, done.result);
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 10);
    await fail({ ...exportRequest, destination }, 'OUTPUT_EXISTS');
    await fail({ ...exportRequest, destination: f.ads }, 'EVIDENCE_WRITE');
    await fail({ ...exportRequest, destination: join(f.workspace, 'blocked') }, 'WORKSPACE_WRITE');
    const failedDest = join(f.output, 'failed');
    const failed = await call<TaskRecord>({
      ...exportRequest,
      streamName: 'absent',
      destination: failedDest,
    });
    assert.equal((await waitFileTask(app, failed.id)).state, 'failed');
    assert.equal(
      db.prepare('SELECT state FROM task_runs WHERE id = ?').get(failed.id)?.state,
      'failed',
    );
    assert.deepEqual(await readdir(f.output), ['exported-large']);
    const nd = await call<EvidenceRecord>({
      operation: 'evidence.addDirectory',
      caseId: c.id,
      path: join(f.oracle, 'tree/sample'),
    });
    await fail({ operation: 'files.dirStats', evidenceId: nd.id, path: '' }, 'NOT_NATIVE');
    await fail({ ...exportRequest, destination: join(nd.sourcePath, 'blocked') }, 'EVIDENCE_WRITE');
  } finally {
    db.close();
  }

  const ext = await add(f.ext4);
  const eq = await directOpen(f.ext4);
  const extVol = (await appList(ext, '')).items.find((x) => x.kind === 'directory')!;
  const entries = (await appList(ext, extVol.path)).items;
  for (const dirName of ['sample', 'many']) {
    const directory = entries.find((x) => x.name === dirName)!;
    const request = { operation: 'files.dirStats', evidenceId: ext.id, path: directory.path };
    const stats = await call<DirStats>(request);
    const raw = await eq('files stats get', { nodeId: directory.path, pathHint: stats.path });
    assert.deepEqual(stats, asTransport(raw));
    if (dirName === 'sample') {
      const { fileCount, dirCount, totalBytes, extensions } = stats;
      assert.equal(stats.truncated, false);
      assert.deepEqual(
        {
          fileCount,
          dirCount,
          totalBytes,
          extensions: [...extensions].sort((a, b) => a.extension.localeCompare(b.extension)),
        },
        await treeStats(join(f.oracle, 'tree', dirName)),
      );
      const file = (await appList(ext, directory.path)).items.find((x) => x.name === 'a.txt')!;
      await fail(
        { operation: 'files.streams', evidenceId: ext.id, path: file.path },
        'ADS_UNSUPPORTED',
      );
    } else {
      assert.equal(stats.truncated, true);
      assert.equal(stats.fileCount, '19999'); // start directory consumes one of the 20,000 entries
    }
  }
  const notExt = { operation: 'files.ext4Journal', evidenceId: e.id, path: vol.path };
  await fail(notExt, /ext4|magic/i);
  assert.deepEqual(await call({ operation: 'files.streams', ...node }), streams);

  const no = await add(f.noJournal);
  const noVol = (await appList(no, '')).items.find((item) => item.kind === 'directory')!;
  await fail(
    { operation: 'files.ext4Journal', evidenceId: no.id, path: noVol.path },
    /no internal journal/i,
  );
  assert((await appList(no, noVol.path)).items.length);
  const expected = JSON.parse(await readFile(join(f.oracle, 'journal.json'), 'utf8'));
  const extNode = { evidenceId: ext.id, path: extVol.path };
  const summary = await call<Ext4Journal>({ operation: 'files.ext4Journal', ...extNode });
  assert.deepEqual(
    summary,
    asTransport(await eq('files ext4-journal get', { nodeId: extVol.path })),
  );
  assert.equal(summary.transactions, '3');
  assert.deepEqual(summary.blocks, expected);

  let cursor: string | undefined;
  let pages = 0;
  const rows = [];
  do {
    const args = { pageSize: 10, ...(cursor ? { cursor } : {}) };
    const page: Ext4JournalBlocks = await call({
      operation: 'files.ext4JournalBlocks',
      ...extNode,
      ...args,
    });
    assert.deepEqual(
      page,
      asTransport(await eq('files ext4-journal blocks list', { nodeId: extVol.path, ...args })),
    );
    assert.equal(page.total, '36');
    rows.push(...page.items);
    cursor = page.nextCursor ?? undefined;
    assert(++pages <= 4, 'Cursor failed to progress');
  } while (cursor);
  assert.equal(pages, 4);
  assert.deepEqual(rows, expected);
  await fail(
    { operation: 'files.ext4JournalBlocks', ...extNode, cursor: 'invalid', pageSize: 5 },
    /cursor/i,
  );
  assert.equal(
    (await call<Ext4Journal>({ operation: 'files.ext4Journal', ...extNode })).transactions,
    '3',
  );
  await call({ operation: 'evidence.closeNative', evidenceId: e.id });
  await fail({ operation: 'files.streams', ...node }, 'ENGINE_SESSION_CLOSED');
  console.log(
    'Matched all 6 native entries: 3 named streams; byte-identical ADS export; v10 journal; directory oracle and actual cap; 3 commits / 36 block refs / 4 cursor pages',
  );
} finally {
  await Promise.all([app.close(), native.close()]);
  assert.deepEqual(await sourceHashes(f.sources), before, 'Synthetic source SHA-256 changed');
}
