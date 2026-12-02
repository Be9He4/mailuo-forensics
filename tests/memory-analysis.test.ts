import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inspectMemory } from '@adapters/memory-probe';
import { WorkspaceMemoryStore } from '@adapters/memory-store';
import { createApplication } from '@application';
import {
  memoryArtifact,
  type AppRequest,
  type BitlockerState,
  type CaseRecord,
  type EvidenceRecord,
  type CorrelationResult,
  type CorrelationRun,
  type InvestigationDocument,
  type InvestigationLanding,
  type MemoryEngineDescriptor,
  type MemoryImageSummary,
  type MemoryIndex,
  type MemoryPage,
  type MemoryRunInput,
  type MemoryRunRecord,
  type SynthesisPage,
  type SynthesisSnapshot,
  type SynthesisTimelinePage,
  type TaskRecord,
  type TimelinePage,
} from '@contracts';
import { syntheticReport } from './report-fixture';
import {
  crashDump,
  elfCore,
  ex05Sha,
  ex05Time,
  highAddress,
  lime,
  memoryPeerPath,
} from './fixtures/memory-images';

const roots: string[] = [];
const apps: Awaited<ReturnType<typeof createApplication>>[] = [];
const hash = (v: Buffer | string) => createHash('sha256').update(v).digest('hex');
const signal = () => new AbortController().signal;
const pathToPeer = resolve(memoryPeerPath);
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function temp() {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-ex05-test-'));
  roots.push(root);
  return root;
}
async function application(root: string, config = pathToPeer, cliPath?: string) {
  const workspace = join(root, 'workspace');
  const app = await createApplication({
    dataRoot: workspace,
    repoRoot: resolve('.'),
    volatilityCommand: config,
    cliPath,
  });
  apps.push(app);
  async function call<T = unknown>(req: AppRequest) {
    const response = await app.invoke(req);
    if (!response.ok) throw new Error(response.error.code + ': ' + response.error.message);
    return response.data as T;
  }
  async function reject(req: AppRequest, code: string) {
    expect(await app.invoke(req)).toMatchObject({ ok: false, error: { code } });
  }
  return { app, call, reject, workspace };
}
async function ready(cfg?: string, cliPath?: string) {
  const root = await temp();
  const { app, call, reject, workspace } = await application(root, cfg, cliPath);
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'EX05 合成案件',
  });
  const inbox = join(root, 'offline');
  await mkdir(inbox);
  const place = async (name: string, bytes: Buffer | string) => {
    const path = join(inbox, name);
    await writeFile(path, bytes);
    return path;
  };
  const register = (path: string, raw = false) =>
    call<MemoryImageSummary>({ operation: 'memory.register', caseId, path, raw });
  const start = (imageId: string, input: MemoryRunInput) =>
    call<MemoryRunRecord>({ operation: 'memory.start', caseId, imageId, input });
  const page = (runId: string, p = 0, pageSize = 100) =>
    call<MemoryPage>({ operation: 'memory.page', caseId, runId, page: p, pageSize });
  const wait = async (r: MemoryRunRecord) => {
    expect(r.state).toBe('queued');
    for (let i = 0; i < 500; i++) {
      const result = await page(r.id);
      if (!['queued', 'running'].includes(result.run.state)) return result;
      await delay(20);
    }
    throw new Error('内存分析未终止：' + r.id);
  };
  return { app, root, workspace, call, reject, place, register, start, wait, page, caseId, inbox };
}

