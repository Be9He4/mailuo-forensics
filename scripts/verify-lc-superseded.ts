import { compareText } from '@domain/event-order';
/** Fixed CLI replacement contracts over synthetic data and the pinned NTFS corpus. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { version as systemVersion } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { syntheticFat12 } from './synthetic-fat12';

const executable = resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe');
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const cliSha = sha(await readFile(executable));
const pinned = JSON.parse(
  (await readFile('artifacts/csv-0.10.0-baseline-hashes.json', 'utf8')).replace(/^\uFEFF/, ''),
) as { Path: string; Hash: string }[];
assert.equal(cliSha, pinned.find((record) => record.Path === executable)?.Hash.toLowerCase());
const root = await mkdtemp(resolve('.work/lc-superseded-'));
const folder = join(root, 'source');
await mkdir(folder);
const small = Buffer.from([0, 1, 2, 0xfe, 0xff, 4, 5, 6, 7]);
const large = Buffer.alloc(17 * 1024 ** 2, 0x5a);
const disk = syntheticFat12([Buffer.from('READ_ONLY_ALIAS_FIXTURE')]);
const paths = {
  small: join(folder, 'small.bin'),
  large: join(folder, 'large.bin'),
  a: join(root, 'a.img'),
  b: join(root, 'b.img'),
  ntfs: join(root, 'ntfs.img'),
};
await writeFile(paths.small, small);
await writeFile(paths.large, large);
await writeFile(paths.a, disk);
await writeFile(paths.b, disk);
const corpus = resolve('third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1');
await copyFile(corpus, paths.ntfs);
const before = await Promise.all(
  Object.values(paths).map(async (path) => sha(await readFile(path))),
);
assert.equal(before.at(-1), sha(await readFile(corpus)));
const session = new LovelyCarveSession(executable, { cwd: root });
const cli = async (command: string, args: Record<string, unknown> = {}) =>
  (await session.request(command, args)) as any;
async function bytes(imageId: string, nodeId: string, range: Record<string, unknown> = {}) {
  const result = await cli('files read', { imageId, nodeId, ...range });
  assert.equal(result.encoding, 'hex');
  return Buffer.from(result.data, 'hex');
}
async function list(imageId: string, parentId: string, cursor?: string) {
  return cli('files list', { imageId, parentId, pageSize: 1, ...(cursor ? { cursor } : {}) });
}
async function scan(imageId: string) {
  const result = await cli('carve scans create', {
    imageId,
    options: {
      scope: 'range',
      start_sector: 2048,
      sector_count: 8,
      format_ids: ['png'],
      max_results: 1,
    },
  });
  assert(
    result.scanId && result.taskId,
    `Unexpected scan fields: ${Object.keys(result).join(', ')}`,
  );
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const task = await cli('tasks get', { taskId: result.taskId });
    if (!['running', 'queued'].includes(task.status)) {
      assert.equal(task.status, 'success', task.error);
      return result.scanId as string;
    }
    await delay(25);
  }
  throw new Error('Synthetic carve history fixture timed out');
}

try {
  const image = await cli('images open', { path: folder });
  const rootPage = await list(image.id, '');
  const parent = rootPage.items.find((row: any) => row.kind === 'dir')?.id ?? '';
  const first = await list(image.id, parent);
  assert.equal(first.items.length, 1);
  assert(first.nextCursor && !first.truncated);
  const second = await list(image.id, parent, first.nextCursor);
  assert.equal(second.items.length, 1);
  assert.equal(second.nextCursor, null);
  const children = [...first.items, ...second.items];
  assert.deepEqual(children.map((row) => row.name).sort(compareText), ['large.bin', 'small.bin']);
  await assert.rejects(list(image.id, parent, 'invalid-cursor'));
  const smallId = children.find((row) => row.name === 'small.bin').id;
  const largeId = children.find((row) => row.name === 'large.bin').id;

  assert.deepEqual(await bytes(image.id, smallId), small);
  await assert.rejects(bytes(image.id, largeId), /16 MiB/);
  assert.deepEqual(await bytes(image.id, smallId, { offset: 2, length: 4 }), small.subarray(2, 6));
  assert.equal((await bytes(image.id, smallId, { offset: small.length, length: 1 })).length, 0);
  await assert.rejects(bytes(image.id, smallId, { offset: small.length + 1, length: 1 }));
  // The CLI clamps first. The original ranged IPC checks requested length and u64 addition first.
  assert.deepEqual(
    await bytes(image.id, smallId, { offset: 1, length: 18446744073709551615n }),
    small.subarray(1),
  );
  const previewLength = 2 * 1024 ** 2 + 1;
  assert.deepEqual(
    await bytes(image.id, largeId, { length: previewLength }),
    large.subarray(0, previewLength),
  );

  const a = await cli('images open', { path: paths.a });
  const b = await cli('images open', { path: paths.b });
  assert.notEqual(a.id, b.id);
  await assert.rejects(cli('files usn-journal records list', { imageId: a.id, nodeId: 'part:0' }));
  const ntfs = await cli('images open', { path: paths.ntfs });
  const usn = await cli('files usn-journal records list', {
    imageId: ntfs.id,
    nodeId: 'part:0',
    pageSize: 1,
  });
  assert.deepEqual(usn.items, []);
  assert.equal(usn.total, 0);
  assert.equal(usn.nextCursor, null);
  await assert.rejects(
    cli('files usn-journal records list', {
      imageId: ntfs.id,
      nodeId: 'part:0',
      cursor: 'invalid-usn-cursor',
    }),
  );

  assert.deepEqual(await cli('carve scans list', { imageId: a.id }), []);
  const firstScan = await scan(a.id);
  await delay(15);
  const latest = await scan(a.id);
  const other = await scan(b.id);
  const history = await cli('carve scans list', { imageId: a.id });
  assert.deepEqual(
    history.map((row: any) => row.scanId),
    [latest, firstScan],
  );
  assert(history.every((row: any) => row.imageId === a.id));
  assert(history[0].createdUnixMs > history[1].createdUnixMs);
  assert.deepEqual(
    (await cli('carve scans list', { imageId: b.id })).map((row: any) => row.scanId),
    [other],
  );
} finally {
  await session.close();
}

assert.deepEqual(
  await Promise.all(Object.values(paths).map(async (path) => sha(await readFile(path)))),
  before,
);
assert.equal(sha(await readFile(executable)), cliSha);
const result = {
  format: 'scenario-receipt-v1',
  passed: true,
  kind: 'lc-superseded-differential',
  scenarios: [
    {
      id: 'P0-02-LC-SUPERSEDED-CLI',
      sampleSha256: sha(Buffer.from(before.join('\n'))),
      environment: {
        platform: process.platform,
        architecture: process.arch,
        system: systemVersion(),
        mode: 'synthetic-real-cli',
      },
      target: { kind: 'baseline', id: 'lovelycarve-cli', sha256: cliSha },
      passed: true,
    },
  ],
  inputs: [
    { path: 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe', sha256: cliSha },
  ],
  entries: [
    {
      old: 'fs_children',
      command: 'files list',
      exercised: ['two pages', 'invalid cursor'],
      remaining: 'legacy flat array versus page envelope and ordering',
    },
    {
      old: 'fs_read',
      command: 'files read',
      exercised: ['whole small file', 'session limit'],
      remaining: 'legacy raw response versus JSONL hex and standalone stream',
    },
    {
      old: 'fs_read_range',
      command: 'files read',
      exercised: ['exact range', 'EOF', 'beyond EOF', 'oversized request clamps to EOF'],
      remaining: 'original requested-length and overflow checks differ',
    },
    {
      old: 'fs_read_large',
      command: 'files read',
      exercised: ['bounded session bytes'],
      remaining: 'legacy task id and cancellable memory read are separate behavior',
    },
    {
      old: 'fs_preview',
      command: 'files read',
      exercised: ['prefix beyond legacy 2 MiB clamp'],
      remaining: 'legacy preview cap and application preview cap differ from CLI',
    },
    {
      old: 'fs_usn_journal',
      command: 'files usn-journal records list',
      exercised: ['empty NTFS journal', 'invalid cursor', 'FAT12 rejection'],
      remaining: 'populated journal and old ordering versus paged ordering',
    },
    {
      old: 'carve_latest_scan',
      command: 'carve scans list',
      exercised: ['empty', 'newest first', 'image isolation'],
      remaining: 'old optional single record versus array and equal timestamp tie',
    },
  ],
  sourceHashesVerified: true,
  newCollectionExecuted: false,
};
await writeFile('artifacts/p0-02-lc-superseded.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify({ passed: true, entries: result.entries.length }));
