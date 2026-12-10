import { SynthesisService } from '@modules/timeline/src/service';
import { ReportOutputAdapter } from '@adapters/report-output';
import { runCorrelation } from '@adapters/correlation-runner';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  AppRequest,
  CaseRecord,
  CorrelationResult,
  InvestigationDocument,
  SynthesisEvent,
  SynthesisLink,
  SynthesisSnapshot,
  SynthesisTimelinePage,
} from '@contracts';
import { createApplication } from '@application';
import { toSynthesisNativePage, toTimelinePage } from '@adapters/native-timeline';
import {
  correlate,
  textIndicators,
  type CorrelationObject,
} from '@modules/investigation/src/correlation';
import {
  compareEvents,
  projectTime,
  selectEvents,
  timelineCsv,
} from '@modules/timeline/src/projection';
import { caseReplies } from '../apps/desktop/src/lib/case-reply';
import { syntheticReport } from './report-fixture';

const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const ref = (owner: string, original: string): SynthesisLink => ({
  evidenceId: owner,
  label: owner,
  original,
  ref: { basis: 'logical-only', evidenceId: owner, limitation: 'synthetic record' },
});
const event = (
  owner: string,
  raw: unknown,
  id: string,
  nativeSeconds?: number,
): SynthesisEvent => ({
  ...ref(owner, id),
  id,
  sourceKey: owner,
  eventType: 'test',
  sourceKind: owner === 'WI' ? 'wi-original' : 'native',
  timeRole: 'source',
  ...projectTime(raw, nativeSeconds),
});
const filter = { sources: ['A', 'B', 'WI'], types: [], keyword: '', group: 'merged' as const };