describe('EX05 read-only header and builtin scan', () => {
  it('keeps reordered WI documents and standalone process arrays out of RAW registration, not embedded bytes', async () => {
    const f = await ready();
    const report = JSON.stringify({ padding: 'x'.repeat(65536), ...syntheticReport() });
    const inventory = JSON.stringify(syntheticReport().processes);
    for (const [name, text] of [
      ['reordered.raw', report],
      ['processes.img', inventory],
      ['truncated.img', JSON.stringify(syntheticReport()).slice(0, 8192)],
      ['unicode.raw', Buffer.from('\ufeff' + inventory, 'utf16le')],
    ] as const) {
      const path = await f.place(name, text);
      await f.reject(
        { operation: 'memory.register', caseId: f.caseId, path, raw: true },
        'MEMORY_SOURCE_NOT_IMAGE',
      );
    }
    const embedded = Buffer.concat([
      Buffer.from(JSON.stringify(syntheticReport())),
      Buffer.from([0, 0xff]),
    ]);
    expect(await f.register(await f.place('embedded.raw', embedded), true)).toMatchObject({
      format: 'raw',
      sha256: hash(embedded),
    });
    expect(
      (await f.call<MemoryIndex>({ operation: 'memory.list', caseId: f.caseId })).images,
    ).toHaveLength(1);
  });

  it('recognizes LiME, ELF64 LE/BE, both Windows dumps, hibernation, RAW declaration and unknown', async () => {
    const root = await temp();
    const payload = Buffer.from('EX05 synthetic range');
    const inspect = async (name: string, bytes: Buffer, raw = false) => {
      const path = join(root, name);
      await writeFile(path, bytes);
      const item = await inspectMemory(path, raw, [], signal());
      expect(item).toMatchObject({
        size: String(bytes.length),
        sha256: hash(bytes),
        source: { access: 'read-only' },
      });
      return item;
    };
    const l = await inspect('lime.img', Buffer.concat([lime(payload), lime(payload, 0n)]));
    expect(l.format).toBe('lime');
    expect(l.segments).toMatchObject([
      { fileOffset: '32', fileSize: String(payload.length), physicalAddress: highAddress },
      { fileOffset: String(64 + payload.length), physicalAddress: '0' },
    ]);
    for (const le of [true, false]) {
      const elf = await inspect('core-' + le, elfCore(payload, le));
      expect(elf).toMatchObject({
        format: 'elf-core',
        segments: [{ fileOffset: '120', virtualAddress: highAddress }],
      });
    }
    for (const wide of [true, false]) {
      const dump = await inspect('crash-' + wide, crashDump(wide));
      expect(dump).toMatchObject({
        format: 'windows-dmp',
        header: { bits: wide ? 64 : 32 },
        segments: [
          { fileOffset: wide ? '8192' : '4096', fileSize: '4096', physicalAddress: '131072' },
        ],
      });
    }
    expect(await inspect('truncated.dmp', Buffer.from('PAGEDU64'))).toMatchObject({
      format: 'windows-dmp',
      segments: [],
      warnings: ['Windows 崩溃转储头部截断。'],
    });
    expect((await inspect('hiberfil.sys', Buffer.from('hibrEX05'))).format).toBe('hiberfil');
    expect((await inspect('no-signature.raw', payload)).format).toBe('unknown');
    expect((await inspect('confirmed.raw', payload, true)).format).toBe('raw');
  });

  it('scans across chunk boundaries and UTF-16LE parity, bounds reads, preserves SHA and refuses aliases/overlap', async () => {
    const f = await ready();
    const bytes = Buffer.alloc(220000);
    bytes.write('https://ex05.example/path', 65530);
    bytes.write('UTF16-CANDIDATE 192.0.2.10', 131065, 'utf16le');
    bytes.write('合成线索四字', 132001, 'utf16le');
    bytes.write('OUTSIDE-LIMIT', 200000);
    const path = await f.place('offline.raw', bytes);
    const meta = await lstat(path, { bigint: true });
    const image = await f.register(path, true);
    expect(image.sha256).toBe(hash(bytes));
    const result = await f.wait(
      await f.start(image.id, {
        plugin: 'ioc-scan',
        scan: { maxBytes: 140000, terms: ['UTF16-CANDIDATE', 'ex05.example', '合成线索'] },
      }),
    );
    expect(result.run.state).toBe('partial');
    expect(result.run.warnings.join()).toContain('140000');
    expect(result.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fileOffset: '65530',
          fields: expect.objectContaining({ encoding: 'ascii', matchedTerms: ['ex05.example'] }),
        }),
        expect.objectContaining({
          fileOffset: '131065',
          fields: expect.objectContaining({ encoding: 'utf-16le', iocs: ['192.0.2.10'] }),
        }),
        expect.objectContaining({
          fileOffset: '132001',
          byteLength: '12',
          fields: expect.objectContaining({
            encoding: 'utf-16le',
            text: '合成线索四字',
            matchedTerms: ['合成线索'],
          }),
        }),
      ]),
    );
    expect(result.items.find((r) => r.title.includes('OUTSIDE'))).toBeUndefined();
    expect(await f.page(result.run.id, 1, 1)).toMatchObject({
      total: result.total,
      items: [result.items[1]],
    });
    const inside = join(f.workspace, 'inside.raw');
    await writeFile(inside, bytes.subarray(0, 128));
    const request = (path: string) =>
      ({ operation: 'memory.register', caseId: f.caseId, path, raw: true }) as const;
    await f.reject(request(inside), 'MEMORY_SOURCE_PATH');
    const report = await f.place('wi-not-a-dump.json', JSON.stringify(syntheticReport()));
    await f.reject(request(report), 'MEMORY_SOURCE_NOT_IMAGE');
    if (process.platform !== 'win32') {
      const alias = join(f.inbox, 'alias');
      await symlink(path, alias);
      await f.reject(request(alias), 'MEMORY_SOURCE_PATH');
    }
    expect(hash(await readFile(path))).toBe(image.sha256);
    const after = await lstat(path, { bigint: true });
    expect([after.mtimeNs, after.ctimeNs, after.mode]).toEqual([
      meta.mtimeNs,
      meta.ctimeNs,
      meta.mode,
    ]);
    await writeFile(path, bytes.subarray(0, 32));
    const changed = await f.wait(
      await f.start(image.id, { plugin: 'ioc-scan', scan: { maxBytes: 100, terms: [] } }),
    );
    expect(changed.run.error?.code).toBe('MEMORY_SOURCE_CHANGED');
  });
});

