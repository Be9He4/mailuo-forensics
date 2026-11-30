import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  wiWorkerCollectArgs,
  wiWorkerDiagnosticsSchema,
  wiWorkerEventSchema,
  wiWorkerRelativePathSchema,
  wiWorkerStageLabels,
  wiWorkerSourceHasIssue,
} from '@contracts';
import { batch2Sources } from './fixtures/wininspect-batch2-sources';
import { WinInspectWorkerStream } from '@adapters/wininspect-worker-stream';
const id = randomUUID();
const timestamp = '2026-11-26T01:02:03.123456789+08:00';
const base = {
  protocolVersion: '1.0.0',
  runId: id,
  timestamp,
  seq: 2,
  elapsedMs: '18446744073709551615',
};
const options = { days: 1, attachments: false, evtx: false };
const stage = {
  ...base,
  kind: 'stage',
  stage: 'host',
  status: 'done',
  summary: '中文\ufffd',
  counts: { n: 5 },
};
const source = { stage: 'event_log', sourceId: 's', label: 'source', status: 'empty' };
const diagnostics = {
  protocolVersion: '1.0.0',
  runId: id,
  generatedAt: timestamp,
  sources: [source],
};

it('normalizes wire u64 without losing digits or coercing sequence', () => {
  expect(wiWorkerEventSchema.parse(stage)).toMatchObject({
    elapsedMs: base.elapsedMs,
    counts: { n: '5' },
  });
  expect(
    wiWorkerDiagnosticsSchema.parse({
      ...diagnostics,
      sources: [{ ...source, recordCount: base.elapsedMs }],
    }).sources[0].recordCount,
  ).toBe(base.elapsedMs);
  expect(wiWorkerEventSchema.safeParse({ ...stage, seq: '2' }).success).toBe(false);
});
it.each([-1, 1.33, Number.MAX_SAFE_INTEGER + 1, '1e2', '18446744073709551616', '5\n'])(
  'rejects invalid elapsedMs and recordCount %s',
  (value) => {
    expect(wiWorkerEventSchema.safeParse({ ...stage, elapsedMs: value }).success).toBe(false);
    expect(
      wiWorkerDiagnosticsSchema.safeParse({
        ...diagnostics,
        sources: [{ ...source, recordCount: value }],
      }).success,
    ).toBe(false);
  },
);
it('rejects unregistered events, stages, statuses and malformed digests', () => {
  for (const override of [{ kind: 'done' }, { stage: 'unregistered' }, { status: 'empty' }])
    expect(wiWorkerEventSchema.safeParse({ ...stage, ...override }).success).toBe(false);
  expect(
    wiWorkerDiagnosticsSchema.safeParse({
      ...diagnostics,
      sources: [{ ...source, stage: 'unregistered' }],
    }).success,
  ).toBe(false);
  const terminal = { ...base, kind: 'terminal', outcome: 'partial' };
  for (const sha256 of ['a'.repeat(63), 'A'.repeat(64), 'z'.repeat(64), 'a'.repeat(64) + '\n'])
    expect(
      wiWorkerEventSchema.safeParse({
        ...terminal,
        report: { relativePath: 'r.json', sha256, sizeBytes: '1' },
      }).success,
    ).toBe(false);
  expect(wiWorkerEventSchema.safeParse(terminal).success).toBe(false);
});
it.each([
  '',
  '/abs',
  'C:/abs',
  'C:drive',
  '\\server\\a',
  '../escape',
  'a/../b',
  'a/./b',
  'a//b',
  'a/.. /b',
  'a:ads',
  'NUL.json',
  'a/COM¹.txt',
  'a/b.',
])('rejects unsafe portable path %s', (value) =>
  expect(wiWorkerRelativePathSchema.safeParse(value).success).toBe(false),
);
it('uses exact upstream labels and emits an argv array preserving spaces and EVTX dependency', () => {
  expect(Object.keys(wiWorkerStageLabels)).toEqual([
    'host',
    'registry',
    'process',
    'network',
    'persistence',
    'account',
    'event_log',
    'file',
    'baseline',
    'analysis',
  ]);
  expect(wiWorkerRelativePathSchema.parse('数据 output/report.json')).toBe(
    '数据 output/report.json',
  );
  expect(
    wiWorkerCollectArgs(id, 'C:\\有 空格', { days: 4294967295, attachments: true, evtx: true }),
  ).toEqual([
    'collect',
    '--run-id',
    id,
    '--run-dir',
    'C:\\有 空格',
    '--days',
    '4294967295',
    '--attachments',
    '--evtx',
  ]);
  expect(() => wiWorkerCollectArgs(id, '/tmp/run', { ...options, evtx: true })).toThrow();
});
it('reassembles every byte boundary and normalizes bare u64 integers through lossless JSON', () => {
  const onWire =
    [
      JSON.stringify({ ...base, seq: 1, kind: 'started', ...options }),
      JSON.stringify(stage).replace('"18446744073709551615"', '18446744073709551615'),
      JSON.stringify({ ...base, seq: 3, kind: 'terminal', outcome: 'failed' }),
    ].join('\r\n') + '\n';
  const events: unknown[] = [];
  const stream = new WinInspectWorkerStream(id, options, (e) => events.push(e));
  for (const byte of Buffer.from(onWire)) stream.push(Buffer.from([byte]));
  expect(stream.finish()).toMatchObject({ kind: 'terminal', outcome: 'failed' });
  expect(events[1]).toMatchObject({ summary: '中文\ufffd', elapsedMs: base.elapsedMs });
});

it('rejects fractional wire numbers that JavaScript would round to an integer', () => {
  const started = JSON.stringify({ ...base, seq: 1, kind: 'started', ...options });
  const stream = new WinInspectWorkerStream(id, options, () => {});
  expect(() =>
    stream.push(Buffer.from(started.replace('"seq":1', '"seq":1.00000000000000001') + '\n')),
  ).toThrow('JSON 无效');
});

it('preserves all batch 2 source classes and counts without a row-count cap or numeric coercion', () => {
  const sources = batch2Sources();
  const result = wiWorkerDiagnosticsSchema.parse({ ...diagnostics, sources });
  expect(result.sources).toEqual(sources);
  expect(result.sources.filter(wiWorkerSourceHasIssue)).toHaveLength(1040);
  expect(result.sources[0].recordCount).toBe('18446744073709551615');
});
