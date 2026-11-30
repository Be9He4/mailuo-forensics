import { afterEach, expect, it, vi } from 'vitest';
import { ChildProcess, execFile, spawn, type ExecFileOptions } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, toNamespacedPath } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PassThrough } from 'node:stream';
import { promisify } from 'node:util';
import type { CollectionJob, EvidenceRecord } from '@contracts';
import {
  WinInspectWorker,
  probeWinInspectWorker,
  stopWindowsWorker,
} from '@adapters/wininspect-worker';
import { checkWin32ReparsePoints } from '@adapters/wininspect-worker-reparse';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { AcquisitionService } from '@modules/acquisition/src/service';
import { BundleImportService } from '@modules/acquisition/src/bundle';
import { CollectionService } from '@modules/acquisition/src/collection';
import { syntheticReport } from './report-fixture';
import { batch2Sources, batch2Stages } from './fixtures/wininspect-batch2-sources';
import {
  collectionDetailPage,
  filterCollectionSources,
} from '../apps/desktop/src/features/collection-diagnostics';
import { linkFileOrJunction } from './fixtures/file-link';

const peer = resolve('tests/fixtures/wininspect-worker-peer.mjs');
const locked = Buffer.from('Synthetic binary identity, never executed');
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const now = () => new Date().toISOString();
const disposers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose();
});

type WorkerOptions = NonNullable<ConstructorParameters<typeof WinInspectWorker>[3]>;

async function fixture(
  mode = 'ok',
  {
    nativePlatform = false,
    nativeStop = false,
    bundleMismatch = false,
    checkReparsePoints,
    launch,
  }: { nativePlatform?: boolean; nativeStop?: boolean; bundleMismatch?: boolean } & Pick<
    WorkerOptions,
    'checkReparsePoints' | 'launch'
  > = {},
) {
  const root = await mkdtemp(join(tmpdir(), 'mailuo W1 中文 '));
  const workspace = join(root, 'workspace');
  const artifact = { path: join(root, 'fixture.exe'), sha256: sha256(locked) };
  const reportSource = join(root, 'report-source', 'synthetic.json');
  const raw = JSON.stringify({ ...syntheticReport(), errors: [], log_gaps: [] }).replace(
    '"size":"18446744073709551615"',
    '"size":18446744073709551615',
  );
  await mkdir(workspace);
  await mkdir(join(root, 'report-source'));
  await writeFile(artifact.path, locked);
  await writeFile(reportSource, raw);
  let repository = new SqliteWorkspaceRepository(workspace);
  const caseId = randomUUID();
  repository.insertCase({ id: caseId, name: 'W1 Synthetic', createdAt: now() });
  const launches: string[][] = [];
  const children: ChildProcess[] = [];
  const stopSyntheticTree = async (child: ChildProcess) => {
    if (mode !== 'wait') {
      child.kill();
      return;
    }
    await new Promise<void>((resolve, reject) =>
      child.send!('stop-synthetic-tree', (err) => (err ? reject(err) : resolve())),
    );
  };
  const stopProcess = vi.fn(stopSyntheticTree);
  disposers.push(async () => {
    for (const child of children)
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        const closed = new Promise((done) => child.once('close', done));
        if (child.connected) await stopSyntheticTree(child);
        else child.kill();
        await closed;
      }
    repository.close();
    await rm(root, { recursive: true, force: true });
  });
  const sources: EvidenceRecord[] = [];
  const worker = new WinInspectWorker(workspace, artifact, () => sources, {
    ...(!nativePlatform ? { platform: 'win32' } : {}),
    ...(!nativeStop ? { stopProcess } : {}),
    // Platform-independent protocol fixtures opt out; the native cases below exercise the default.
    checkReparsePoints: checkReparsePoints ?? (nativePlatform ? undefined : async () => {}),
    launch: (exe, args, options) => {
      expect(exe).toBe(artifact.path);
      expect(options.shell).toBe(false);
      launches.push(args);
      const child = launch
        ? launch(exe, args, options)
        : mode === 'enoent'
          ? spawn(join(root, 'absent.exe'), [], options)
          : spawn(process.execPath, [peer, mode, ...args], {
              ...options,
              ...(mode === 'wait' ? { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] } : {}),
              env: { ...process.env, WI_TEST_REPORT: reportSource },
            });
      children.push(child);
      return child;
    },
  });
  const read = vi.fn(async () => {
    throw new Error('must not read the report path again');
  });
  const reports = new AcquisitionService(repository, { read }, randomUUID, now);
  const importVerified = vi.spyOn(reports, 'importVerified');
  const warnings = '{"warnings":[]}';
  const manifest = [
    '文件\t大小\tSHA256',
    `report.json\t${Buffer.byteLength(raw)}\t${sha256(raw)}`,
    `export_warnings.json\t${Buffer.byteLength(warnings)}\t${sha256(warnings)}`,
  ].join('\n');
  const fileData = new Map([
    ['report.json', raw],
    ['manifest_sha256.txt', manifest],
    ['export_warnings.json', warnings],
  ]);
  const openBundle = vi.fn(async (_caseId: string, _bundleId: string, bundlePath: string) => ({
    destination: bundlePath,
    issues: [],
    enumerate: async () =>
      [...fileData].map(([relativePath, data]) => ({
        relativePath,
        nodeId: relativePath,
        size: String(Buffer.byteLength(data)),
        readable: true,
      })),
    copy: async (file: { relativePath: string }) => {
      const data = fileData.get(file.relativePath)!;
      return {
        destination: join(bundlePath, file.relativePath),
        sha256:
          bundleMismatch && file.relativePath === 'report.json' ? sha256('changed') : sha256(data),
        bytes: String(Buffer.byteLength(data)),
      };
    },
    text: async (path: string) =>
      [...fileData].find(([name]) => path === join(bundlePath, name))![1],
    close: async () => {},
  }));
  const bundles = new BundleImportService(
    repository,
    { open: openBundle },
    reports,
    randomUUID,
    now,
  );
  const collection = new CollectionService(repository, worker, reports, bundles, randomUUID, now);
  const reopen = () => {
    repository.close();
    repository = new SqliteWorkspaceRepository(workspace);
    return repository;
  };
  return {
    artifact,
    raw,
    root,
    workspace,
    caseId,
    worker,
    sources,
    launches,
    collection,
    children,
    importVerified,
    read,
    openBundle,
    stopProcess,
    stopSyntheticTree,
    repository,
    reopen,
  };
}

