/** Long-lived production Electron run. Inputs and all writable paths are isolated under .work. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  appendFile,
  cp,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rmdir,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { release } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { _electron as electron } from 'playwright';
import type {
  AppRequest,
  AppResponse,
  CaseRecord,
  DeliveryInfo,
  EvidenceRecord,
  FilePage,
  SearchPage,
  TaskRecord,
  Workspace,
} from '@contracts';
import { syntheticFat12 } from './synthetic-fat12';

const pilot = process.argv[2] === '--pilot';
const diagnostic = process.argv[2] === '--history-diagnostic' ? process.argv[3] : undefined;
const retentionLimit = diagnostic === 'bounded' ? 16 : undefined;
assert(
  process.platform === 'win32' &&
    (process.argv.length === 2 ||
      (pilot && process.argv.length === 3) ||
      (process.argv.length === 4 && (diagnostic === 'retain' || diagnostic === 'bounded'))),
);
const cycleCount = diagnostic ? 24 : pilot ? 3 : 240;
const intervalMs = pilot || diagnostic ? 0 : 120_000;
const root = await mkdtemp(resolve('.work/desktop-soak-'));
const runtime = join(root, 'runtime');
const workspace = join(root, 'workspace');
const outputs = join(root, 'exports');
const scratch = join(root, 'scratch');
const cliDir = 'third-party/LovelyCarve/src-tauri/target/debug';
const cliName = 'lovelycarve-cli.exe';
const pinned = JSON.parse(
  (await readFile('artifacts/csv-0.10.0-baseline-hashes.json', 'utf8')).replace(/^\uFEFF/, ''),
) as { Path: string; Hash: string }[];
const log = join(root, 'events.ndjson');
const event = (kind: string, data: Record<string, unknown> = {}) =>
  appendFile(log, JSON.stringify({ kind, time: new Date().toISOString(), ...data }) + '\n');
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
async function hashFile(path: string) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}
async function files(path: string) {
  const entries = await readdir(path, { recursive: true, withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    },
  );
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

console.log(JSON.stringify({ phase: 'preparing', root, harnessPid: process.pid, pilot }));
await event('preparing', { pilot, cycleCount, intervalMs, harnessPid: process.pid });
await Promise.all(
  [join(runtime, 'docs/generated'), outputs, scratch].map((path) =>
    mkdir(path, { recursive: true }),
  ),
);
await cp('dist', join(runtime, 'dist'), { recursive: true, errorOnExist: true, force: false });
const copied = [
  'package.json',
  'baseline.lock.json',
  'docs/generated/capabilities.json',
  `${cliDir}/${cliName}`,
  `${cliDir}/dokan2.dll`,
];
await mkdir(join(runtime, cliDir), { recursive: true });
for (const path of copied)
  await cp(path, join(runtime, path), { errorOnExist: true, force: false });
const identityPaths = [
  ...copied,
  ...(await files(join(runtime, 'dist'))).map((path) => relative(runtime, path)),
];
const identities = [];
for (const path of identityPaths) {
  const hash = await hashFile(join(runtime, path));
  assert.equal(hash, await hashFile(path), `Runtime copy differs for ${path}`);
  identities.push({ path: path.replaceAll('\\', '/'), sha256: hash });
}
if (retentionLimit !== undefined) {
  // Restrict the experiment to the copied bundle; do not change product retention.
  const rel = 'dist/main.cjs';
  const bundle = join(runtime, rel);
  const original = await readFile(bundle, 'utf8');
  const key = 'return [...this.records.values()].map((record2) => ({ ...record2 })).reverse();';
  assert.equal(original.split(key).length, 2, 'TaskService.list instrumentation anchor changed');
  const modified = original.replace(
    key,
    `
    const settled = [...this.records.values()].filter((row) =>
      !['running', 'cancelling'].includes(row.state));
    for (const row of settled.slice(0, Math.max(0, settled.length - ${retentionLimit}))) {
      this.records.delete(row.id);
    }
    ${key}
  `,
  );
  await writeFile(bundle, modified);
  identities.find((entry) => entry.path === rel)!.sha256 = await hashFile(bundle);
}
for (const name of [cliName, 'dokan2.dll']) {
  const path = `${cliDir}/${name}`;
  assert.equal(
    identities.find((row) => row.path === path)?.sha256,
    pinned.find((row) => row.Path === resolve(path))?.Hash.toLowerCase(),
  );
}
const targetSha256 = digest(JSON.stringify(identities));
const harnessSha256 = await hashFile('scripts/verify-desktop-soak.ts');
await writeFile(join(root, 'runtime-manifest.json'), JSON.stringify(identities, null, 2), {
  flag: 'wx',
});
const known = Buffer.from('MAILUO_DESKTOP_SOAK_ORACLE\n');
const raw = syntheticFat12([known]);
const small = join(root, 'source-a.img');
const large = join(root, 'source-b.img');
await writeFile(small, raw, { flag: 'wx' });
const handle = await open(large, 'wx');
try {
  await handle.writeFile(raw);
  await handle.truncate(512 * 1024 ** 2);
} finally {
  await handle.close();
}
const sampleHashes = { small: await hashFile(small), large: await hashFile(large) };
const env = {
  ...process.env,
  MAILUO_DATA_ROOT: workspace,
  MAILUO_REPO_ROOT: runtime,
  MAILUO_LC_CLI: join(runtime, cliDir, cliName),
  TEMP: scratch,
  TMP: scratch,
  MAILUO_SEQUENTIAL_READ_LIMIT: '1',
} as Record<string, string>;
delete env.MAILUO_DEV_URL;
delete env.ELECTRON_RUN_AS_NODE;
const startup = performance.now();
const desktop = await electron.launch({
  args: [runtime, `--user-data-dir=${join(root, 'profile')}`],
  env,
});
const mainPid = await desktop.evaluate(() => process.pid);
const electronVersion = await desktop.evaluate(() => process.versions.electron);
const errors: string[] = [];
const observedPids = new Set([mainPid]);
const exec = promisify(execFile);
type ProcessSample = {
  id: number;
  native: boolean;
  role: string;
  handles: number;
  rss: number;
  privateBytes: number;
};
async function sampleProcesses(): Promise<ProcessSample[]> {
  const { stdout } = await exec(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `$owned = @(Get-CimInstance Win32_Process -Filter 'ParentProcessId = ${mainPid}'); $result = foreach ($idValue in @(${mainPid}) + @($owned.ProcessId)) { $proc = Get-Process -Id $idValue -ErrorAction SilentlyContinue; if ($proc) { @{id=$proc.Id;native=($proc.ProcessName -eq 'lovelycarve-cli');role=$(if ($idValue -eq ${mainPid}) { 'main' } elseif ($proc.ProcessName -eq 'lovelycarve-cli') { 'native' } else { $command = ($owned | Where-Object ProcessId -eq $idValue).CommandLine; if ($command -match '--type=([a-z-]+)') { $Matches[1] } else { 'other' } });handles=$proc.HandleCount;rss=$proc.WorkingSet64;privateBytes=$proc.PrivateMemorySize64} } }; ConvertTo-Json -InputObject @($result) -Compress`,
    ],
    { windowsHide: true, timeout: 15_000 },
  );
  const processes = JSON.parse(stdout) as ProcessSample[];
  assert(processes.some((entry) => entry.id === mainPid));
  for (const entry of processes) observedPids.add(entry.id);
  return processes;
}
const absent = (pid: number) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return true;
    throw error;
  }
};
const summaries: {
  cycle: number;
  elapsedMs: number;
  handles: number;
  rss: number;
  privateBytes: number;
  activeRss: number;
  activeHandles: number;
  workspaceBytes: number;
  tasks: number;
}[] = [];
let startupMs: number | undefined;
let elapsedMs: number | undefined;
let workloadFailure: unknown;
let exitPids: number[] = [];
let cancelledCycles = 0;
let committedBeforeCancellation = 0;
try {
  const page = await desktop.firstWindow();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.getByRole('button', { name: '案件概览', exact: true }).click();
  startupMs = Math.round(performance.now() - startup);
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
  await event('shell-ready', { startupMs, mainPid, electronVersion, targetSha256, harnessSha256 });
  async function invoke<T>(request: AppRequest): Promise<T> {
    const response: AppResponse = await page.evaluate(
      (value) => window.mailuo!.invoke(value),
      request,
    );
    assert(response.ok, response.ok ? '' : JSON.stringify(response.error));
    return response.data as T;
  }
  async function observe(id: string, predicate: (task: TaskRecord) => boolean) {
    const deadline = performance.now() + 60_000;
    while (performance.now() < deadline) {
      const task = (await invoke<Workspace>({ operation: 'workspace.get' })).tasks.find(
        (entry) => entry.id === id,
      );
      assert(task);
      if (predicate(task)) return task;
      await delay(15);
    }
    throw new Error(`Task did not reach its observation point: ${id}`);
  }
  const terminal = (task: TaskRecord) => !['running', 'cancelling'].includes(task.state);
  async function complete(request: AppRequest) {
    const task = await invoke<TaskRecord>(request);
    const result = await observe(task.id, terminal);
    assert.equal(result.state, 'succeeded', result.error);
    return result;
  }
  async function source(path: string) {
    const c = await invoke<CaseRecord>({
      operation: 'cases.create',
      name: 'SYNTHETIC DESKTOP SOAK',
    });
    return invoke<EvidenceRecord>({ operation: 'evidence.addNative', caseId: c.id, path });
  }
  const a = await source(small);
  const b = await source(large);
  const readLease = (lease: string) =>
    desktop.evaluate(async ({ BrowserWindow }, id) => {
      const response = await BrowserWindow.getAllWindows()[0].webContents.session.fetch(
        `mailuo-preview://content/${id}/known.txt`,
      );
      return { status: response.status, text: await response.text() };
    }, lease);
  const started = performance.now();
  for (let cycle = 1; cycle <= cycleCount; cycle++) {
    const scheduled = started + (cycle - 1) * intervalMs;
    if (scheduled > performance.now()) await delay(scheduled - performance.now());
    if (!pilot && !diagnostic)
      assert(
        performance.now() - scheduled < intervalMs,
        'Host interruption missed a load interval',
      );
    for (const evidence of [a, b])
      await invoke({ operation: 'cases.open', caseId: evidence.caseId });
    let path = '';
    for (let level = 0; level < 4; level++) {
      const listing = await invoke<FilePage>({
        operation: 'files.list',
        evidenceId: a.id,
        path,
        page: 0,
        pageSize: 100,
      });
      const knownFile = listing.items.find((entry) => entry.name.toLowerCase() === 'known.txt');
      if (knownFile) {
        path = knownFile.path;
        break;
      }
      path = listing.items.find((entry) => entry.kind === 'directory')?.path ?? '';
      assert(path, 'Known FAT12 file not reachable');
    }
    const search = await complete({
      operation: 'searches.start',
      evidenceId: a.id,
      mode: 'content',
      query: known.toString().trim(),
      encoding: 'UTF-8',
    });
    const hits = await invoke<SearchPage>({
      operation: 'searches.page',
      searchId: search.id,
      cursor: null,
      pageSize: 50,
    });
    assert(
      !hits.partial &&
        hits.items.some(
          (entry) => entry.name.toLowerCase() === 'known.txt' && entry.offset === '0',
        ),
    );
    const file = join(outputs, `known-${cycle}.txt`);
    await complete({ operation: 'files.export', evidenceId: a.id, path, destination: file });
    assert.deepEqual(await readFile(file), known);
    await unlink(file);
    const preview = await complete({ operation: 'files.richPrepare', evidenceId: a.id, path });
    const lease = JSON.parse(preview.result!).id as string;
    assert.deepEqual(await readLease(lease), { status: 200, text: known.toString() });
    const snapshot = await invoke<DeliveryInfo>({
      operation: 'delivery.prepare',
      caseId: a.caseId,
    });
    const delivered = await complete({
      operation: 'delivery.export',
      caseId: a.caseId,
      snapshotId: snapshot.snapshotId,
      destination: outputs,
    });
    const directory = join(outputs, `mailuo-delivery-${snapshot.snapshotId}`);
    assert.equal(JSON.parse(delivered.result!).directory, directory);
    assert.deepEqual((await readdir(directory)).sort(), [
      'manifest.json',
      'summary.html',
      'summary.json',
    ]);
    const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8')) as {
      state: string;
      snapshotId: string;
      files: { name: string; bytes: string; sha256: string }[];
    };
    assert.equal(manifest.state, 'complete');
    assert.equal(manifest.snapshotId, snapshot.snapshotId);
    assert.deepEqual(manifest.files.map((row) => row.name).sort(), [
      'summary.html',
      'summary.json',
    ]);
    for (const file of manifest.files) {
      const bytes = await readFile(join(directory, file.name));
      assert.equal(file.bytes, String(bytes.length));
      assert.equal(file.sha256, digest(bytes));
      await unlink(join(directory, file.name));
    }
    await unlink(join(directory, 'manifest.json'));
    await rmdir(directory);
    const physical = await complete({
      operation: 'evidence.hash',
      evidenceId: a.id,
      scope: 'source-file',
    });
    assert.equal(physical.result, sampleHashes.small);
    const cancelled = await invoke<TaskRecord>({
      operation: 'evidence.hash',
      evidenceId: b.id,
      scope: 'source-file',
    });
    await observe(
      cancelled.id,
      (task) =>
        terminal(task) ||
        (!((pilot || diagnostic) && cycle === cycleCount) && BigInt(task.progress) > 0n),
    );
    await invoke({ operation: 'tasks.cancel', taskId: cancelled.id });
    const cancelledResult = await observe(cancelled.id, terminal);
    if (cancelledResult.state === 'cancelled') {
      assert.equal(cancelledResult.result, undefined);
      cancelledCycles++;
    } else {
      assert.equal(cancelledResult.state, 'succeeded', cancelledResult.error);
      assert.equal(cancelledResult.result, sampleHashes.large);
      committedBeforeCancellation++;
    }
    const running = await sampleProcesses();
    const native = running.filter((entry) => entry.native);
    assert(native.length > 0, 'Fixed CLI was not seen during the cycle');
    for (const evidence of [a, b])
      await complete({ operation: 'cases.close', caseId: evidence.caseId });
    assert.equal((await readLease(lease)).status, 404);
    assert(
      native.every((entry) => absent(entry.id)),
      'A native child survived case close',
    );
    const idle = await sampleProcesses();
    assert(!idle.some((entry) => entry.native));
    const cache = await files(join(workspace, 'rich-preview-cache'));
    assert.deepEqual(
      cache.map((entry) => basename(entry)),
      ['owner.json'],
    );
    assert.equal(JSON.parse(await readFile(cache[0], 'utf8')).pid, mainPid);
    assert.deepEqual(await files(join(scratch, 'lovelycarve-snapshots')), []);
    assert.deepEqual(await readdir(outputs), []);
    assert.deepEqual(errors, []);
    const state = await invoke<Workspace>({ operation: 'workspace.get' });
    assert(state.tasks.every(terminal));
    if (retentionLimit !== undefined) assert(state.tasks.length <= retentionLimit);
    const entry = {
      cycle,
      elapsedMs: Math.round(performance.now() - started),
      handles: idle.reduce((sum, proc) => sum + proc.handles, 0),
      rss: idle.reduce((sum, proc) => sum + proc.rss, 0),
      privateBytes: idle.reduce((sum, proc) => sum + proc.privateBytes, 0),
      activeRss: running.reduce((sum, proc) => sum + proc.rss, 0),
      activeHandles: running.reduce((sum, proc) => sum + proc.handles, 0),
      workspaceBytes: (
        await Promise.all((await files(workspace)).map(async (path) => (await stat(path)).size))
      ).reduce((sum, size) => sum + size, 0),
      tasks: state.tasks.length,
    };
    summaries.push(entry);
    await event('cycle-complete', {
      ...entry,
      liveNativeChildren: native.length,
      closedNativeChildren: 0,
      cancellationOutcome: cancelledResult.state,
      ...(diagnostic && { idleProcesses: idle, activeProcesses: running }),
    });
    if (pilot || cycle % 10 === 0)
      console.log(JSON.stringify({ phase: 'cycle-complete', ...entry }));
  }
  const finish = started + cycleCount * intervalMs;
  while (finish > performance.now()) await delay(Math.ceil(finish - performance.now()));
  elapsedMs = Math.round(performance.now() - started);
  // Check the live family at exit. Native children have already been checked at
  // each case close, and Windows may have reused their PIDs during the run.
  exitPids = (await sampleProcesses()).map((entry) => entry.id);
} catch (error) {
  workloadFailure = error;
} finally {
  try {
    await desktop.close();
  } catch (error) {
    workloadFailure ??= error;
  }
}
try {
  if (workloadFailure) throw workloadFailure;
  const deadline = performance.now() + 10_000;
  while (!exitPids.every(absent) && performance.now() < deadline) await delay(100);
  assert(exitPids.every(absent), 'A recorded owned process survived Electron exit');
  assert.deepEqual(await files(join(workspace, 'rich-preview-cache')), []);
  assert.equal(await hashFile(small), sampleHashes.small);
  assert.equal(await hashFile(large), sampleHashes.large);
  assert.equal(await hashFile('scripts/verify-desktop-soak.ts'), harnessSha256);
  for (const row of identities) assert.equal(await hashFile(join(runtime, row.path)), row.sha256);
  assert.equal(summaries.length, cycleCount);
  assert(cancelledCycles > 0, 'No cycle reached cancellation before commit');
  assert.equal(cancelledCycles + committedBeforeCancellation, cycleCount);
  assert(!pilot || committedBeforeCancellation > 0, 'Pilot missed the committed outcome');
  assert(pilot || diagnostic || elapsedMs! >= 8 * 60 * 60_000);
  const receipt = {
    kind: 'production-desktop-mixed-workload',
    passed: true,
    pilot,
    ...(diagnostic && { diagnostic, retentionLimit, formalSoak: false }),
    elapsedMs,
    intervalMs,
    cycleCount,
    startupMs,
    startupCacheCondition: 'system-cache-not-controlled',
    system: release(),
    electronVersion,
    targetSha256,
    harnessSha256,
    sampleHashes,
    observedOwnedProcesses: observedPids.size,
    liveFamilyAtShutdown: exitPids.length,
    knownTemporaryFilesRemaining: 0,
    cancelledCycles,
    committedBeforeCancellation,
    first: summaries[0],
    last: summaries.at(-1),
    peaks: {
      handles: Math.max(...summaries.map((row) => row.handles)),
      rss: Math.max(...summaries.map((row) => row.rss)),
      privateBytes: Math.max(...summaries.map((row) => row.privateBytes)),
      activeRss: Math.max(...summaries.map((row) => row.activeRss)),
      activeHandles: Math.max(...summaries.map((row) => row.activeHandles)),
    },
  };
  await writeFile(join(root, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n', {
    flag: 'wx',
  });
  await event('passed', { elapsedMs, cycleCount });
  console.log(JSON.stringify({ phase: 'passed', pilot, root, elapsedMs, cycleCount, startupMs }));
} catch (error) {
  await event('failed', { message: String(error), completedCycles: summaries.length });
  throw error;
}
