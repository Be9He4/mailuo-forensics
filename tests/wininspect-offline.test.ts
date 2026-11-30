import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
  unlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  requestSchema,
  wiWorkerDescriptorSchema,
  wiWorkerStageLabels,
  wiDerivedAnalysis,
  wiOfflineExportNames,
  type WiOfflineAction,
} from '@contracts';
import { WinInspectOfflineAdapter, checkedSnapshotDestination } from '@adapters/wininspect-offline';
import { createApplication } from '@application';
import { AppError } from '@domain/errors';
import { wiW3Fixture } from './wi-w3-fixture';

const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const referenceTime = '2024-02-03T00:00:00Z';
const raw = '\uFEFF' + JSON.stringify(wiW3Fixture());
const rawHash = digest(raw);
const derived = {
  ruleVersion: '1.0.0',
  referenceTime,
  sourceReportSha256: rawHash,
  findings: [],
  timeline: [],
  summary: { findings: 0, timeline: 0, highOrCritical: 0, logGaps: [] },
};
const temp: string[] = [];
async function root() {
  const folder = await mkdtemp(join(tmpdir(), 'wi-w3-vitest-'));
  temp.push(folder);
  return folder;
}
afterEach(async () => {
  for (const folder of temp.splice(0)) await rm(folder, { recursive: true, force: true });
});

describe('WI W3 contracts', () => {
  const capabilities = {
    collect: true,
    attachments: true,
    evtx: true,
    structuredProgress: true,
    diagnosticsSidecar: true,
    responseActions: false,
  };
  const desc = {
    protocol: 'wininspect-worker-jsonl',
    protocolVersion: '1.0.0',
    platform: 'win32',
    worker: {
      name: 'LovelyWinInspect',
      version: '0.1.1',
      upstreamCommit: 'a'.repeat(40),
      subsystem: 'console',
    },
    stages: Object.entries(wiWorkerStageLabels).map(([key, label]) => ({ key, label })),
  };
  it('keeps W1/W2 describes readable and rejects unknown capabilities or versions', () => {
    const offlineSnapshot = { version: '1.0.0', analyze: true, export: true };
    for (const value of [capabilities, { ...capabilities, offlineSnapshot }])
      expect(wiWorkerDescriptorSchema.safeParse({ ...desc, capabilities: value }).success).toBe(
        true,
      );
    for (const value of [
      { ...capabilities, debug: true },
      { ...capabilities, responseActions: true },
      { ...capabilities, offlineSnapshot: { ...offlineSnapshot, version: '2.0.0' } },
      { ...capabilities, offlineSnapshot: { ...offlineSnapshot, debug: true } },
    ])
      expect(wiWorkerDescriptorSchema.safeParse({ ...desc, capabilities: value }).success).toBe(
        false,
      );
  });
  it('uses strict per-action IPC and validates the derived summary', () => {
    const ids = { caseId: randomUUID(), reportId: randomUUID() };
    const analyze = { operation: 'acquisition.analyzeOffline', ...ids };
    const exp = {
      operation: 'acquisition.exportSnapshot',
      ...ids,
      destination: resolve('not-used'),
      format: 'all',
    };
    for (const value of [analyze, { ...analyze, referenceTime }, exp])
      expect(requestSchema.safeParse(value).success).toBe(true);
    for (const value of [
      { ...analyze, path: 'arbitrary' },
      { ...analyze, referenceTime: 'today' },
      { ...exp, format: 'evtx' },
      { ...exp, referenceTime },
      { ...exp, attachments: true },
    ])
      expect(requestSchema.safeParse(value).success).toBe(false);
    expect(wiDerivedAnalysis.safeParse(derived).success).toBe(true);
    expect(
      wiDerivedAnalysis.safeParse({ ...derived, summary: { ...derived.summary, findings: 1 } })
        .success,
    ).toBe(false);
  });
});

async function adapter() {
  const parent = await root();
  const [workspace, profile, evidence, destination] = [
    'workspace',
    'profile',
    'source',
    'outside',
  ].map((name) => join(parent, name));
  await Promise.all([workspace, profile, evidence, destination].map((name) => mkdir(name)));
  const peer = vi.fn<(args: string[]) => Promise<string>>();
  const offline = new WinInspectOfflineAdapter(
    resolve('.'),
    workspace,
    () => [evidence],
    profile,
    peer,
  );
  return { parent, workspace, profile, evidence, destination, peer, offline };
}
const meta = (relativePath: string, text: string) => ({
  relativePath,
  sizeBytes: Buffer.byteLength(text).toString(),
  sha256: digest(text),
});
const reply = (kind: 'analyze' | 'export', artifacts: ReturnType<typeof meta>[], hash = rawHash) =>
  JSON.stringify({
    version: '1.0.0',
    kind,
    directory: kind === 'analyze' ? '.' : 'snapshot-export',
    sourceReportSha256: hash,
    artifacts,
  }) + '\n';