const controller = () => new AbortController();
function create(f: Awaited<ReturnType<typeof fixture>>, attachments = false, evtx = false) {
  return f.collection.create(f.caseId, 1, attachments, evtx);
}
async function run(
  f: Awaited<ReturnType<typeof fixture>>,
  job = create(f),
  signal = controller().signal,
  publish: (job: CollectionJob) => void = () => {},
) {
  return f.collection.run(job, signal, publish);
}
function noImports(f: Awaited<ReturnType<typeof fixture>>) {
  expect(f.importVerified).not.toHaveBeenCalled();
  expect(f.read).not.toHaveBeenCalled();
  expect(f.openBundle).not.toHaveBeenCalled();
  expect(f.repository.listAcquisitions()).toEqual([]);
  expect(f.repository.listBundles(f.caseId)).toEqual([]);
}

it('imports authoritative bytes and reopens structured progress, diagnostics and legacy job JSON at schema v10', async () => {
  const f = await fixture();
  const job = create(f);
  const progress: NonNullable<CollectionJob['worker']>['progress'][] = [];
  const result = await run(f, job, controller().signal, (current) => {
    progress.push(current.worker?.progress);
    if (current.state === 'importing')
      writeFileSync(join(current.directory!, 'collection.json'), '{"sibling":"not authoritative"}');
  });
  expect(result).toMatchObject({
    state: 'succeeded',
    issues: [],
    exitCode: 0,
    completedStages: ['主机信息'],
  });
  expect(result.worker?.terminal).toMatchObject({
    outcome: 'complete',
    report: { sha256: sha256(f.raw) },
  });
  expect(result.worker?.diagnostics?.sources.map((x) => x.status)).toEqual(['ok', 'empty']);
  expect(progress).toContainEqual(expect.objectContaining({ kind: 'started', elevated: null }));
  expect(progress).toContainEqual(
    expect.objectContaining({
      kind: 'stage',
      status: 'done',
      seq: 2,
      summary: '中文取证',
      counts: { records: '18446744073709551615' },
    }),
  );
  const { worker: _, ...oldShape } = { ...result, id: randomUUID() };
  f.repository.saveCollectionJob(oldShape);
  const reopened = f.reopen();
  expect(reopened.getCollectionJob(f.caseId, result.id)).toEqual(
    JSON.parse(JSON.stringify(result)),
  );
  expect(reopened.getCollectionJob(f.caseId, oldShape.id)).not.toHaveProperty('worker');
  expect(reopened.getAcquisition(f.caseId, result.reportId!)?.raw).toBe(f.raw);
  expect(f.read).not.toHaveBeenCalled();
  const db = new DatabaseSync(join(f.workspace, 'workspace.sqlite'), { readOnly: true });
  try {
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(10);
  } finally {
    db.close();
  }
});