describe.runIf(process.platform !== 'win32')('EX05 synthetic Volatility CLI', () => {
  it('probes real command availability, preserves exact v/p addresses and the pstree hierarchy', async () => {
    const f = await ready();
    const engines = await f.call<MemoryEngineDescriptor[]>({ operation: 'memory.engines' });
    expect(engines.find((e) => e.id === 'volatility3')).toMatchObject({
      state: 'available',
      version: '2.99.1',
      symbols: 'image-dependent',
      plugins: expect.arrayContaining(['pslist', 'malfind']),
    });
    const image = await f.register(
      await f.place('a b.lime', lime(Buffer.from('EX05-PEER-FIXTURE'))),
    );
    const v = await f.wait(await f.start(image.id, { plugin: 'pstree' }));
    expect(v.run).toMatchObject({
      state: 'succeeded',
      engineVersion: '2.99.1',
      pluginVersion: null,
    });
    expect(v.items).toMatchObject([
      {
        virtualAddress: highAddress,
        rawTreePath: [0],
        fields: { 'Offset(V)': highAddress },
        ref: { basis: 'logical-only', recordKeys: { virtualAddress: highAddress } },
      },
      { virtualAddress: highAddress, rawTreePath: [0, 0] },
    ]);
    expect(v.items[0].fileOffset).toBeUndefined();
    const p = await f.wait(await f.start(image.id, { plugin: 'psscan' }));
    expect(p.items[0]).toMatchObject({
      physicalAddress: highAddress,
      fileOffset: '32',
      byteLength: '1',
      ref: { ranges: [{ offset: '32', length: '1', unit: 'bytes' }] },
    });
    expect(memoryArtifact.safeParse({ ...p.items[0], fileOffset: '33' }).success).toBe(false);
    // Still valid u64, but the presentation and the persisted source locator disagree.
    const resultPath = join(f.workspace, `memory-${f.caseId}-run-${v.run.id}.json`);
    const document = JSON.parse(await readFile(resultPath, 'utf8'));
    document.rows[0].virtualAddress = '0';
    await writeFile(resultPath, JSON.stringify(document));
    await f.reject(
      { operation: 'memory.page', caseId: f.caseId, runId: v.run.id, page: 0, pageSize: 25 },
      'MEMORY_STORE_CORRUPT',
    );
  });

  it('distinguishes missing symbols, nonzero exit, bad output, partial and valid empty data', async () => {
    const f = await ready();
    for (const [marker, state, code] of [
      ['MISSING_SYMBOLS', 'failed', 'MEMORY_SYMBOLS_UNAVAILABLE'],
      ['NONZERO', 'failed', 'MEMORY_ENGINE_EXIT'],
      ['BROKEN_JSON', 'failed', 'MEMORY_ENGINE_PROTOCOL'],
      ['WARN', 'partial', null],
      ['EMPTY_RESULT', 'succeeded', null],
    ] as const) {
      const image = await f.register(await f.place(marker, 'EX05-PEER-FIXTURE ' + marker), true);
      const result = await f.wait(await f.start(image.id, { plugin: 'pslist' }));
      expect(result.run.state).toBe(state);
      expect(result.run.error?.code ?? null).toBe(code);
      if (marker === 'MISSING_SYMBOLS')
        expect(result.run).toMatchObject({
          availability: 'unavailable',
          engineVersion: '2.99.1',
          pluginName: 'windows.pslist.pslist',
          warnings: [expect.stringContaining('符号表')],
        });
      expect(result.total).toBe(marker === 'WARN' ? 1 : 0);
    }
    const unavailable = await ready(join(f.root, 'not-installed'));
    const engines = await unavailable.call<MemoryEngineDescriptor[]>({
      operation: 'memory.engines',
    });
    expect(engines.find((e) => e.id === 'volatility3')).toMatchObject({
      state: 'unavailable',
      version: null,
      plugins: [],
    });
  });

  it('terminates a running peer, removes private output and records the cancelled terminal', async () => {
    const f = await ready();
    const image = await f.register(await f.place('wait', 'EX05-PEER-FIXTURE WAIT'), true);
    const queued = await f.start(image.id, { plugin: 'pslist' });
    let pid = 0;
    await vi.waitFor(
      async () => {
        const home = (await readdir(f.workspace)).find((name) => name.startsWith('memory-vol3-'));
        expect(home).toBeTruthy();
        pid = +(await readFile(join(f.workspace, home!, 'peer-running'), 'utf8'));
        expect(pid).toBeGreaterThan(1);
      },
      { timeout: 5000, interval: 30 },
    );
    await f.call({ operation: 'memory.cancel', caseId: f.caseId, runId: queued.id });
    const result = await f.wait(queued);
    expect(result.run.state).toBe('cancelled');
    expect(result.items).toEqual([]);
    expect(() => process.kill(pid, 0)).toThrow();
    expect((await readdir(f.workspace)).some((n) => n.startsWith('memory-vol3-'))).toBe(false);
  });

  it('freezes EX02 time and cross-source associations, locates EX03 rows after restart and exports with manifests', async () => {
    const f = await ready();
    const path = await f.place('corporate-memory.raw', 'EX05-PEER-FIXTURE');
    const image = await f.register(path, true);
    const result = await f.wait(await f.start(image.id, { plugin: 'pslist' }));
    const row = result.items[0];
    const wi = await f.place(
      'wi.json',
      JSON.stringify({
        ...syntheticReport(),
        processes: [
          {
            name: 'ex05-agent.exe',
            pid: 4242,
            command_line: 'ex05-agent.exe --synthetic',
            sha256: ex05Sha,
          },
        ],
        connections: [{ remote_addr: '192.0.2.10' }],
        timeline: [{ time: '2026-01-01T00:05:06.123456789Z', title: 'same instant' }],
      }),
    );
    await f.call({ operation: 'acquisition.import', caseId: f.caseId, path: wi });
    const basket = await f.call<InvestigationDocument>({
      operation: 'investigation.change',
      caseId: f.caseId,
      change: { kind: 'add', target: row.target },
    });
    expect(basket.items[0]).toMatchObject({
      evidenceLabel: '离线内存镜像 · corporate-memory.raw',
      ref: row.ref,
      times: [{ role: 'CreateTime', original: ex05Time }],
    });
    const snapshot = await f.call<SynthesisSnapshot>({
      operation: 'synthesis.capture',
      caseId: f.caseId,
    });
    const base = { caseId: f.caseId, snapshotId: snapshot.snapshotId };
    const events = await f.call<SynthesisTimelinePage>({
      ...base,
      operation: 'synthesis.timeline',
      page: 0,
      pageSize: 100,
      filter: {
        sources: snapshot.sources.map((s) => s.key),
        keyword: '',
        types: [],
        group: 'merged',
      },
    });
    const event = events.items.find((item) => item.sourceKind === 'memory-artifact')!;
    expect(event).toMatchObject({
      memoryImageId: image.id,
      rawTimestamp: ex05Time,
      sortEpochNs: '1767225906123456789',
      target: row.target,
    });
    const correlation = await f.call<CorrelationRun>({
      ...base,
      operation: 'synthesis.correlate',
      includeNotes: false,
      windowSeconds: 1,
    });
    const matches = await f.call<SynthesisPage<CorrelationResult>>({
      ...base,
      operation: 'synthesis.results',
      runId: correlation.runId,
      page: 0,
      pageSize: 100,
    });
    expect(matches.items.map((m) => m.key)).toEqual(
      expect.arrayContaining([
        'pid:4242',
        'cmdline:ex05-agent.exe --synthetic',
        'ip:192.0.2.10',
        'name:ex05-agent.exe',
        'sha256:' + ex05Sha,
      ]),
    );
    await expect(
      f.call<InvestigationLanding>({
        ...base,
        operation: 'synthesis.locate',
        selection: { kind: 'event', itemId: event.id },
        refIndex: 0,
      }),
    ).resolves.toMatchObject({ kind: 'memory-artifact', target: row.target });
    const output = join(f.root, 'exports');
    await mkdir(output);
    await f.reject(
      {
        operation: 'memory.export',
        caseId: f.caseId,
        runId: result.run.id,
        format: 'json',
        destination: f.inbox,
      },
      'EVIDENCE_WRITE',
    );
    for (const format of ['json', 'csv'] as const) {
      const receipt = await f.call<{ directory: string }>({
        operation: 'memory.export',
        caseId: f.caseId,
        runId: result.run.id,
        format,
        destination: output,
      });
      const name = 'memory.' + format;
      const bytes = await readFile(join(receipt.directory, name));
      expect(bytes.toString()).toContain(highAddress);
      expect(await readFile(join(receipt.directory, 'manifest_sha256.txt'), 'utf8')).toBe(
        hash(bytes) + '  ' + name + '\n',
      );
    }
    await f.app.close();
    const reopened = await application(f.root);
    expect(
      await reopened.call<MemoryIndex>({ operation: 'memory.list', caseId: f.caseId }),
    ).toMatchObject({
      images: [{ sha256: hash('EX05-PEER-FIXTURE') }],
      runs: [{ state: 'succeeded' }],
    });
    expect(
      await reopened.call<InvestigationLanding>({
        operation: 'investigation.locate',
        caseId: f.caseId,
        itemId: basket.items[0].id,
      }),
    ).toMatchObject({ kind: 'memory-artifact', target: row.target, artifact: row });
    expect(hash(await readFile(path))).toBe(image.sha256);
    const { id: other } = await reopened.call<CaseRecord>({
      operation: 'cases.create',
      name: '隔离案件',
    });
    await reopened.reject(
      {
        operation: 'investigation.change',
        caseId: other,
        change: { kind: 'add', target: row.target },
      },
      'MEMORY_RUN_NOT_FOUND',
    );
    await writeFile(join(f.workspace, `memory-${f.caseId}-run-${result.run.id}.json`), '{}');
    await reopened.reject(
      { operation: 'memory.page', caseId: f.caseId, runId: result.run.id, page: 0, pageSize: 25 },
      'MEMORY_STORE_CORRUPT',
    );
  });
});

