/** Exercise physical source hashing with a fully allocated, reproducible RAW fixture. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createCipheriv, createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, open, readFile, stat, statfs, unlink, writeFile } from 'node:fs/promises';
import { release } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplication } from '@application';
import type {
  AppRequest,
  CaseRecord,
  EvidenceHashRecord,
  EvidenceRecord,
  TaskRecord,
  Workspace,
} from '@contracts';
import { syntheticFat12 } from './synthetic-fat12';

const GiB = 1024 ** 3;
const sizeGiB = Number(process.argv[2] ?? '50');
assert(
  process.platform === 'win32' && [50, 100, 200].includes(sizeGiB) && process.argv.length <= 3,
  'Usage on Windows: node --import tsx scripts/verify-source-scale.ts [50|100|200]',
);
const size = sizeGiB * GiB;
const root = await mkdtemp(resolve('.work/source-scale-'));
const reserve = 16n * BigInt(GiB);
async function availableBytes() {
  const volume = await statfs(root, { bigint: true });
  return volume.bavail * volume.bsize;
}
const availableBefore = await availableBytes();
assert(
  availableBefore >= BigInt(size) + reserve,
  'Fixture requires its full size plus 16 GiB free',
);
const source = join(root, 'fixture.img');
const dataRoot = join(root, 'workspace');
const cli = 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe';
const pinned = 'artifacts/csv-0.10.0-baseline-hashes.json';
const inputPaths = [
  cli,
  pinned,
  'baseline.lock.json',
  'pnpm-lock.yaml',
  'scripts/verify-source-scale.ts',
  'scripts/synthetic-fat12.ts',
  'packages/adapters/src/source-hash.ts',
  'packages/adapters/src/native-evidence.ts',
  'packages/application/src/index.ts',
  'packages/modules/evidence/src/evidence-hash.ts',
  'packages/modules/tasks/src/service.ts',
];

async function shaFile(path: string) {
  const sha = createHash('sha256');
  for await (const chunk of createReadStream(path)) sha.update(chunk);
  return sha.digest('hex');
}

const inputs = await Promise.all(
  inputPaths.map(async (path) => ({ path, sha256: await shaFile(path) })),
);
const pins = JSON.parse((await readFile(pinned, 'utf8')).replace(/^\uFEFF/, '')) as {
  Path: string;
  Hash: string;
}[];
assert.equal(inputs[0].sha256, pins.find((pin) => pin.Path === resolve(cli))?.Hash.toLowerCase());

function allocatedBytes(path: string) {
  // GetCompressedFileSizeW measures disk storage for sparse and compressed files too.
  return execFileSync(
    'python',
    [
      '-c',
      [
        'import ctypes, sys',
        'from ctypes import wintypes as w',
        'query = ctypes.WinDLL("kernel32", use_last_error=True).GetCompressedFileSizeW',
        'query.argtypes = (w.LPCWSTR, ctypes.POINTER(w.DWORD))',
        'query.restype = w.DWORD',
        'hi = w.DWORD()',
        'lo = query(sys.argv[1], ctypes.byref(hi))',
        'if lo == 0xffffffff and ctypes.get_last_error(): raise ctypes.WinError(ctypes.get_last_error())',
        'print((hi.value << 32) | lo)',
      ].join('\n'),
      path,
    ],
    { encoding: 'utf8', timeout: 15_000 },
  ).trim();
}

async function makeFixture() {
  const writer = await open(source, 'wx');
  try {
    const fat = syntheticFat12([Buffer.from('MAILUO_SCALE_FAT12_V1\n')]);
    const zeroes = Buffer.alloc(8 * 1024 ** 2);
    const cipher = createCipheriv('aes-128-ctr', Buffer.alloc(16, 0x41), Buffer.alloc(16, 0x27));
    const sha = createHash('sha256');
    for (let offset = 0; offset < size; offset += zeroes.length) {
      if (offset % GiB === 0)
        assert(
          (await availableBytes()) >= BigInt(size - offset) + reserve,
          'Fixture storage is no longer available',
        );
      const chunk = cipher.update(zeroes);
      if (offset === 0) fat.copy(chunk);
      sha.update(chunk);
      const { bytesWritten } = await writer.write(chunk);
      assert.equal(bytesWritten, chunk.length);
    }
    assert.equal(cipher.final().length, 0);
    await writer.sync();
    return sha.digest('hex');
  } finally {
    await writer.close();
  }
}

let result;
try {
  console.log(JSON.stringify({ phase: 'writing-fixture', sizeGiB }));
  const expected = await makeFixture();
  const before = await stat(source, { bigint: true });
  const allocated = allocatedBytes(source);
  const availableAfterFixture = await availableBytes();
  assert.equal(before.size, BigInt(size));
  assert(BigInt(allocated) >= before.size, 'Fixture must be fully allocated on disk');
  assert(availableAfterFixture >= reserve, 'Fixture left less than 16 GiB of free space');
  const app = await createApplication({ dataRoot, repoRoot: resolve('.'), cliPath: resolve(cli) });
  const elapsed: number[] = [];
  let peakRss = process.memoryUsage.rss();
  async function call<T>(request: AppRequest): Promise<T> {
    const reply = await app.invoke(request);
    assert(reply.ok, reply.ok ? '' : JSON.stringify(reply.error));
    return reply.data as T;
  }
  async function observe(id: string, predicate: (task: TaskRecord) => boolean, measure = false) {
    const deadline = performance.now() + 30 * 60_000;
    while (performance.now() < deadline) {
      const started = performance.now();
      const workspace = await call<Workspace>({ operation: 'workspace.get' });
      const task = workspace.tasks.find((row) => row.id === id);
      assert(task);
      if (measure) {
        elapsed.push(performance.now() - started);
        peakRss = Math.max(peakRss, process.memoryUsage.rss());
      }
      if (predicate(task)) return task;
      await delay(100);
    }
    throw new Error('Timed out observing the owned task');
  }
  const terminal = (task: TaskRecord) => !['running', 'cancelling'].includes(task.state);
  try {
    const c = await call<CaseRecord>({
      operation: 'cases.create',
      name: `SYNTHETIC ${sizeGiB} GiB physical hash`,
    });
    const e = await call<EvidenceRecord>({
      operation: 'evidence.addNative',
      caseId: c.id,
      path: source,
    });
    assert.equal(e.sourceFingerprint?.size, String(size));
    const startHash = () =>
      call<TaskRecord>({ operation: 'evidence.hash', evidenceId: e.id, scope: 'source-file' });
    console.log(JSON.stringify({ phase: 'hashing-fixture', sizeGiB, allocatedBytes: allocated }));
    const started = performance.now();
    const whole = await startHash();
    const completed = await observe(whole.id, terminal, true);
    const hashMs = Math.round(performance.now() - started);
    assert.equal(completed.state, 'succeeded', completed.error);
    assert.equal(completed.result, expected);
    assert.equal(completed.evidenceOperation?.result.bytes, String(size));
    assert.equal(completed.evidenceOperation?.scope, 'source-file');

    const retry = await startHash();
    const underway = await observe(
      retry.id,
      (task) => terminal(task) || BigInt(task.progress) > 0n,
    );
    assert.equal(underway.state, 'running');
    const cancelStarted = performance.now();
    await call({ operation: 'tasks.cancel', taskId: retry.id });
    const cancelled = await observe(retry.id, terminal);
    const cancelMs = Math.round(performance.now() - cancelStarted);
    assert.equal(cancelled.state, 'cancelled', cancelled.error);
    assert.equal(cancelled.result, undefined);
    const partialBytes = cancelled.evidenceOperation?.result.bytes;
    assert(partialBytes && BigInt(partialBytes) > 0n && BigInt(partialBytes) < BigInt(size));

    const close = await call<TaskRecord>({ operation: 'cases.close', caseId: c.id });
    assert.equal((await observe(close.id, terminal)).state, 'succeeded');
    const after = await stat(source, { bigint: true });
    for (const field of ['dev', 'ino', 'size', 'mtimeNs'] as const)
      assert.equal(after[field], before[field]);

    const db = new DatabaseSync(join(dataRoot, 'workspace.sqlite'), { readOnly: true });
    try {
      assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 10);
      const records = db
        .prepare('SELECT record FROM evidence_operations WHERE evidenceId=?')
        .all(e.id)
        .map((row) => JSON.parse(String(row.record)) as EvidenceHashRecord);
      assert.equal(records.length, 2);
      const saved = records.find((row) => row.id === completed.id);
      const stopped = records.find((row) => row.id === cancelled.id);
      assert.equal(saved?.result.state, 'succeeded');
      assert.equal(saved.result.sha256, expected);
      assert.equal(saved.result.bytes, String(size));
      assert.equal(stopped?.result.state, 'cancelled');
      assert.equal(stopped.result.sha256, undefined);
      assert.equal(stopped.result.bytes, partialBytes);
    } finally {
      db.close();
    }
    const targetSha = createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
    const environment = {
      platform: process.platform,
      build: release(),
      architecture: process.arch,
      node: process.version,
      mode: 'dense-synthetic-raw-physical-hash',
    };
    const target = { kind: 'baseline', id: 'mailuo-source-hash-fixed-cli', sha256: targetSha };
    const scenarios = ['COMPLETE', 'CANCEL'].map((name) => ({
      id: `P0-09-RAW-${sizeGiB}GIB-${name}`,
      sampleSha256: expected,
      environment,
      target,
      passed: true,
    }));
    elapsed.sort((a, b) => a - b);
    result = {
      format: 'scenario-receipt-v1',
      passed: true,
      kind: 'physical-source-hash-scale',
      inputs,
      scenarios,
      fixture: { logicalBytes: String(size), allocatedBytes: allocated, sha256: expected },
      storage: {
        availableBefore: String(availableBefore),
        availableAfterFixture: String(availableAfterFixture),
      },
      hashMs,
      cancelMs,
      cancelledAfterBytes: partialBytes,
      processPeakSampledRssBytes: peakRss,
      workspaceGetSamples: elapsed.length,
      workspaceGetP95Ms: Number(elapsed[Math.ceil(elapsed.length * 0.95) - 1].toFixed(2)),
      originalFingerprintUnchanged: true,
      sqliteSchema: 7,
      noDigestOnCancellation: true,
    };
  } finally {
    await app.close();
  }
  for (const input of inputs) assert.equal(await shaFile(input.path), input.sha256);
} finally {
  await unlink(source).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
}
const output = join(root, 'source-scale-receipt.json');
await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(
  JSON.stringify({
    passed: true,
    sizeGiB,
    hashMs: result.hashMs,
    cancelMs: result.cancelMs,
    output,
  }),
);