it('captures exact raw stdout/stderr bytes, including split Chinese, CRLF and over 300 KiB of stderr', async () => {
  const f = await fixture();
  const job = await run(f);
  expect(job.state).toBe('succeeded');
  const stdout = await readFile(join(job.directory!, 'stdout.log'));
  const frames = stdout
    .toString('utf8')
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  const envelope = {
    protocolVersion: '1.0.0',
    runId: job.id,
    timestamp: '2026-11-26T01:02:03.123456789Z',
  };
  const diag = await readFile(join(job.directory!, 'diagnostics.json'));
  expect(stdout).toEqual(
    Buffer.from(
      [
        JSON.stringify({
          ...envelope,
          seq: 1,
          elapsedMs: '0',
          kind: 'started',
          days: 1,
          attachments: false,
          evtx: false,
          elevated: null,
        }) + '\n',
        JSON.stringify({
          ...envelope,
          seq: 2,
          elapsedMs: '0',
          kind: 'stage',
          stage: 'host',
          status: 'done',
          summary: '中文取证',
          counts: { records: '18446744073709551615' },
        }) + '\r\n',
        JSON.stringify({
          ...envelope,
          seq: 3,
          elapsedMs: '0',
          kind: 'terminal',
          outcome: 'complete',
          report: {
            relativePath: 'collection.json',
            sizeBytes: String(Buffer.byteLength(f.raw)),
            sha256: sha256(f.raw),
          },
          diagnostics: {
            relativePath: 'diagnostics.json',
            sizeBytes: String(diag.length),
            sha256: sha256(diag),
          },
        }) + '\n',
      ].join(''),
    ),
  );
  expect(frames.map((x) => x.kind)).toEqual(['started', 'stage', 'terminal']);
  expect(await readFile(join(job.directory!, 'stderr.log'))).toEqual(
    Buffer.from('stderr：诊断\r\n\u0000\n'.repeat(18000)),
  );
  expect(await f.collection.logs(f.caseId, job.id, 'stdout', '0', stdout.length)).toEqual({
    text: stdout.toString(),
    nextOffset: String(stdout.length),
    size: String(stdout.length),
  });
});

it.each([
  ['bad-json', 'WI_WORKER_PROTOCOL'],
  ['invalid-frame-utf8', 'WI_WORKER_PROTOCOL'],
  ['half-line', 'WI_WORKER_PROTOCOL'],
  ['oversize-line', 'WI_WORKER_PROTOCOL'],
  ['version', 'WI_WORKER_PROTOCOL_VERSION'],
  ['run-id', 'WI_WORKER_PROTOCOL'],
  ['seq-gap', 'WI_WORKER_PROTOCOL'],
  ['seq-repeat', 'WI_WORKER_PROTOCOL'],
  ['seq-back', 'WI_WORKER_PROTOCOL'],
  ['terminal-repeat', 'WI_WORKER_PROTOCOL'],
  ['after-terminal', 'WI_WORKER_PROTOCOL'],
  ['no-terminal', 'WI_WORKER_PROTOCOL'],
  ['context', 'WI_WORKER_PROTOCOL'],
  ['unsolicited-bundle', 'WI_WORKER_PROTOCOL'],
  ['missing-ref', 'WI_WORKER_PROTOCOL'],
  ['escape', 'WI_WORKER_PROTOCOL'],
  ['absolute', 'WI_WORKER_PROTOCOL'],
  ['report-link', 'WI_WORKER_PATH'],
  ['diag-link', 'WI_WORKER_PATH'],
  ['parent-link', 'WI_WORKER_PATH'],
  ['bundle-link', 'WI_WORKER_PATH'],
  ['missing-file', 'WI_WORKER_ARTIFACT'],
  ['empty-file', 'WI_WORKER_SIZE'],
  ['half-file', 'WI_WORKER_ARTIFACT'],
  ['invalid-file-utf8', 'WI_WORKER_ARTIFACT'],
  ['not-object', 'WI_WORKER_ARTIFACT'],
  ['oversize-file', 'WI_WORKER_SIZE'],
  ['size', 'WI_WORKER_SIZE'],
  ['hash', 'WI_WORKER_SHA256'],
  ['diag-hash', 'WI_WORKER_SHA256'],
  ['diag-run-id', 'WI_WORKER_PROTOCOL'],
  ['nonzero-missing', 'WI_WORKER_FAILED'],
  ['nonzero-size', 'WI_WORKER_SIZE'],
  ['failed', 'WI_WORKER_FAILED'],
  ['no-terminal-nonzero', 'WI_WORKER_PROTOCOL'],
  ['enoent', 'WI_WORKER_START'],
])('fails and blocks all imports for %s', async (mode, failureCode) => {
  const f = await fixture(mode);
  const result = await run(f, create(f, mode === 'bundle-link'));
  expect(result).toMatchObject({ state: 'failed', worker: { failureCode } });
  expect(result.issues).not.toHaveLength(0);
  if (mode.startsWith('nonzero')) expect(result.issues).toContain('采集器退出码：7');
  if (mode === 'no-terminal') expect(result.exitCode).toBe(0);
  if (mode === 'no-terminal-nonzero') {
    expect(result.exitCode).toBe(9);
    expect(result.worker?.terminal).toBeUndefined();
    expect(result.issues).toContain('采集器退出码：9');
  }
  if (mode === 'report-link' || mode === 'diag-link') {
    expect(result.exitCode).toBe(0);
    expect(result.worker?.terminal?.outcome).toBe('complete');
  }
  noImports(f);
  expect(f.launches).toHaveLength(1);
  expect(() => create(f)).not.toThrow();
});