it('does not accept bad UTF-8 or linked workspace files as an empty workspace', async () => {
  const root = await temp();
  const caseId = randomUUID();
  const name = join(root, 'memory-' + caseId + '.json');
  const store = new WorkspaceMemoryStore(root);
  expect((await store.read(caseId)).images).toEqual([]);
  await writeFile(name, Buffer.from([0xff, 0xf0]));
  await expect(store.read(caseId)).rejects.toMatchObject({ code: 'MEMORY_STORE_CORRUPT' });
  if (process.platform !== 'win32') {
    await rm(name);
    const elsewhere = join(root, 'elsewhere.json');
    await writeFile(elsewhere, '{}');
    await symlink(elsewhere, name);
    await expect(store.read(caseId)).rejects.toMatchObject({ code: 'MEMORY_STORE_PATH' });
  }
});

const actualVol = process.env.MAILUO_EX05_REAL_VOL;
it.runIf(Boolean(actualVol))(
  'probes actual Volatility and reports missing symbols of a synthetic dump with class version',
  async () => {
    const f = await ready(actualVol);
    const engines = await f.call<MemoryEngineDescriptor[]>({ operation: 'memory.engines' });
    expect(engines.find((e) => e.id === 'volatility3')).toMatchObject({
      state: 'available',
      symbols: 'image-dependent',
      plugins: expect.arrayContaining(['pslist', 'malfind']),
    });
    const image = await f.register(await f.place('synthetic-only.dmp', crashDump()));
    const { run, items } = await f.wait(await f.start(image.id, { plugin: 'pslist' }));
    expect(run).toMatchObject({
      state: 'failed',
      availability: 'unavailable',
      pluginName: 'windows.pslist.PsList',
      engineVersion: expect.stringMatching(/^2\./),
      pluginVersion: expect.stringMatching(/^\d+\.\d+\.\d+$/),
      error: { code: 'MEMORY_SYMBOLS_UNAVAILABLE' },
    });
    expect(items).toEqual([]);
  },
  20_000,
);