function deferred() {
  let resolve!: (value: string) => void, reject!: (reason: Error) => void;
  const promise = new Promise<string>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe('unified timeline', () => {
  it('merges two images + WI by exact integer ns, retaining simultaneous and unmerged sources', () => {
    const native = toTimelinePage(
      {
        items: [
          {
            id: '18446744073709551615',
            oid: 'ntfs:part:0:10',
            dataType: 1,
            tlTime: 1,
            fromApp: 'part:0',
            tlFlag: 'file',
            content: '/same',
            deleted: false,
            extra: '{"timestamp":"1970-01-01T00:00:01.000000003Z"}',
          },
        ],
        total: '18446744073709551615',
      },
      'A',
    );
    const plugin = toSynthesisNativePage(
      {
        items: [
          {
            id: '18446744073709551615',
            oid: '42:created',
            dataType: 2,
            tlTime: 1,
            tid: 'run-5',
            fromApp: 'sample-plugin',
            tlFlag: 'Created',
            content: 'Record 42',
            deleted: false,
            extra: '{"recordId":"18446744073709551615","recordType":"row","field":"created"}',
          },
        ],
        total: '1',
      },
      'A',
    ).items[0];
    expect(plugin).toMatchObject({
      kind: 'plugin',
      recordId: '18446744073709551615',
      field: 'created',
      runId: 'run-5',
    });
    expect(projectTime(plugin.originalTime, plugin.epochSeconds).precision).toBe('second');
    expect(native.total).toBe('18446744073709551615');
    expect(native.items[0].id).toBe('18446744073709551615');
    const rows = [
      event('B', '2026-10-28T00:00:00.123456788Z', 'b'),
      event('A', '2026-10-28T00:00:00.123456789Z', 'a'),
      event('WI', '2026-10-28T08:00:00.123456789+08:00', 'wi'),
      event('WI', '2026-10-28T03:00:00.123456789', 'local'),
      event('WI', '2026-10-28T03:00:00-00:00', 'negative-zero'),
      event('B', undefined, 'old', -1),
      event('WI', '18446744073709551615', 'unknown-unit'),
    ].sort(compareEvents);
    expect(selectEvents(rows, { ...filter, start: '2026-10-28', end: '2026-10-28' })).toMatchObject(
      {
        items: [{ id: 'b' }, { id: 'a' }, { id: 'wi' }],
        unmerged: 3,
      },
    );
    expect(rows[2].sortEpochNs).toBe('1793145600123456789');
    expect(rows[2].sortEpochNs).toBe(rows[3].sortEpochNs);
    expect(rows[0].sortEpochNs).toBe('-1000000000');
    expect([...timelineCsv(rows)].join('')).toContain('"-1000000000"');
    const unknown = selectEvents(rows, { ...filter, group: 'unmerged', start: '2090-01-01' }).items;
    expect(unknown.map((x) => [x.id, x.timezoneBasis, x.sortEpochNs])).toEqual([
      ['local', 'unknown-local', null],
      ['negative-zero', 'unknown-local', null],
      ['unknown-unit', 'unconvertible', null],
    ]);
    expect(projectTime('2025-02-29T00:00:00Z').convertible).toBe(false);
    expect(projectTime('1969-12-31T23:59:59.999999999Z').sortEpochNs).toBe('-1');
    expect(projectTime('2025-01-01T00:00:00.0000000001Z').convertible).toBe(false);
    expect([...timelineCsv([event('WI', '=SOURCE', '=CMD')])].join('')).toContain(`"'=CMD"`);
  });
});

describe('EX02', () => {
  it('builds all five dimensions; preserves raw paths and marks same-name different hashes as conflict', () => {
    const shared = sha('same'),
      different = sha('different'),
      md5 = 'a'.repeat(32);
    const rows: CorrelationObject[] = [
      {
        ...ref('A', 'C:\\Users\\ALICE\\Tool.EXE'),
        path: 'C:\\Users\\ALICE\\Tool.EXE',
        hashes: { sha256: shared, md5 },
        accounts: ['LAB\\Alice'],
        sids: ['S-1-5-21-123-456-789-1001'],
        ...{ network: textIndicators('seen 192.0.2.48:443 and https://node.example/').network },
      },
      {
        ...ref('B', '/Users/Alice/Tool.Exe'),
        path: '/Users/Alice/Tool.Exe',
        hashes: { sha256: different, md5 },
        ...textIndicators(
          'account: LAB\\alice S-1-5-21-123-456-789-1002 192.0.2.48:443 domain: NODE.example',
        ),
      },
      {
        ...ref('WI', 'c:/users/alice/tool.exe'),
        path: 'c:/users/alice/tool.exe',
        hashes: { sha256: shared },
        accounts: ['lab\\alice'],
        sids: ['s-1-5-21-123-456-789-1001'],
      },
    ];
    const events = [
      event('A', '2020-01-01T00:00:00.000000001Z', 'a'),
      event('B', '2020-01-01T00:00:01.000000001Z', 'b'),
      event('WI', '2020-01-01T00:00:01.000000002Z', 'later'),
      event('WI', '2020-01-01T00:00:01', 'unknown'),
    ];
    const results = correlate(rows, events, 1);
    expect(results).toEqual(correlate(rows, events, 1));
    const hit = (key: string) => results.find((r) => r.key === key);
    expect(new Set(results.map((x) => x.dimension))).toEqual(
      new Set(['hash', 'path', 'account', 'network', 'time']),
    );
    expect(hit('sha256:' + shared)).toMatchObject({ confidence: 'strong', conflict: false });
    expect(hit('md5:' + md5)).toMatchObject({ confidence: 'weak', conflict: true });
    expect(hit('name:tool.exe')).toMatchObject({
      ambiguous: true,
      conflict: true,
      sources: [
        { original: rows[0].original },
        { original: rows[1].original },
        { original: rows[2].original },
      ],
    });
    expect(hit('path:c:/users/alice/tool.exe')).toMatchObject({ ambiguous: true, conflict: false });
    expect(hit('account:lab\\alice')?.conflict).toBe(true);
    expect(hit('sid:S-1-5-21-123-456-789-1001')?.confidence).toBe('strong');
    expect(hit('ip:192.0.2.48')?.sources).toHaveLength(2);
    expect(hit('domain:node.example')?.sources).toHaveLength(2);
    expect(hit('port:443')?.sources).toHaveLength(2);
    expect(
      results.filter((x) => x.dimension === 'time').map((x) => x.sources.map((s) => s.original)),
    ).toEqual([
      ['a', 'b'],
      ['b', 'later'],
    ]);
    expect(correlate([rows[0], rows[0]], events.slice(0, 1), 3)).toEqual([]);
  });

  it('drops late successes and failures after case changes, request replacement and unmount', async () => {
    let caseId = 'A';
    const gate = caseReplies(() => caseId);
    const successes: string[] = [],
      failures: string[] = [];
    const apply = async (reply: Promise<string>) => {
      const current = gate.begin();
      try {
        const value = await reply;
        if (current()) successes.push(value);
      } catch (e) {
        if (current()) failures.push(String(e));
      }
    };
    const delayed = deferred();
    const first = apply(delayed.promise);
    caseId = 'B';
    await apply(Promise.resolve('B'));
    delayed.resolve('old A');
    await first;
    const replaced = deferred(),
      closing = deferred();
    const second = apply(replaced.promise),
      third = apply(closing.promise);
    replaced.reject(new Error('superseded request'));
    gate.invalidate();
    closing.resolve('closed case');
    await Promise.all([second, third]);
    expect(successes).toEqual(['B']);
    expect(failures).toEqual([]);
  });
});

it('connects persisted WI/W3 and notes to IPC, enforces case ownership and guards export', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-synthesis-test-'));
  const dataRoot = join(root, 'workspace');
  const application = await createApplication({ dataRoot, repoRoot: resolve('.') });
  const call = async <T>(req: AppRequest) => {
    const res = await application.invoke(req);
    if (!res.ok) throw new Error(JSON.stringify(res.error));
    return res.data as T;
  };
  try {
    const { id: caseId } = await call<CaseRecord>({
      operation: 'cases.create',
      name: 'Synthesis target',
    });
    const { id: other } = await call<CaseRecord>({
      operation: 'cases.create',
      name: 'Isolated case',
    });
    const inbox = join(root, 'inbox'),
      destination = join(root, 'out');
    await mkdir(inbox);
    await mkdir(destination);
    const reportFile = join(inbox, 'source.json');
    const raw = JSON.stringify({
      ...syntheticReport(),
      connections: [{ remote_addr: '192.0.2.10', remote_port: 443 }],
      timeline: [
        { time: '2020-01-01T00:00:00.000000001Z', title: 'original' },
        { time: '2020-01-01T00:00:01', title: 'local' },
      ],
    }).replace('"2020-01-01T00:00:01"', '18446744073709551615');
    await writeFile(reportFile, raw);
    const { id: reportId } = await call<{ id: string }>({
      operation: 'acquisition.import',
      caseId,
      path: reportFile,
    });
    await call({
      operation: 'acquisition.marks',
      caseId,
      reportId,
      action: { kind: 'save', section: 'timeline', index: 0, tag: 'Suspicious', note: 'reviewed' },
    });
    const derivedDir = join(dataRoot, 'wi-offline-XY12Z3');
    await mkdir(derivedDir);
    await writeFile(
      join(derivedDir, 'derived-analysis.json'),
      JSON.stringify({
        ruleVersion: '1.0.0',
        referenceTime: '2020-01-01T00:00:00Z',
        sourceReportSha256: sha(raw),
        findings: [],
        timeline: [
          {
            time: '2020-01-01T00:00:00.000000002Z',
            title: 'derived',
            detail: 'saved W3',
            source: 'synthetic',
            severity: 'Low',
            tactic: null,
          },
        ],
        summary: { findings: 0, timeline: 1, highOrCritical: 0, logGaps: [] },
      }),
    );
    await call({
      operation: 'investigation.change',
      caseId,
      change: {
        kind: 'save-note',
        note: {
          title: 'Investigation note',
          markdown: '192.0.2.10:443',
          tagIds: [],
          itemIds: [],
        },
      },
    });
    const s = await call<SynthesisSnapshot>({ operation: 'synthesis.capture', caseId });
    expect(s.sources.map((x) => [x.kind, x.count])).toEqual([
      ['note', 2],
      ['wi-original', 2],
      ['wi-derived', 1],
    ]);
    const request = {
      operation: 'synthesis.timeline',
      caseId,
      snapshotId: s.snapshotId,
      filter: { ...filter, sources: s.sources.map((x) => x.key) },
      page: 0,
      pageSize: 100,
    } as const;
    const page = await call<SynthesisTimelinePage>(request);
    expect(page.items.map((x) => x.sourceKind)).toEqual([
      'wi-original',
      'wi-derived',
      'note',
      'note',
    ]);
    expect(page.unmerged).toBe(1);
    const unmerged = await call<SynthesisTimelinePage>({
      ...request,
      filter: { ...request.filter, group: 'unmerged' },
    });
    expect(unmerged.items[0]).toMatchObject({
      rawTimestamp: '18446744073709551615',
      sortEpochNs: null,
    });
    const base = { caseId, snapshotId: s.snapshotId };
    const wrongCase = await application.invoke({ ...request, caseId: other });
    expect(wrongCase).toMatchObject({ ok: false, error: { code: 'SYNTHESIS_STALE' } });
    const separate = await call<SynthesisSnapshot>({
      operation: 'synthesis.capture',
      caseId: other,
    });
    expect(separate.sources).toHaveLength(1);
    expect(separate.sources[0].count).toBe(0);
    const { runId } = await call<{ runId: string }>({
      ...base,
      operation: 'synthesis.correlate',
      windowSeconds: 10,
      includeNotes: true,
    });
    const hits = await call<{ items: CorrelationResult[] }>({
      ...base,
      operation: 'synthesis.results',
      runId,
      page: 0,
      pageSize: 100,
      dimension: 'network',
    });
    expect(hits.items.map((x) => x.key)).toEqual(['ip:192.0.2.10', 'port:443']);
    const selection = { kind: 'result', itemId: hits.items[0].id, runId } as const;
    await call({ ...base, operation: 'synthesis.add', selection });
    const basket = await call<InvestigationDocument>({ operation: 'investigation.get', caseId });
    const added = basket.items[0];
    expect(added.synthesis?.sources).toHaveLength(2);
    expect(
      await call({ operation: 'synthesis.locateCitation', itemId: added.id, refIndex: 0, caseId }),
    ).toMatchObject({ kind: 'wi-record', reportId, section: 'connections' });
    expect(
      await application.invoke({
        operation: 'synthesis.locateCitation',
        itemId: added.id,
        refIndex: 0,
        caseId: other,
      }),
    ).toMatchObject({ ok: false, error: { code: 'INVESTIGATION_ITEM_NOT_FOUND' } });
    expect(
      await call({
        ...base,
        operation: 'synthesis.locate',
        refIndex: 0,
        selection: { kind: 'event', itemId: page.items[1].id },
      }),
    ).toMatchObject({ kind: 'wi-derived', reportId, event: { title: 'derived' } });
    const exp = {
      ...base,
      operation: 'synthesis.export',
      filter: request.filter,
      format: 'json',
      destination,
    } as const;
    expect(await application.invoke({ ...exp, destination: inbox })).toMatchObject({
      ok: false,
      error: { code: 'EVIDENCE_WRITE' },
    });
    expect(await application.invoke({ ...exp, destination: dataRoot })).toMatchObject({
      ok: false,
      error: { code: 'EVIDENCE_WRITE' },
    });
    const receipt = await call<{ directory: string }>(exp);
    const file = await readFile(join(receipt.directory, 'timeline.json'));
    expect(await readFile(join(receipt.directory, 'manifest_sha256.txt'), 'utf8')).toBe(
      sha(file) + '  timeline.json\n',
    );
    expect(JSON.parse(file.toString()).events.map((x: SynthesisEvent) => x.id)).toEqual(
      page.items.map((x) => x.id),
    );
    expect(await readFile(reportFile, 'utf8')).toBe(raw);
  } finally {
    await application.close();
    await rm(root, { recursive: true, force: true });
  }
});