it('blocks import on a crashing peer using the native process exit status', async () => {
  const f = await fixture('crash');
  const result = await run(f);
  const windows = process.platform === 'win32';
  // Windows self-termination is a numerical exit, not a POSIX signal.
  expect(f.children[0]).toMatchObject(
    windows ? { exitCode: 1, signalCode: null } : { exitCode: null, signalCode: 'SIGTERM' },
  );
  expect(result).toMatchObject({
    state: 'failed',
    exitCode: windows ? 1 : null,
    worker: { failureCode: windows ? 'WI_WORKER_PROTOCOL' : 'WI_WORKER_EXIT' },
  });
  expect(result.worker?.terminal).toBeUndefined();
  if (windows) expect(result.issues).toContain('采集器退出码：1');
  noImports(f);
});

it.each([
  ['failed-with-report', 0],
  ['failed-with-report-nonzero', 7],
] as const)('does not read or import valid artifacts from %s', async (mode, exitCode) => {
  const checkReparsePoints = vi.fn(async (_root: string, _parts: readonly string[]) => {});
  const f = await fixture(mode, { checkReparsePoints });
  const result = await run(f, create(f, true));
  expect(result).toMatchObject({
    state: 'failed',
    exitCode,
    worker: { failureCode: 'WI_WORKER_FAILED', terminal: { outcome: 'failed' } },
  });
  expect(result.issues).toContain('合成采集失败');
  if (exitCode) expect(result.issues).toContain('采集器退出码：7');
  expect(checkReparsePoints.mock.calls.map(([, parts]) => parts)).toEqual([[], [], []]);
  expect(result.worker?.diagnostics).toBeUndefined();
  expect(await readFile(join(result.directory!, 'collection.json'), 'utf8')).toBe(f.raw);
  expect(await readFile(join(result.directory!, 'bundle', 'report.json'), 'utf8')).toBe(f.raw);
  noImports(f);
});

it('settles and destroys both pipes on a no-PID spawn error without close', async () => {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const child = Object.assign(new ChildProcess(), { stdout, stderr });
  const f = await fixture('error-only', {
    launch: () => {
      queueMicrotask(() => child.emit('error', new Error('synthetic spawn failure')));
      return child;
    },
  });
  const result = await run(f);
  expect(result).toMatchObject({ state: 'failed', worker: { failureCode: 'WI_WORKER_START' } });
  expect(result.issues).toContain('synthetic spawn failure');
  expect(stdout.destroyed && stderr.destroyed).toBe(true);
  expect(f.stopProcess).not.toHaveBeenCalled();
  noImports(f);
}, 2000);

it('does not import an attachment report when the authoritative JSON object fails the ScanReport schema', async () => {
  const f = await fixture('bad-scanreport');
  const result = await run(f, create(f, true));
  expect(result.state).toBe('failed');
  expect(result.issues.join()).toContain('ScanReport');
  expect(f.openBundle).not.toHaveBeenCalled();
  expect(f.repository.listAcquisitions()).toEqual([]);
});

it.each([
  ['nonzero', '采集器退出码：7'],
  ['partial', 'SYNTHETIC_PARTIAL：合成部分完成'],
  ['diagnostic-partial', 'event_log/synthetic-2 合成通道 2：access-denied：E_ACCESS：拒绝读取'],
])('retains the authoritative report and truthful issues as partial for %s', async (mode, note) => {
  const f = await fixture(mode);
  const result = await run(f);
  expect(result.state).toBe('partial');
  expect(result.issues).toContain(note);
  expect(f.repository.getAcquisition(f.caseId, result.reportId!)?.raw).toBe(f.raw);
  if (mode === 'diagnostic-partial') {
    const sources = result.worker?.diagnostics?.sources;
    expect(sources?.map((x) => x.status)).toEqual([
      'ok',
      'empty',
      'access-denied',
      'channel-missing',
      'truncated',
      'parse-failed',
      'unsupported',
      'error',
    ]);
    expect(sources?.[2].recordCount).toBe('18446744073709551615');
    expect(result.issues).toHaveLength(6);
  }
});

it.each([false, true])(
  'links only the authoritative report to the bundle (mismatch=%s)',
  async (bundleMismatch) => {
    const f = await fixture('ok', { bundleMismatch });
    const abort = controller();
    const result = await run(f, create(f, true, true), abort.signal, (update) => {
      if (update.bundleId) abort.abort(); // Already committed; drain the associated bundle.
    });
    expect(result.state).toBe(bundleMismatch ? 'partial' : 'succeeded');
    expect(result.args?.slice(-2)).toEqual(['--attachments', '--evtx']);
    expect(f.read).not.toHaveBeenCalled();
    expect(f.repository.listAcquisitions()).toHaveLength(1);
    const bundle = f.repository.getBundle(f.caseId, result.bundleId!)!;
    if (bundleMismatch) expect(bundle.issues.join()).toContain('包内报告与 Worker 权威报告不一致');
    else expect(bundle.reportId).toBe(result.reportId);
  },
);

