/** Measure a real native index and production Electron bridge on an owned FAT32 image. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { release } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';
import type {
  AppRequest,
  AppResponse,
  CaseRecord,
  EvidenceRecord,
  SearchPage,
  TaskRecord,
  Workspace,
} from '@contracts';
import {
  filesPerDirectory,
  makeScaleFat32,
  scaleDirectory,
  scaleName,
} from './synthetic-fat32-scale';

const directories = Number(process.argv[2] ?? '1000');
assert(process.platform === 'win32' && process.argv.length <= 3);
const files = directories * filesPerDirectory;
const root = await mkdtemp(resolve('.work/index-scale-'));
const source = join(root, 'fixture.img');
const dataRoot = join(root, 'workspace');
const cli = 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe';
const pinned = 'artifacts/csv-0.10.0-baseline-hashes.json';
const rendererIndex = 'dist/renderer/index.html';
const rendererHtml = await readFile(rendererIndex, 'utf8');
const rendererEntrypoints = Array.from(
  rendererHtml.matchAll(/(?:href|src)="(?:\.\/|\/)?(assets\/[^" ]+)"/g),
  (match) => `dist/renderer/${match[1]}`,
);
assert(rendererEntrypoints.some((path) => path.endsWith('.js')));

async function shaFile(path: string) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}

const inputs = await Promise.all(
  [
    cli,
    pinned,
    'baseline.lock.json',
    'pnpm-lock.yaml',
    'dist/main.cjs',
    'dist/preload.cjs',
    rendererIndex,
    ...rendererEntrypoints,
    'scripts/synthetic-fat32-scale.ts',
    'scripts/verify-index-scale.ts',
    'packages/adapters/src/native-search.ts',
  ].map(async (path) => ({ path, sha256: await shaFile(path) })),
);
const pins = JSON.parse((await readFile(pinned, 'utf8')).replace(/^\uFEFF/, '')) as {
  Path: string;
  Hash: string;
}[];
assert.equal(inputs[0].sha256, pins.find((pin) => pin.Path === resolve(cli))?.Hash.toLowerCase());

await makeScaleFat32(source, directories);
const fixture = {
  sha256: await shaFile(source),
  bytes: (await stat(source)).size,
  files,
  directories,
};
const env = { ...process.env, MAILUO_DATA_ROOT: dataRoot, MAILUO_LC_CLI: resolve(cli) } as Record<
  string,
  string
>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
delete env.MAILUO_REPO_ROOT;
const desktop = await electron.launch({ args: [resolve('.')], env });
let result;
try {
  const view = await desktop.firstWindow();
  const pageErrors: string[] = [];
  view.on('pageerror', (error) => pageErrors.push(error.message));
  async function invoke<T>(request: AppRequest): Promise<T> {
    const response: AppResponse = await view.evaluate((req) => window.mailuo!.invoke(req), request);
    assert(response.ok, response.ok ? '' : JSON.stringify(response.error));
    return response.data as T;
  }
  async function waitTask(id: string) {
    const expires = performance.now() + 20 * 60_000;
    while (performance.now() < expires) {
      const task = (await invoke<Workspace>({ operation: 'workspace.get' })).tasks.find(
        (row) => row.id === id,
      );
      assert(task);
      if (!['queued', 'running', 'cancelling'].includes(task.state)) {
        assert.equal(task.state, 'succeeded', task.error);
        return;
      }
      await delay(100);
    }
    throw new Error('Owned index/search task did not finish');
  }
  const c = await invoke<CaseRecord>({
    operation: 'cases.create',
    name: 'SYNTHETIC FAT32 INDEX SCALE',
  });
  console.log(JSON.stringify({ phase: 'native-registration-and-index', files, directories }));
  const started = performance.now();
  const evidence = await invoke<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId: c.id,
    path: source,
  });
  const start = async (query: string) => {
    const task = await invoke<TaskRecord>({
      operation: 'searches.start',
      evidenceId: evidence.id,
      mode: 'name',
      query,
      encoding: 'UTF-8',
    });
    await waitTask(task.id);
    return task.id;
  };
  const broad = await start('S0');
  const readyMs = Math.round(performance.now() - started);
  const lastDecade = scaleName(files - 1).slice(0, 7);
  const narrow = await start(lastDecade);
  const missing = await start('MAILUO_NO_SUCH_NAME');
  const page = (searchId: string, cursor: string | null = null) =>
    invoke<SearchPage>({ operation: 'searches.page', searchId, cursor, pageSize: 50 });
  const expectPage = (answer: SearchPage, start: number, length: number) => {
    assert.equal(answer.partial, false);
    assert.equal(answer.items.length, length);
    for (let i = 0; i < length; i++) {
      const ordinal = start + i;
      const hit = answer.items[i];
      assert.equal(hit.name.toUpperCase(), scaleName(ordinal));
      assert(
        hit.path.toUpperCase().includes(scaleDirectory(Math.floor(ordinal / filesPerDirectory))),
      );
      assert.equal(hit.size, '0');
      assert.equal(hit.deleted, false);
    }
  };
  console.log(JSON.stringify({ phase: 'index-ready-query-measurements', readyMs }));
  const first = await page(broad);
  expectPage(first, 0, 50);
  assert(first.nextCursor);
  expectPage(await page(broad, first.nextCursor), 50, 50);
  const boundary = await page(broad, JSON.stringify({ s: broad, v: 0, o: files - 50 }));
  expectPage(boundary, files - 50, 50);
  assert(boundary.nextCursor);
  const afterEnd = await page(broad, boundary.nextCursor);
  expectPage(afterEnd, files, 0);
  assert.equal(afterEnd.nextCursor, null);
  expectPage(await page(missing), 0, 0);
  const sample = async (searchId: string, offset: number, length: number, start: number) => {
    const elapsed: number[] = [];
    const cursor = offset ? JSON.stringify({ s: searchId, v: 0, o: offset }) : null;
    for (let n = 0; n < 20; n++) {
      const before = performance.now();
      const answer = await page(searchId, cursor);
      elapsed.push(performance.now() - before);
      expectPage(answer, start, length);
    }
    elapsed.sort((a, b) => a - b);
    return {
      samples: elapsed.length,
      p95Ms: Number(elapsed[18].toFixed(2)),
      maxMs: Number(elapsed[19].toFixed(2)),
    };
  };
  const timings = {
    broadFirst: await sample(broad, 0, 50, 0),
    narrowFirst: await sample(narrow, 0, 10, files - 10),
    broadDeep: await sample(broad, files - 100, 50, files - 100),
  };

  const derived = join(dataRoot, 'native-cases', c.id, evidence.id);
  const dbPaths = (await readdir(derived, { recursive: true })).filter((name) =>
    name.endsWith('.db'),
  );
  let index;
  for (const name of dbPaths) {
    const db = new DatabaseSync(join(derived, name), { readOnly: true });
    try {
      if (
        !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='filedb_meta'").get()
      )
        continue;
      assert.equal(
        index,
        undefined,
        'More than one derived index matched the single-volume fixture',
      );
      const meta = db.prepare('SELECT entry_count, truncated FROM filedb_meta').get()!;
      assert.equal(meta.truncated, 0);
      const totals = db
        .prepare(
          "SELECT COUNT(*) AS total, COUNT(DISTINCT name) AS names, MIN(name) AS first, MAX(name) AS last FROM filedb NOT INDEXED WHERE kind='file' AND is_delete=2 AND name GLOB 'S[0-9]*.DAT'",
        )
        .get()!;
      assert.equal(totals.total, files);
      assert.equal(totals.names, files);
      assert.equal(totals.first, scaleName(0));
      assert.equal(totals.last, scaleName(files - 1));
      index = {
        entries: meta.entry_count,
        files: totals.total,
        distinctNames: totals.names,
        truncated: false,
      };
    } finally {
      db.close();
    }
  }
  assert(index, 'No persistent filedb found');
  await waitTask((await invoke<TaskRecord>({ operation: 'cases.close', caseId: c.id })).id);
  assert.deepEqual(pageErrors, []);
  const environment = {
    platform: process.platform,
    build: release(),
    architecture: process.arch,
    electron: await desktop.evaluate(() => process.versions.electron),
    mode: 'production-electron-fixed-cli-synthetic-fat32',
  };
  const target = {
    kind: 'baseline',
    id: 'mailuo-production-native-index',
    sha256: createHash('sha256').update(JSON.stringify(inputs)).digest('hex'),
  };
  result = {
    format: 'scenario-receipt-v1',
    kind: 'native-fat32-index-scale',
    passed: true,
    inputs,
    scenarios: ['INDEX', 'PAGINATION'].map((name) => ({
      id: `P0-09-FAT32-${files}-${name}`,
      sampleSha256: fixture.sha256,
      environment,
      target,
      passed: true,
    })),
    fixture,
    index,
    readyMs,
    timings,
    interactionP95TargetMs: 300,
    allMeasuredP95BelowTarget: Object.values(timings).every((timing) => timing.p95Ms < 300),
  };
} finally {
  await desktop.close();
}
assert.equal(await shaFile(source), fixture.sha256);
for (const input of inputs) assert.equal(await shaFile(input.path), input.sha256);
const output = join(root, 'index-scale-receipt.json');
await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(
  JSON.stringify({ passed: true, files, readyMs: result.readyMs, timings: result.timings, output }),
);