it('streams multiblock CSV and JSON artifacts with exact byte receipts and manifest lines', async () => {
  const destination = await mkdtemp(join(tmpdir(), 'mailuo-synthesis-bytes-'));
  const output = new ReportOutputAdapter(
    () => [],
    () => [],
  );
  const events = Array.from({ length: 600 }, (_, i) =>
    event(i % 2 ? 'A' : 'B', undefined, '记录,"🙂"' + i, i),
  );
  const objects = events.map((e) => ({ ...e, name: 'same' }));
  const input = { events, objects, sources: [], warnings: [] };
  const service = new SynthesisService({
    read: async () => input,
    write: output.writeSynthesis.bind(output),
    correlate: runCorrelation,
    id: randomUUID,
    now: () => 'now',
  });
  try {
    const snapshot = await service.capture('case');
    const base = { caseId: 'case', snapshotId: snapshot.snapshotId };
    const run = await service.correlate({
      ...base,
      operation: 'synthesis.correlate',
      windowSeconds: 1,
      includeNotes: false,
    });
    const selected = selectEvents(events, filter);
    const cases = [
      [
        await service.export({
          ...base,
          operation: 'synthesis.export',
          destination,
          format: 'csv',
          filter,
        }),
        [...timelineCsv(selected.items)].join(''),
      ],
      [
        await service.export({
          ...base,
          operation: 'synthesis.export',
          destination,
          format: 'json',
          filter,
        }),
        JSON.stringify({
          version: 1,
          snapshot,
          filter,
          unmerged: selected.unmerged,
          events: selected.items,
        }) + '\n',
      ],
      [
        await service.save({ ...base, operation: 'synthesis.save', destination, runId: run.runId }),
        JSON.stringify({
          version: 1,
          engine: 'ex02/1',
          snapshot,
          run,
          includeNotes: false,
          input: { objects, events },
          results: correlate(objects, events, 1),
        }) + '\n',
      ],
    ] as const;
    for (const [receipt, expected] of cases) {
      const { name } = receipt.files[0];
      const bytes = await readFile(join(receipt.directory, name));
      expect(bytes.byteLength).toBeGreaterThan(65536);
      expect(bytes.equals(Buffer.from(expected))).toBe(true);
      const manifest = sha(bytes) + '  ' + name + '\n';
      expect(receipt.files[0]).toMatchObject({ bytes: String(bytes.length), sha256: sha(bytes) });
      expect(await readFile(join(receipt.directory, 'manifest_sha256.txt'), 'utf8')).toBe(manifest);
      expect(receipt.manifest.sha256).toBe(sha(manifest));
    }
    const interrupted = service.correlate({
      ...base,
      operation: 'synthesis.correlate',
      windowSeconds: 1,
      includeNotes: true,
    });
    service.clear('case');
    await expect(interrupted).rejects.toMatchObject({ code: 'TASK_CANCELLED' });
  } finally {
    await rm(destination, { recursive: true, force: true });
  }
});