it('retains a truncation-only issue, native code and wide count after SQLite reopen', async () => {
  const f = await fixture('diag-truncated-only');
  const result = await run(f);
  expect(result.state).toBe('partial');
  expect(result.issues).toContain(
    'event_log/synthetic-0 合成通道 0：ok/truncated：1460：合成查询达到时间上限',
  );
  const afterRestart = f.reopen().listCollectionJobs(f.caseId, 0, 10).items[0];
  expect(afterRestart.worker?.diagnostics).toEqual(result.worker?.diagnostics);
  expect(afterRestart.worker?.diagnostics?.sources[0]).toMatchObject({
    recordCount: '18446744073709551615',
    truncated: true,
    code: '1460',
    detail: '合成查询达到时间上限',
  });
  expect(afterRestart.worker?.progress).toMatchObject({
    stage: 'event_log',
    status: 'partial',
    sourceIssues: '1',
  });
});

it('honors pre-cancel and verified-worker cancelled terminal even with report and bundle on disk', async () => {
  const f = await fixture('worker-cancelled');
  const abort = controller();
  abort.abort();
  expect((await run(f, create(f, true), abort.signal)).state).toBe('cancelled');
  expect(f.launches).toEqual([]);
  const result = await run(f, create(f, true));
  expect(result).toMatchObject({
    state: 'cancelled',
    worker: { terminal: { outcome: 'cancelled' } },
  });
  expect(await readFile(join(result.directory!, 'bundle', 'report.json'), 'utf8')).toBe(f.raw);
  noImports(f);
});

it('stops and drains an owned process tree on in-flight cancel without importing any leftover', async () => {
  const f = await fixture('wait');
  const abort = controller();
  const job = create(f, true);
  const result = await run(f, job, abort.signal, (update) => {
    if (update.worker?.progress?.kind === 'stage') abort.abort();
  });
  expect(result.state).toBe('cancelled');
  expect(f.stopProcess).toHaveBeenCalledOnce();
  const pid = Number(await readFile(join(result.directory!, 'tree-closed'), 'utf8'));
  expect(pid).toBeGreaterThan(0);
  expect(() => process.kill(pid, 0)).toThrow();
  expect(await readFile(join(result.directory!, 'bundle', 'report.json'), 'utf8')).toBe(f.raw);
  noImports(f);
});

it.each([
  { code: 128, exits: true, expected: 'cancelled' },
  { code: 128, exits: false, expected: 'failed' },
  { code: 5, exits: true, expected: 'failed' },
])(
  'classifies cancellation with taskkill code $code (exited=$exits)',
  async ({ code, exits, expected }) => {
    const f = await fixture('wait');
    const taskkill = vi.fn(async () => {
      const child = f.children[0];
      expect(child.exitCode).toBeNull();
      expect(child.signalCode).toBeNull();
      if (exits) {
        const closed = new Promise((resolve) => child.once('close', resolve));
        await f.stopSyntheticTree(child);
        await closed;
      }
      throw Object.assign(new Error('synthetic taskkill failure'), { code });
    });
    f.stopProcess.mockImplementationOnce((child) => stopWindowsWorker(child, taskkill, f.root));
    const abort = controller();
    const result = await run(f, create(f, true), abort.signal, (update) => {
      if (update.worker?.progress?.kind === 'stage') abort.abort();
    });
    expect(result.state).toBe(expected);
    expect(result.worker?.failureCode).toBe(expected === 'failed' ? 'WI_WORKER_STOP' : undefined);
    expect(taskkill).toHaveBeenCalledOnce();
    if (!exits) expect(f.children[0].exitCode).toBeNull();
    noImports(f);
  },
);

it('honors cancellation at the last boundary before report and bundle import', async () => {
  const f = await fixture();
  const abort = controller();
  const result = await run(f, create(f, true), abort.signal, (job) => {
    if (job.state === 'importing') abort.abort();
  });
  expect(result.state).toBe('cancelled');
  noImports(f);
});

it('rejects native Linux execution, lock drift, evidence output roots and existing run-directory links before spawn', async () => {
  const native = await fixture('ok', { nativePlatform: true });
  if (process.platform !== 'win32') {
    expect((await run(native)).worker?.failureCode).toBe('WI_WORKER_PLATFORM');
    expect(native.launches).toEqual([]);
  }
  const f = await fixture();
  await writeFile(f.artifact.path, 'drift');
  expect((await run(f)).worker?.failureCode).toBe('WI_WORKER_CHANGED');
  await writeFile(f.artifact.path, locked);
  f.sources.push({
    id: randomUUID(),
    caseId: f.caseId,
    sourcePath: f.root,
    name: 'synthetic evidence root',
    kind: 'native',
    createdAt: now(),
  });
  expect((await run(f)).worker?.failureCode).toBe('EVIDENCE_WRITE');
  f.sources.length = 0;
  await symlink(f.workspace, join(f.root, 'collection-runs'), 'junction');
  expect((await run(f)).worker?.failureCode).toBe('WI_WORKER_PATH');
  expect(f.launches).toEqual([]);
  noImports(f);
});

