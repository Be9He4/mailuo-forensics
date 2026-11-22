import { describe, it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, readdir, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { DeliveryService } from '@modules/delivery/src/service';
import { DeliveryOutputAdapter, deliveryHtml } from '@adapters/delivery-output';
import { TaskService } from '@modules/tasks/src/service';
import { requestSchema, type DeliverySnapshot } from '@contracts';
import { syntheticReport } from './report-fixture';

const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');
const time = '2026-10-28T00:01:02.123456789+08:00';
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-delivery-test-'));
  const repo = new SqliteWorkspaceRepository(join(root, 'workspace'));
  const caseId = randomUUID(),
    other = randomUUID(),
    evidenceId = randomUUID();
  repo.insertCase({ id: caseId, name: '<script>alert("x")</script>&中文', createdAt: time });
  repo.insertCase({ id: other, name: 'OTHER_SECRET', createdAt: time });
  const source = join(root, 'source');
  await mkdir(source);
  repo.insertEvidence({
    id: evidenceId,
    caseId,
    name: '原检材',
    sourcePath: source,
    kind: 'native',
    createdAt: time,
  });
  const tasks = new TaskService(randomUUID, () => time);
  let captured: DeliverySnapshot | undefined;
  const service = new DeliveryService(
    repo,
    {
      async export(s) {
        captured = structuredClone(s);
        return 'ok';
      },
    },
    tasks,
    randomUUID,
    () => time,
    sha,
    { version: '0.9.1' },
  );
  return { root, repo, caseId, other, evidenceId, source, tasks, service, capture: () => captured };
}
describe('immutable case delivery snapshot', () => {
  it('freezes tool limitations separately from recorded case errors, including a zero-error report', async () => {
    const f = await fixture();
    try {
      const report = syntheticReport();
      report.errors = [];
      report.log_gaps = [];
      f.repo.insertAcquisition(
        {
          id: randomUUID(),
          caseId: f.caseId,
          hostname: report.host.hostname,
          tool: report.tool,
          importedAt: time,
          sha256: sha(JSON.stringify(report)),
          sourceName: 'synthetic.json',
          sourcePath: join(f.source, 'synthetic.json'),
          started: report.started,
          finished: report.finished,
          processCount: 0,
          findingCount: 0,
          errorCount: 0,
          logGaps: 0,
        },
        JSON.stringify(report),
      );
      const info = f.service.prepare(f.caseId);
      expect(info.capabilityGaps.some((g) => g.includes('EvtNext'))).toBe(true);
      expect(info.capabilityGaps.some((g) => g.includes('BITS'))).toBe(true);
      expect(info.notes.some((n) => n.includes('不据此新增案件错误'))).toBe(true);
      const gaps = f.service.page(f.caseId, info.snapshotId, 'gaps', 0, 100).items;
      expect(gaps.some((g) => String(g.data.message).includes('EvtNext'))).toBe(false);
      const saved = f.service.page(f.caseId, info.snapshotId, 'reports', 0, 50).items[0];
      expect(saved.data.errors).toEqual([]);
      expect(saved.data.logGapsSummary).toEqual([]);
      info.capabilityGaps.length = 0;
      info.notes.push('MUTATED_PREVIEW_METADATA');
      f.service.export(f.caseId, info.snapshotId, f.root);
      await f.tasks.close();
      expect(f.capture()!.capabilityGaps.some((g) => g.includes('EvtNext'))).toBe(true);
      expect(f.capture()!.notes).not.toContain('MUTATED_PREVIEW_METADATA');
    } finally {
      f.repo.close();
    }
  });
  it('preserves exact index statistics without embedding unknown index payloads', async () => {
    const f = await fixture();
    try {
      f.repo.saveSearch({
        id: randomUUID(),
        caseId: f.caseId,
        evidenceId: f.evidenceId,
        mode: 'name',
        query: 'synthetic',
        encoding: 'UTF-8',
        state: 'succeeded',
        startedAt: time,
        baseline: {},
        summary: {
          queryOnly: true,
          indexes: [
            {
              imageId: 'synthetic',
              volumeKey: 'root',
              indexed: true,
              entryCount: '18446744073709551615',
              sourceVolumeSize: '18446744073709551614',
              futurePayload: 'DO_NOT_EMBED_UNKNOWN',
            },
          ],
        },
      });
      const info = f.service.prepare(f.caseId),
        entry = f.service.page(f.caseId, info.snapshotId, 'searches', 0, 50).items[0];
      expect((entry.data.summary as any).indexes[0]).toMatchObject({
        entryCount: '18446744073709551615',
        sourceVolumeSize: '18446744073709551614',
      });
      expect(JSON.stringify(entry)).not.toContain('DO_NOT_EMBED_UNKNOWN');
    } finally {
      f.repo.close();
    }
  });
  it('never labels future or unknown operation ranges as logical-disk hashes', async () => {
    const f = await fixture();
    try {
      for (const [mode, scope] of [
        ['evidence-hash', 'future-range'],
        ['future-operation', 'source-file'],
      ])
        f.repo.insertEvidenceOperation({
          id: randomUUID(),
          caseId: f.caseId,
          evidenceId: f.evidenceId,
          mode,
          scope,
          startedAt: time,
          finishedAt: time,
          sourcePath: f.source,
          baseline: {},
          result: { state: 'failed', bytes: '0', algorithm: 'SHA-256' },
        } as any);
      const info = f.service.prepare(f.caseId);
      expect(info.counts.physicalHashes).toBe(0);
      expect(info.counts.logicalHashes).toBe(0);
      const entries = f.service.page(f.caseId, info.snapshotId, 'gaps', 0, 100).items;
      const unknown = entries.find((e) => e.data.mode === 'evidence-hash')!;
      expect(unknown.data.hashScope).toBe('未知范围；未认定为任一整检材哈希');
      expect(entries.some((e) => e.data.mode === 'future-operation')).toBe(true);
    } finally {
      f.repo.close();
    }
  });
  it('retains mixed EVTX verified/missing/failed items and partial bundle warnings in summary', async () => {
    const f = await fixture();
    try {
      const bundleId = randomUUID();
      f.repo.saveBundle({
        id: bundleId,
        caseId: f.caseId,
        sourcePath: f.source,
        state: 'partial',
        manifestState: 'verified',
        exportWarnings: ['Security: access denied', 'Operational: channel missing'],
        issues: [],
        startedAt: time,
        total: 3,
        completed: 3,
      });
      for (const [index, status] of ['verified', 'missing', 'failed'].entries())
        f.repo.saveAttachment({
          bundleId,
          index,
          relativePath: `evtx/${index}.evtx`,
          status: status as 'verified' | 'missing' | 'failed',
          expectedSize: '16',
          expectedSha256: 'a'.repeat(64),
          error: status === 'verified' ? undefined : 'SYNTHETIC EVTX GAP',
        });
      const info = f.service.prepare(f.caseId);
      f.service.export(f.caseId, info.snapshotId, f.root);
      await f.tasks.close();
      const snapshot = f.capture()!;
      expect(snapshot.sections.bundles[0].state).toBe('partial');
      expect(snapshot.sections.attachments.map((x) => x.state)).toEqual([
        'verified',
        'missing',
        'failed',
      ]);
      expect(snapshot.sections.bundles[0].data.exportWarnings).toHaveLength(2);
      expect(JSON.stringify(snapshot.sections.gaps)).toContain('Security: access denied');
      expect(JSON.stringify(snapshot.sections.gaps)).toContain('SYNTHETIC EVTX GAP');
    } finally {
      f.repo.close();
    }
  });
  it('tasks.cancel cancels the captured delivery with case identity and no success result', async () => {
    const f = await fixture();
    try {
      const service = new DeliveryService(
        f.repo,
        {
          async export(_s, _d, signal) {
            await new Promise<void>((_resolve, reject) =>
              signal.addEventListener('abort', () => reject(new Error('cancelled')), {
                once: true,
              }),
            );
            return 'unreachable';
          },
        },
        f.tasks,
        randomUUID,
        () => time,
        sha,
        {},
      );
      const info = service.prepare(f.caseId),
        task = service.export(f.caseId, info.snapshotId, f.root);
      expect(task.caseId).toBe(f.caseId);
      f.tasks.cancel(task.id);
      await f.tasks.close();
      expect(f.tasks.list().find((t) => t.id === task.id)).toMatchObject({
        state: 'cancelled',
        caseId: f.caseId,
      });
      expect(f.tasks.list().find((t) => t.id === task.id)?.result).toBeUndefined();
    } finally {
      f.repo.close();
    }
  });
  it('empty case, bounded contract and explicit expired IDs', async () => {
    const f = await fixture();
    try {
      const info = f.service.prepare(f.other);
      expect(info.counts.case).toBe(1);
      expect(info.counts.evidence).toBe(0);
      expect(
        requestSchema.parse({
          operation: 'delivery.page',
          caseId: f.other,
          snapshotId: info.snapshotId,
          section: 'case',
        }),
      ).toMatchObject({ pageSize: 50, page: 0 });
      expect(
        requestSchema.safeParse({
          operation: 'delivery.page',
          caseId: f.other,
          snapshotId: info.snapshotId,
          section: 'case',
          pageSize: 101,
        }).success,
      ).toBe(false);
      f.service.prepare(f.caseId);
      expect(() => f.service.page(f.other, info.snapshotId, 'case', 0, 50)).toThrow(/失效/);
      expect(() => f.service.prepare(randomUUID())).toThrow(/不存在/);
    } finally {
      f.repo.close();
    }
  });
  it('all tables, raw record hashes, scope separation, exact numbers, source times, report errors and case isolation', async () => {
    const f = await fixture();
    try {
      const base: any = {
        caseId: f.caseId,
        evidenceId: f.evidenceId,
        startedAt: time,
        finishedAt: time,
        sourcePath: f.source,
        baseline: {},
        mode: 'evidence-hash',
      };
      for (const scope of ['source-file', 'logical-disk'])
        f.repo.insertEvidenceOperation({
          ...base,
          id: randomUUID(),
          scope,
          result: {
            state: 'succeeded',
            algorithm: 'SHA-256',
            bytes: '18446744073709551615',
            sha256: 'a'.repeat(64),
          },
        });
      for (const state of ['failed', 'cancelled', 'future-state'])
        f.repo.insertFileOperation({
          ...base,
          id: randomUUID(),
          mode: 'hash',
          state,
          nodeId: 'n',
          displayPath: '路径',
          error: 'synthetic error',
        });
      f.repo.insertEvidenceOperation({
        ...base,
        id: randomUUID(),
        mode: 'directory-export',
        result: {
          state: 'failed',
          enumerationComplete: false,
          items: [{ state: 'not-started' }],
          issues: [{ error: 'enumeration gap' }],
        },
      });
      f.repo.saveSearch({
        ...base,
        id: randomUUID(),
        mode: 'content',
        state: 'running',
        summary: { count: '18446744073709551615', hits: [{ content: 'HIT_BODY_SECRET' }] },
      });
      const report = syntheticReport();
      report.errors = Array.from({ length: 5 }, (_, i) => `error-${i}`);
      report.log_gaps = ['gap-0', 'gap-1'];
      const raw = JSON.stringify(report),
        reportId = randomUUID();
      f.repo.insertAcquisition(
        {
          id: reportId,
          caseId: f.caseId,
          hostname: report.host.hostname,
          tool: report.tool,
          sha256: sha(raw),
          sourceName: 'report.json',
          importedAt: time,
          started: time,
          finished: time,
          processCount: 130,
          findingCount: 0,
          errorCount: 5,
          logGaps: 2,
        },
        raw,
      );
      const bundleId = randomUUID();
      f.repo.saveBundle({
        id: bundleId,
        caseId: f.caseId,
        reportId,
        sourcePath: f.source,
        state: 'partial',
        manifestState: 'verified',
        exportWarnings: null,
        issues: ['bundle issue'],
        startedAt: time,
        total: 1,
        completed: 1,
      });
      f.repo.saveAttachment({
        bundleId,
        index: 0,
        relativePath: 'evidence/file.bin',
        expectedSize: '18446744073709551615',
        expectedSha256: null,
        status: 'missing',
      });
      f.repo.saveCollectionRun({
        id: bundleId,
        caseId: f.caseId,
        origin: 'external',
        stdoutPath: 'C:\\logs\\stdout.log',
      });
      f.repo.saveCollectionJob({
        id: randomUUID(),
        caseId: f.caseId,
        days: 1,
        attachments: true,
        evtx: false,
        state: 'interrupted',
        startedAt: time,
        issues: [],
        completedStages: [],
        bundleId,
        reportId,
      });
      const snap = f.service.prepare(f.caseId);
      f.service.export(f.caseId, snap.snapshotId, f.root);
      await f.tasks.close();
      const s = f.capture()!;
      expect(s.tool.databaseVersion).toBe(10);
      for (const section of [
        'physicalHashes',
        'logicalHashes',
        'directoryExports',
        'searches',
        'reports',
        'bundles',
        'attachments',
      ] as const)
        expect(s.counts[section]).toBe(1);
      expect(s.counts.collections).toBe(2);
      expect(s.states.unknown).toBeGreaterThan(0);
      expect(s.sections.reports[0].data.errors).toHaveLength(5);
      expect(s.sections.reports[0].data.logGapsSummary).toHaveLength(2);
      expect(s.sections.physicalHashes[0].data.result).toMatchObject({
        bytes: '18446744073709551615',
      });
      expect(s.sections.physicalHashes[0].data.startedAt).toBe(time);
      const rows = f.repo.deliveryRows(f.caseId);
      for (const section of Object.values(s.sections))
        for (const entry of section) {
          const row = rows.records.find(
            (r) => r.table === entry.reference.table && r.id === entry.reference.id,
          )!;
          expect(entry.reference.recordSha256).toBe(sha(row.text));
        }
      expect(s.sections.reports[0].reference.rawSha256).toBe(sha(raw));
      const text = JSON.stringify(s);
      expect(text).not.toContain('OTHER_SECRET');
      expect(text).not.toContain('HIT_BODY_SECRET');
      expect(text).not.toContain('合成进程-');
      expect(text).toContain('缺少警告信息');
      expect(text).toContain('仅元数据身份');
      expect(text).toContain('旧报告未保存完整来源路径');
      const html = deliveryHtml(s);
      expect(html).not.toContain('<script>');
      expect(html).toContain('&lt;script&gt;');
      expect(html).not.toContain('<a ');
      expect(html).not.toContain('src=');
    } finally {
      f.repo.close();
    }
  });
  it('later writes and new prepare do not change captured export, transaction released; returned page cannot mutate snapshot', async () => {
    const f = await fixture();
    try {
      const old = f.service.prepare(f.caseId);
      const page = f.service.page(f.caseId, old.snapshotId, 'case', 0, 50);
      page.items[0].data.name = 'mutation';
      expect(f.service.page(f.caseId, old.snapshotId, 'case', 0, 50).items[0].data.name).not.toBe(
        'mutation',
      );
      const external = new DatabaseSync(join(f.root, 'workspace', 'workspace.sqlite'));
      external.exec('BEGIN IMMEDIATE');
      external
        .prepare('INSERT INTO collection_jobs VALUES(?,?,?,?)')
        .run(randomUUID(), f.caseId, null, JSON.stringify({ caseId: f.caseId, state: 'failed' }));
      external.exec('COMMIT');
      external.close();
      f.service.export(f.caseId, old.snapshotId, f.root);
      const fresh = f.service.prepare(f.caseId);
      await f.tasks.close();
      expect(f.capture()!.counts.collections).toBe(0);
      expect(fresh.counts.collections).toBe(1);
      expect(() => f.service.export(f.caseId, old.snapshotId, f.root)).toThrow(/失效/);
      expect(() => f.service.page(f.other, fresh.snapshotId, 'case', 0, 50)).toThrow(/不属于/);
    } finally {
      f.repo.close();
    }
  });
});
describe('verified delivery output', () => {
  async function setup() {
    const f = await fixture();
    const info = f.service.prepare(f.caseId);
    f.service.export(f.caseId, info.snapshotId, f.root);
    await f.tasks.close();
    return {
      ...f,
      snapshot: f.capture()!,
      output: new DeliveryOutputAdapter(() => f.repo.listEvidence()),
    };
  }
  it('three files only, same snapshot and read-back sizes/hashes; conflict never overwrites', async () => {
    const f = await setup();
    try {
      const result = JSON.parse(
        await f.output.export(f.snapshot, f.root, new AbortController().signal, () => {}),
      );
      expect((await readdir(result.directory)).sort()).toEqual([
        'manifest.json',
        'summary.html',
        'summary.json',
      ]);
      const manifest = JSON.parse(await readFile(join(result.directory, 'manifest.json'), 'utf8'));
      expect(manifest.snapshotId).toBe(f.snapshot.snapshotId);
      for (const file of [...manifest.files, { name: 'manifest.json', ...result.manifest }]) {
        const b = await readFile(join(result.directory, file.name));
        expect(file.sha256).toBe(sha(b));
        expect(file.bytes).toBe(String(b.length));
      }
      await expect(
        f.output.export(f.snapshot, f.root, new AbortController().signal, () => {}),
      ).rejects.toThrow();
    } finally {
      f.repo.close();
    }
  });
  it.each(['1', '2', '3'])(
    'cancel at progress %s leaves explicit incomplete result and no final manifest',
    async (cancelAt) => {
      const f = await setup();
      const abort = new AbortController();
      try {
        await expect(
          f.output.export(f.snapshot, f.root, abort.signal, (done) => {
            if (done === cancelAt) abort.abort();
          }),
        ).rejects.toThrow();
        const root = join(f.root, `mailuo-delivery-${f.snapshot.snapshotId}`);
        await expect(access(join(root, 'manifest.json'))).rejects.toThrow();
        expect(JSON.parse(await readFile(join(root, 'incomplete.json'), 'utf8')).state).toBe(
          'cancelled',
        );
      } finally {
        f.repo.close();
      }
    },
  );
  it('write failure or changed output cannot produce a successful manifest', async () => {
    for (const mode of ['write', 'change']) {
      const f = await setup();
      try {
        const root = join(f.root, `mailuo-delivery-${f.snapshot.snapshotId}`);
        // progress runs between awaited writes; block the next write or alter already verified bytes.
        const { mkdirSync, writeFileSync } = await import('node:fs');
        await expect(
          f.output.export(f.snapshot, f.root, new AbortController().signal, (done) => {
            if (done === '1') {
              if (mode === 'write') mkdirSync(join(root, 'summary.html'));
              else writeFileSync(join(root, 'summary.json'), 'changed');
            }
          }),
        ).rejects.toThrow();
        await expect(access(join(root, 'manifest.json'))).rejects.toThrow();
        expect(JSON.parse(await readFile(join(root, 'incomplete.json'), 'utf8')).state).toBe(
          'failed',
        );
      } finally {
        f.repo.close();
      }
    }
  });
  it('rejects registered evidence, report and bundle source directories', async () => {
    const f = await setup();
    try {
      await expect(
        f.output.export(f.snapshot, f.source, new AbortController().signal, () => {}),
      ).rejects.toThrow(/证据源/);
      const reportRoot = join(f.root, 'reports');
      await mkdir(reportRoot);
      f.snapshot.sections.reports.push({
        reference: {
          table: 'acquisitions',
          id: randomUUID(),
          recordSha256: '',
          encoding: 'stored-utf8',
        },
        state: 'recorded',
        data: { sourcePath: join(reportRoot, 'report.json') },
      });
      await expect(
        f.output.export(f.snapshot, reportRoot, new AbortController().signal, () => {}),
      ).rejects.toThrow(/证据源/);
    } finally {
      f.repo.close();
    }
  });
});