const actualLc = process.env.MAILUO_EX05_REAL_LC;
// A text match must never be promoted to an independently computed file digest.
for (const other of ['wi', 'disk'] as const) {
  it.runIf(other === 'wi' || Boolean(actualLc))(
    'correlates builtin IOC bytes with a saved digest from ' + other + ' without Volatility',
    async () => {
      const f = await ready('unavailable-for-this-test', actualLc);
      const digest = hash('12345');
      const path = await f.place('strings.raw', Buffer.from('192.0.2.10\0' + digest + '\0'));
      const image = await f.register(path, true);
      const scan = await f.wait(
        await f.start(image.id, { plugin: 'ioc-scan', scan: { maxBytes: 1024, terms: [] } }),
      );
      expect(scan.run.state).toBe('succeeded');
      if (other === 'wi') {
        const report = await f.place(
          'capture.json',
          JSON.stringify({
            ...syntheticReport(),
            files: [{ name: 'example', sha256: digest }],
            connections: [{ remote_addr: '192.0.2.10' }],
          }),
        );
        await f.call({ operation: 'acquisition.import', caseId: f.caseId, path: report });
      } else {
        const diskPath = await f.place(
          'synthetic.ntfs',
          await readFile('third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1'),
        );
        const { id: evidenceId } = await f.call<EvidenceRecord>({
          operation: 'evidence.addNative',
          caseId: f.caseId,
          path: diskPath,
        });
        const task = async (request: AppRequest) => {
          const { id } = await f.call<TaskRecord>(request);
          await vi.waitFor(
            async () =>
              expect(
                await f.call<TaskRecord>({ operation: 'tasks.get', taskId: id }),
              ).toMatchObject({ state: 'succeeded' }),
            { timeout: 15000 },
          );
        };
        await task({ operation: 'timeline.build', evidenceId });
        const timeline = await f.call<TimelinePage>({
          operation: 'timeline.page',
          evidenceId,
          filter: {},
          page: 0,
          pageSize: 100,
        });
        const nodeId = timeline.items.find((e) => e.content.endsWith('/file-with-12345'))?.nodeId;
        expect(nodeId).toBeTruthy();
        await f.call({ operation: 'timeline.locate', evidenceId, nodeId: nodeId! });
        await task({ operation: 'files.hash', evidenceId, path: nodeId! });
      }
      const { snapshotId } = await f.call<SynthesisSnapshot>({
        operation: 'synthesis.capture',
        caseId: f.caseId,
      });
      const base = { caseId: f.caseId, snapshotId };
      const { runId } = await f.call<CorrelationRun>({
        ...base,
        operation: 'synthesis.correlate',
        includeNotes: false,
        windowSeconds: 1,
      });
      const matches = await f.call<SynthesisPage<CorrelationResult>>({
        ...base,
        operation: 'synthesis.results',
        runId,
        page: 0,
        pageSize: 100,
      });
      const hit = matches.items.find((m) => m.key === 'text:sha256:' + digest);
      expect(hit).toMatchObject({ dimension: 'hash', confidence: 'weak', ambiguous: true });
      expect(hit!.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            memoryImageId: image.id,
            ref: expect.objectContaining({
              table: 'ioc-scan',
              ranges: [{ offset: '11', length: '64', unit: 'bytes' }],
            }),
          }),
        ]),
      );
      expect(matches.items.find((m) => m.key === 'sha256:' + digest)).toBeUndefined();
      if (other === 'wi') expect(matches.items.map((m) => m.key)).toContain('ip:192.0.2.10');
    },
    30000,
  );
}