it('blocks launch when the reparse-point check rejects a prepared directory', async () => {
  const checkReparsePoints = vi.fn(async () => {
    throw new Error('synthetic reparse point');
  });
  const f = await fixture('ok', { checkReparsePoints });
  const result = await run(f);
  expect(result).toMatchObject({ state: 'failed', worker: { failureCode: 'WI_WORKER_PATH' } });
  expect(checkReparsePoints).toHaveBeenCalledWith(join(f.root, 'collection-runs'), []);
  expect(f.launches).toEqual([]);
  noImports(f);
});

it('retains all 1,280 batch 2 observations across IPC, filtering, pagination and SQLite reopen', async () => {
  const f = await fixture('diag-batch2-scale');
  const published: Record<string, string | undefined> = {};
  const result = await run(f, create(f), controller().signal, (job) => {
    const progress = job.worker?.progress;
    if (progress?.kind === 'stage') published[progress.stage] = progress.sourceIssues;
  });
  expect(result.state).toBe('partial');
  expect(result.worker?.terminal?.outcome).toBe('partial');
  expect(published).toEqual(Object.fromEntries(batch2Stages.map((stage) => [stage, '130'])));
  const restarted = f.reopen().getCollectionJob(f.caseId, result.id)!;
  const rows = restarted.worker?.diagnostics?.sources;
  expect(rows).toEqual(batch2Sources());
  expect(restarted.reportId).toBe(result.reportId);
  const restricted = filterCollectionSources(rows!, 'baseline', 'issues');
  expect(restricted).toHaveLength(130);
  const first = collectionDetailPage(restricted, 0);
  expect(first.rows).toHaveLength(24);
  const allPages = Array.from(
    { length: first.pageCount },
    (_, i) => collectionDetailPage(restricted, i).rows,
  ).flat();
  expect(allPages).toEqual(restricted);
  expect(allPages.at(-1)?.code).toBe('0x8004100E');
  const denied = filterCollectionSources(rows!, 'baseline', 'access-denied');
  expect(denied).toHaveLength(20);
  expect(collectionDetailPage(denied, 5).index).toBe(0);
});

it.each(['collection.json', 'diagnostics.json', 'bundle'])(
  'blocks all imports when the reparse-point check rejects %s',
  async (name) => {
    const checkReparsePoints = vi.fn(async (_root: string, parts: readonly string[]) => {
      if (parts[0] === name) throw new Error('synthetic reparse point');
    });
    const f = await fixture('ok', { checkReparsePoints });
    const result = await run(f, create(f, true));
    expect(result).toMatchObject({ state: 'failed', worker: { failureCode: 'WI_WORKER_PATH' } });
    expect(checkReparsePoints).toHaveBeenCalledWith(result.directory, [name]);
    noImports(f);
  },
);

it('rejects stdout.log replaced by a link without invoking the reparse-point hook for logs', async () => {
  const checkReparsePoints = vi.fn(async () => {});
  const f = await fixture('ok', { checkReparsePoints });
  const result = await run(f);
  const stdout = join(result.directory!, 'stdout.log');
  checkReparsePoints.mockClear();
  expect(await f.collection.logs(f.caseId, result.id, 'stdout', '0', 1)).toMatchObject({
    text: '{',
    nextOffset: '1',
  });
  await unlink(stdout);
  const target = join(result.directory!, 'collection.json');
  await linkFileOrJunction(target, stdout, async () => {
    const directory = join(f.root, 'log-target');
    await mkdir(directory);
    await symlink(directory, stdout, 'junction');
  });
  expect((await lstat(stdout)).isSymbolicLink()).toBe(true);
  await expect(f.collection.logs(f.caseId, result.id, 'stdout', '0', 16)).rejects.toMatchObject({
    code: 'WI_WORKER_PATH',
  });
  expect(checkReparsePoints).not.toHaveBeenCalled();
});

it('rejects non-integer, non-positive and oversized log lengths', async () => {
  const f = await fixture();
  const result = await run(f);
  for (const length of [NaN, Infinity, -1, 0, 1.5, 1024 * 1024 + 1, Number.MAX_SAFE_INTEGER + 1])
    await expect(
      f.collection.logs(f.caseId, result.id, 'stdout', '0', length),
    ).rejects.toMatchObject({
      code: 'LENGTH_RANGE',
    });
});