describe('WI W3 offline adapter', () => {
  it('binds a verified W3 artifact to its exact case and report registration', async () => {
    const { offline, peer, workspace } = await adapter();
    peer.mockImplementation(async (args) => {
      const text = JSON.stringify(derived);
      await writeFile(join(args[4], 'derived-analysis.json'), text);
      return reply('analyze', [meta('derived-analysis.json', text)]);
    });
    const { savedWiTimelines } = await import('@adapters/saved-wi-timeline');
    const first = { caseId: randomUUID(), reportId: randomUUID() };
    const second = { caseId: randomUUID(), reportId: randomUUID() };
    const records = [first, second].map(
      ({ caseId, reportId }): import('@contracts').AcquisitionRecord => ({
        caseId,
        id: reportId,
        hostname: 'synthetic',
        tool: 'synthetic',
        importedAt: referenceTime,
        sourceName: 'fixture.json',
        sha256: rawHash,
        started: null,
        finished: null,
        processCount: 0,
        findingCount: 0,
        errorCount: 0,
        logGaps: 0,
      }),
    );
    const result = await offline.run(raw, rawHash, { kind: 'analyze' }, first);
    if (result.kind !== 'analyze') throw new Error('expected analysis');
    expect((await savedWiTimelines(workspace, first.caseId, records)).runs).toMatchObject([
      { reportId: first.reportId },
    ]);
    expect((await savedWiTimelines(workspace, second.caseId, records)).runs).toEqual([]);
    await offline.run(raw, rawHash, { kind: 'analyze' }); // Legacy, unbound artifact.
    expect(await savedWiTimelines(workspace, second.caseId, records)).toMatchObject({
      runs: [],
      ambiguous: 1,
    });
    // Keep the W3 schema valid while altering bytes; the binding must still reject it.
    await writeFile(result.artifactPath, JSON.stringify(derived) + '\n');
    expect(await savedWiTimelines(workspace, first.caseId, records)).toMatchObject({
      runs: [],
      ambiguous: 1,
      unreadable: 1,
    });
  });

  it('copies the saved bytes into a private run, verifies and retains only derived JSON', async () => {
    const { offline, peer, workspace } = await adapter();
    peer.mockImplementation(async (args) => {
      const [action, inputFlag, input, outputFlag, out, timeFlag, time] = args;
      expect([action, inputFlag, outputFlag, timeFlag, time]).toEqual([
        'analyze',
        '--input',
        '--out-dir',
        '--reference-time',
        referenceTime,
      ]);
      expect(await readFile(input, 'utf8')).toBe(raw);
      const text = JSON.stringify(derived);
      await writeFile(join(out, 'derived-analysis.json'), text);
      return reply('analyze', [meta('derived-analysis.json', text)]);
    });
    const result = await offline.run(raw, rawHash, { kind: 'analyze', referenceTime });
    expect(result.kind).toBe('analyze');
    if (result.kind !== 'analyze') throw new Error('expected analysis');
    expect(result.analysis).toEqual(derived);
    expect(await readFile(result.artifactPath, 'utf8')).toBe(JSON.stringify(derived));
    const [subdir] = await readdir(workspace);
    expect(await readdir(join(workspace, subdir))).toEqual(['derived-analysis.json']);
  });

  it('rejects protected roots, junctions, invalid input digest/size, and unsafe receipts before reading their paths', async () => {
    const { offline, peer, workspace, profile, evidence, destination, parent } = await adapter();
    const alias = join(parent, 'alias');
    await symlink(destination, alias, process.platform === 'win32' ? 'junction' : 'dir');
    for (const folder of [workspace, profile, evidence, alias, 'relative']) {
      await expect(
        offline.run(raw, rawHash, { kind: 'export', destination: folder, format: 'all' }),
      ).rejects.toBeInstanceOf(AppError);
    }
    const childRoot = join(destination, 'snapshot-export');
    await expect(checkedSnapshotDestination(destination, [childRoot])).rejects.toMatchObject({
      code: 'EVIDENCE_WRITE',
    });
    await expect(offline.run(raw, '0'.repeat(64), { kind: 'analyze' })).rejects.toMatchObject({
      code: 'SOURCE_CHANGED',
    });
    await expect(
      offline.run('x'.repeat(32 * 1024 * 1024 + 1), rawHash, { kind: 'analyze' }),
    ).rejects.toMatchObject({ code: 'REPORT_SIZE' });
    expect(peer).not.toHaveBeenCalled();
    peer.mockResolvedValueOnce(reply('analyze', [meta('another.json', '')]));
    await expect(offline.run(raw, rawHash, { kind: 'analyze' })).rejects.toMatchObject({
      code: 'WI_OFFLINE_PROTOCOL',
    });
    peer.mockResolvedValueOnce(
      reply('analyze', [meta('derived-analysis.json', '')], 'f'.repeat(64)),
    );
    await expect(offline.run(raw, rawHash, { kind: 'analyze' })).rejects.toMatchObject({
      code: 'WI_OFFLINE_PROTOCOL',
    });
    peer.mockRejectedValueOnce(new AppError('WI_OFFLINE_WORKER', 'malformed JSON'));
    await expect(offline.run(raw, rawHash, { kind: 'analyze' })).rejects.toMatchObject({
      code: 'WI_OFFLINE_WORKER',
      message: 'malformed JSON',
    });
    expect(await readdir(workspace)).toEqual([]);
  });

  it('checks exact export files, their actual digests, and manifest contents', async () => {
    const { offline, peer, destination } = await adapter();
    const out = join(destination, 'snapshot-export');
    await mkdir(out);
    const action: WiOfflineAction = { kind: 'export', destination, format: 'html' };
    const html = '<!doctype html><title>synthetic</title>';
    const row = meta('report.html', html);
    const manifest =
      '\uFEFFLovelyWinInspect 只读快照重导出\n源报告 SHA-256: ' +
      rawHash +
      '\n\n文件\t大小\tSHA256\nreport.html\t' +
      row.sizeBytes +
      '\t' +
      row.sha256 +
      '\n';
    const manifestPath = join(out, 'manifest_sha256.txt');
    const htmlPath = join(out, 'report.html');
    await writeFile(htmlPath, html);
    await writeFile(manifestPath, manifest);
    const receipt = reply('export', [row, meta('manifest_sha256.txt', manifest)]);
    peer.mockResolvedValue(receipt);
    const result = await offline.run(raw, rawHash, action);
    expect(result).toMatchObject({ kind: 'export', outputDirectory: out });
    expect(result.artifacts.map((f) => f.relativePath)).toEqual(wiOfflineExportNames('html'));
    await writeFile(htmlPath, html.replace('synthetic', 'modified!'));
    await expect(offline.run(raw, rawHash, action)).rejects.toMatchObject({
      code: 'WI_WORKER_SHA256',
    });
    await writeFile(htmlPath, html);
    const fake = manifest.replace(rawHash, 'f'.repeat(64));
    await writeFile(manifestPath, fake);
    peer.mockResolvedValue(reply('export', [row, meta('manifest_sha256.txt', fake)]));
    await expect(offline.run(raw, rawHash, action)).rejects.toMatchObject({
      code: 'WI_OFFLINE_PROTOCOL',
    });
  });
});