it.runIf(Boolean(actualLc))(
  'uses real LC-107 with separate synthetic disk and persists only candidate provenance',
  async () => {
    const { makeRaidCryptoFixtures } = await import('../scripts/lc-raid-crypto-e5-fixtures');
    const fixtures = await makeRaidCryptoFixtures('native');
    roots.push(fixtures.root);
    const f = await ready(undefined, actualLc);
    const memPath = join(fixtures.sources, 'memory.img');
    const diskPath = join(fixtures.sources, 'bitlocker.img');
    const image = await f.register(memPath, true);
    const before = hash(await readFile(diskPath));
    const disk = await f.call<EvidenceRecord>({
      operation: 'evidence.addNative',
      caseId: f.caseId,
      path: diskPath,
    });
    const status = await f.call<BitlockerState>({
      operation: 'bitlocker.status',
      evidenceId: disk.id,
    });
    const partitionId = status.partitions.find((p) => p.encrypted)?.id;
    expect(partitionId).toBeDefined();
    const { run, items } = await f.wait(
      await f.start(image.id, {
        plugin: 'vmk-scan',
        target: { diskEvidenceId: disk.id, partitionId: partitionId! },
      }),
    );
    expect(run).toMatchObject({
      state: 'succeeded',
      pluginName: 'bitlocker vmks scan',
      pluginVersion: 'LC-107',
      count: 1,
    });
    expect(items[0]).toMatchObject({
      fileOffset: '1337',
      fields: { diskEvidenceId: disk.id, partitionId },
    });
    expect(JSON.stringify(items)).not.toMatch(/vmkHex|recoveryKey|47474747/i);
    expect(hash(await readFile(memPath))).toBe(image.sha256);
    expect(hash(await readFile(diskPath))).toBe(before);
  },
  30_000,
);