function probe(f: Awaited<ReturnType<typeof fixture>>, mode: string, platform = 'win32') {
  const execute = vi.fn<
    NonNullable<NonNullable<Parameters<typeof probeWinInspectWorker>[1]>['execute']>
  >((exe, args, options, done) => {
    expect(exe).toBe(f.artifact.path);
    expect(args).toEqual(['--describe']);
    expect(options.shell).toBe(false);
    return execFile(process.execPath, [peer, mode, ...args], options, done);
  });
  return {
    execute,
    result: probeWinInspectWorker(f.artifact, {
      platform,
      execute,
      timeoutMs: mode === 'timeout' ? 180 : 2000,
    }),
  };
}
it('performs a describe-only handshake with the real peer through bounded execFile', async () => {
  const f = await fixture();
  const { result, execute } = probe(f, 'ok');
  expect(await result).toMatchObject({
    state: 'available',
    detail: expect.stringContaining('未执行采集'),
    descriptor: {
      protocolVersion: '1.0.0',
      stages: expect.arrayContaining([{ key: 'event_log', label: '系统日志' }]),
      capabilities: { collect: true, responseActions: false },
    },
  });
  expect(execute).toHaveBeenCalledOnce();
});
it.each([
  'version',
  'missing-field',
  'no-collect',
  'no-stages',
  'bad-json',
  'actions',
  'unknown-capability',
  'oversize',
  'timeout',
  'multi',
  'platform',
  'nonzero',
])('rejects describe peer mode %s', async (mode) => {
  const f = await fixture();
  const { result, execute } = probe(f, mode);
  expect(await result).toMatchObject({
    state: 'unavailable',
    ...(mode === 'version' ? { errorCode: 'WI_WORKER_PROTOCOL_VERSION' } : {}),
    ...(['no-collect', 'no-stages'].includes(mode) ? { errorCode: 'WI_WORKER_PROTOCOL' } : {}),
  });
  expect(execute).toHaveBeenCalledOnce();
});
it('does not invoke --describe for unsupported platforms, missing binaries or lock drift', async () => {
  const f = await fixture();
  const unsupported = probe(f, 'ok', 'linux');
  expect((await unsupported.result).state).toBe('unsupported');
  expect(unsupported.execute).not.toHaveBeenCalled();
  await writeFile(f.artifact.path, 'drift');
  const drift = probe(f, 'ok');
  expect(await drift.result).toMatchObject({
    state: 'unavailable',
    errorCode: 'WI_WORKER_CHANGED',
  });
  expect(drift.execute).not.toHaveBeenCalled();
  await rm(f.artifact.path);
  const missing = probe(f, 'ok');
  expect((await missing.result).state).toBe('unavailable');
  expect(missing.execute).not.toHaveBeenCalled();
});

const windowsX64 = process.platform === 'win32' && process.arch === 'x64';
const win32PathError = {
  code: 'WI_WORKER_PATH',
  message: expect.stringContaining('GetFileAttributesW：检测到重解析点 (0x400)'),
};

it.runIf(windowsX64)(
  'Win32: GetFileAttributesW accepts Chinese/space and >260-unit paths, rejects junction roots, intermediate junctions and absent paths',
  async () => {
    const f = await fixture();
    const longParts = Array.from({ length: 5 }, () => '中文 空格' + '字'.repeat(60));
    const deep = join(f.root, ...longParts);
    expect(deep.length).toBeGreaterThan(260);
    await mkdir(deep, { recursive: true });
    await writeFile(join(deep, '报告 正常.json'), '{}');
    await expect(
      checkWin32ReparsePoints(toNamespacedPath(f.root), [...longParts, '报告 正常.json']),
    ).resolves.toBeUndefined();
    await expect(checkWin32ReparsePoints(deep, [])).resolves.toBeUndefined();
    const junction = join(f.root, '目录 接合点');
    await symlink(deep, junction, 'junction');
    await expect(checkWin32ReparsePoints(junction, [])).rejects.toMatchObject(win32PathError);
    await expect(
      checkWin32ReparsePoints(f.root, ['目录 接合点', '报告 正常.json']),
    ).rejects.toMatchObject(win32PathError);
    await expect(checkWin32ReparsePoints(f.root, ['不存在'])).rejects.toMatchObject({
      code: 'WI_WORKER_PATH',
      message: expect.stringContaining('GetFileAttributesW：INVALID_FILE_ATTRIBUTES'),
    });
  },
);

it.runIf(windowsX64)(
  'Win32: default GetFileAttributesW blocks a junction collection root before spawn, zero imports',
  async () => {
    const f = await fixture('ok', { nativePlatform: true });
    await mkdir(join(f.root, 'root-target'));
    await symlink(join(f.root, 'root-target'), join(f.root, 'collection-runs'), 'junction');
    const result = await run(f);
    expect(result).toMatchObject({ state: 'failed', worker: { failureCode: 'WI_WORKER_PATH' } });
    expect(result.issues).toContainEqual(win32PathError.message);
    expect(f.launches).toEqual([]);
    noImports(f);
  },
);