it('routes case-scoped application requests to the immutable saved snapshot even after source removal', async () => {
  const folder = await root();
  const original = join(folder, 'original.json');
  await writeFile(original, raw);
  const invokePort = vi.fn().mockResolvedValue({
    kind: 'analyze',
    version: '1.0.0',
    directory: '.',
    sourceReportSha256: rawHash,
    analysis: derived,
  });
  const app = await createApplication({
    dataRoot: join(folder, 'data'),
    repoRoot: resolve('.'),
    reportOfflinePort: { run: invokePort },
  });
  try {
    const call = async (value: unknown) => {
      const response = await app.invoke(value);
      expect(response.ok, JSON.stringify(response)).toBe(true);
      if (!response.ok) throw new Error(response.error.message);
      return response.data as any;
    };
    const a = await call({ operation: 'cases.create', name: 'W3 test' });
    const b = await call({ operation: 'cases.create', name: 'Different case' });
    const record = await call({ operation: 'acquisition.import', caseId: a.id, path: original });
    const caseId = a.id,
      reportId = record.id;
    await unlink(original);
    const params = { operation: 'acquisition.analyzeOffline', caseId, reportId };
    expect(await app.invoke({ ...params, caseId: b.id })).toMatchObject({
      ok: false,
      error: { code: 'REPORT_NOT_FOUND' },
    });
    expect(invokePort).not.toHaveBeenCalled();
    const before = await call({ operation: 'acquisition.get', caseId, reportId });
    await call(params);
    expect(invokePort).toHaveBeenCalledWith(
      raw,
      rawHash,
      {
        kind: 'analyze',
        referenceTime: undefined,
      },
      { caseId, reportId },
    );
    invokePort.mockRejectedValueOnce(new AppError('EVIDENCE_WRITE', 'protected directory'));
    expect(
      await app.invoke({
        operation: 'acquisition.exportSnapshot',
        caseId,
        reportId,
        format: 'all',
        destination: folder,
      }),
    ).toMatchObject({ ok: false, error: { code: 'EVIDENCE_WRITE' } });
    expect(await call({ operation: 'acquisition.get', caseId, reportId })).toEqual(before);
  } finally {
    await app.close();
  }
});