it.runIf(windowsX64).each(['report', 'diagnostics', 'bundle'])(
  'Win32: default GetFileAttributesW blocks a junction on the %s path, zero imports',
  async (which) => {
    const f = await fixture('win32-junction-' + which, { nativePlatform: true });
    const result = await run(f, create(f, true));
    expect(result).toMatchObject({
      state: 'failed',
      exitCode: 0,
      worker: { failureCode: 'WI_WORKER_PATH', terminal: { outcome: 'complete' } },
    });
    expect(result.issues).toContainEqual(win32PathError.message);
    noImports(f);
  },
);

it.runIf(windowsX64)(
  'Win32: default GetFileAttributesW imports the synthetic report and diagnostics from a normal Chinese path',
  async () => {
    const f = await fixture('ok', { nativePlatform: true });
    const result = await run(f);
    expect(result).toMatchObject({
      state: 'succeeded',
      directory: expect.stringContaining('mailuo W1 中文 '),
      worker: { diagnostics: { runId: result.id } },
    });
    expect(f.importVerified).toHaveBeenCalledOnce();
  },
);

const worker2aPath = resolve(
  process.env.MAILUO_WI_W1_2A_WORKER ?? '.work/wi-w1-2a/target/release/LovelyWinInspectWorker.exe',
);
it.runIf(windowsX64 && (!!process.env.MAILUO_WI_W1_2A_WORKER || existsSync(worker2aPath)))(
  'Win32: probe performs the locked 2A --describe handshake and rejects digest drift before spawn',
  async () => {
    const artifact = {
      path: worker2aPath,
      sha256: 'ff7f0fb612423f9c2bf8a6d360c8ee6116f434b4736052cefb03b44d9b43bb84',
    };
    const real = await probeWinInspectWorker(artifact);
    expect(real).toMatchObject({
      state: 'available',
      descriptor: {
        platform: 'win32',
        protocolVersion: '1.0.0',
        worker: {
          subsystem: 'console',
          upstreamCommit: '525087c48a96967705936ed2de3c736385e69931',
        },
        capabilities: { collect: true, responseActions: false },
      },
    });
    expect(real.descriptor?.stages).toHaveLength(10);
    const execute =
      vi.fn<NonNullable<NonNullable<Parameters<typeof probeWinInspectWorker>[1]>['execute']>>();
    await expect(
      probeWinInspectWorker({ ...artifact, sha256: '0'.repeat(64) }, { execute }),
    ).resolves.toMatchObject({ state: 'unavailable', errorCode: 'WI_WORKER_CHANGED' });
    expect(execute).not.toHaveBeenCalled();
  },
);

it.runIf(windowsX64)(
  'Win32: real taskkill /T /F ends the owned parent and grandchild on cancel, zero imports',
  async () => {
    const f = await fixture('wait', { nativePlatform: true, nativeStop: true });
    const abort = controller();
    const result = await run(f, create(f, true), abort.signal, (update) => {
      if (update.worker?.progress?.kind === 'stage') abort.abort();
    });
    expect(result.state).toBe('cancelled');
    const grandchild = Number(await readFile(join(result.directory!, 'child-pid'), 'utf8'));
    const parent = f.children[0].pid!;
    expect(parent).toBeGreaterThan(0);
    expect(grandchild).toBeGreaterThan(0);
    expect(grandchild).not.toBe(parent);
    await vi.waitFor(() => {
      for (const pid of [parent, grandchild])
        expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
    });
    expect(await readFile(join(result.directory!, 'bundle', 'report.json'), 'utf8')).toBe(f.raw);
    noImports(f);
  },
);

it.runIf(windowsX64)(
  'Win32: real taskkill exit 128 is excused only after the owned child exits',
  async () => {
    const f = await fixture('wait', { nativePlatform: true });
    const taskkill = vi.fn(async (exe: string, args: string[], options: ExecFileOptions) => {
      const child = f.children[0];
      expect(args).toEqual(['/PID', String(child.pid), '/T', '/F']);
      const closed = new Promise((resolve) => child.once('close', resolve));
      await f.stopSyntheticTree(child);
      await closed;
      expect(child.exitCode).toBe(0);
      // Reproduce the OS no-such-PID response without targeting a potentially recycled PID.
      const operation = promisify(execFile)(exe, ['/PID', '4294967295', '/T', '/F'], options);
      await expect(operation).rejects.toMatchObject({ code: 128 });
      return operation;
    });
    f.stopProcess.mockImplementationOnce((child) => stopWindowsWorker(child, taskkill));
    const abort = controller();
    const result = await run(f, create(f, true), abort.signal, (update) => {
      if (update.worker?.progress?.kind === 'stage') abort.abort();
    });
    expect(result.state).toBe('cancelled');
    expect(result.worker?.failureCode).toBeUndefined();
    expect(taskkill).toHaveBeenCalledOnce();
    noImports(f);
  },
);
