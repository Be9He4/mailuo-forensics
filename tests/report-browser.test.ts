import { describe, it, expect, vi } from 'vitest';
import {
  AcquisitionReader,
  projectReportRow,
  reportDefinitions,
} from '../packages/modules/acquisition/src/reader';
import { scanReportModels } from '../packages/contracts/src/scan-report';
import { reportSections, requestSchema } from '@contracts';
import { parseLosslessJson } from '@domain/json';
import type { AcquisitionRepository, CaseLookup } from '@domain/ports';
function fixture(doc: Record<string, unknown> = {}) {
  const record = { id: 'report', caseId: 'case', sha256: 'hash', errorCount: 1, logGaps: 1 } as any;
  const raw =
    '\uFEFF' +
    JSON.stringify({
      host: { hostname: '合成', adapters: [] },
      processes: Array.from({ length: 130 }, (_, pid) => ({
        pid,
        name: `进程${pid}`,
        path: 'C:\\样本\\test.exe',
        risk: pid % 2 ? 'High' : 'Low',
      })),
      errors: ['native error'],
      log_gaps: ['gap'],
      ...doc,
    });
  const repo = {
    getAcquisitionRecord: vi.fn((c: string, id: string) =>
      c === record.caseId && id === record.id ? record : undefined,
    ),
    getAcquisition: vi.fn(() => ({ record, raw })),
  };
  return {
    reader: new AcquisitionReader(repo as unknown as AcquisitionRepository & CaseLookup),
    repo,
    raw,
  };
}
const page = (
  reader: AcquisitionReader,
  section: any = 'processes',
  n = 0,
  q = '',
  severity = '',
  status = '',
) => reader.page('case', 'report', section, n, 50, q, severity, status);
describe('structured report projection', () => {
  it('covers every category and declared table column with fixed model types', () => {
    expect(reportSections).toHaveLength(20);
    expect(Object.keys(scanReportModels)).toHaveLength(20);
    expect(Object.values(scanReportModels).reduce((n, v) => n + Object.keys(v).length, 0)).toBe(
      181,
    );
    for (const def of Object.values(reportDefinitions))
      for (const col of def.columns)
        expect(Object.hasOwn(scanReportModels[def.model], col), `${def.model}.${col}`).toBe(true);
  });
  it('does not default absent legacy fields or conflate null, empty and wrong type', () => {
    const row = projectReportRow(
      { pid: 0, name: '', user: null, threads: 'wrong', risk: 'Future' },
      'ProcessInfo',
      7,
    );
    expect(row.index).toBe(7);
    expect(row.fields.pid.value).toBe('0');
    expect(row.fields.name.value).toBe('');
    expect(row.fields.user.state).toBe('null');
    expect(row.fields.ppid.state).toBe('missing');
    expect(row.fields.threads.state).toBe('invalid');
    expect(row.fields.risk.value).toBe('Future');
    expect(row.issues.some((x) => x.field === 'risk')).toBe(true);
    expect(row.issues.some((x) => x.field === 'ppid')).toBe(false);
  });
  it('preserves exact unsigned 64-bit integers and source timezone text', () => {
    const raw = parseLosslessJson(
      '{"size":18446744073709551615,"modified":"2026-10-28T01:02:03.123456789+08:00"}',
    );
    const row = projectReportRow(raw, 'FileArtifact', 0);
    expect(row.fields.size.value).toBe('18446744073709551615');
    expect(row.fields.modified.value).toBe('2026-10-28T01:02:03.123456789+08:00');
    expect(projectReportRow({ size: '00042' }, 'FileArtifact', 0).fields.size.value).toBe('00042');
    expect(
      projectReportRow({ size: '18446744073709551616' }, 'FileArtifact', 0).fields.size.state,
    ).toBe('invalid');
    expect(projectReportRow({ pid: -1 }, 'ProcessInfo', 0).fields.pid.state).toBe('invalid');
    expect(projectReportRow({ disabled: 'false' }, 'Account', 0).fields.disabled.state).toBe(
      'invalid',
    );
  });
  it('retains invalid rows, unknown keys and original indices', () => {
    const { reader } = fixture({
      dns_cache: [null, 'bad', { name: 'known', new_field: { x: 1 } }],
    });
    const result = page(reader, 'dns_cache');
    expect(result.total).toBe(3);
    expect(result.rows[0].issues[0].field).toBe('$row');
    expect(reader.row('case', 'report', 'dns_cache', 2).unknownFields).toEqual(['new_field']);
    expect(reader.row('case', 'report', 'dns_cache', 1).raw).toBe('bad');
  });
  it('distinguishes unavailable, missing, invalid and empty collections', () => {
    const { reader } = fixture({ shadow_copies: null, dns_cache: { bad: true }, neighbors: [] });
    const summary = reader.summary('case', 'report');
    expect(summary.sections.find((x) => x.section === 'shadow_copies')).toMatchObject({
      state: 'unreadable',
      total: null,
    });
    expect(page(reader, 'dns_cache')).toMatchObject({ state: 'invalid', matched: null, rows: [] });
    expect(page(reader, 'registry')).toMatchObject({ state: 'missing', total: null });
    expect(page(reader, 'neighbors')).toMatchObject({ state: 'present', total: 0 });
    expect(summary.reportedErrors).toBe(1);
    expect(summary.reportedLogGaps).toBe(1);
  });
  it('filters all original rows before pagination and addresses original row identity', () => {
    const { reader } = fixture();
    expect(page(reader, 'processes', 2).rows.map((x) => x.index)).toEqual(
      Array.from({ length: 30 }, (_, i) => i + 100),
    );
    const filtered = page(reader, 'processes', 1, 'C:\\样本', 'High');
    expect(filtered.matched).toBe(65);
    expect(filtered.rows[0].index).toBe(101);
    expect(reader.row('case', 'report', 'processes', 101).row.fields.pid.value).toBe('101');
    expect(page(reader, 'processes', 0, '进程129').rows.map((x) => x.index)).toEqual([129]);
    expect(page(reader, 'processes', 0, 'none').matched).toBe(0);
  });
  it('supports status and unknown enum filtering without rewriting values', () => {
    const { reader } = fixture({
      stages: [
        { stage: 'one', status: 'Done' },
        { stage: 'two', status: 'Future' },
      ],
    });
    expect(page(reader, 'stages', 0, '', '', 'Done').rows.map((x) => x.index)).toEqual([0]);
    expect(page(reader, 'stages', 0, '', '', 'Future').rows[0].fields.status.value).toBe('Future');
    expect(() => page(reader, 'stages', 0, '', 'High')).toThrow();
  });
  it('caches only the current report, scopes every cache hit, and preserves exact raw text', () => {
    const { reader, repo, raw } = fixture();
    reader.summary('case', 'report');
    page(reader);
    reader.row('case', 'report', 'processes', 0);
    expect(reader.raw('case', 'report').raw).toBe(raw);
    expect(repo.getAcquisition).toHaveBeenCalledTimes(1);
    expect(() => reader.raw('other', 'report')).toThrow();
    expect(repo.getAcquisition).toHaveBeenCalledTimes(1);
    const get = vi.mocked(repo.getAcquisitionRecord);
    const original = get('case', 'report')!;
    get.mockImplementation((c, id) => (c === 'case' ? { ...original, id, sha256: id } : undefined));
    reader.summary('case', 'second');
    reader.summary('case', 'report');
    expect(repo.getAcquisition).toHaveBeenCalledTimes(3);
  });
  it('enforces pagination request limits and default fields', () => {
    const base = {
      operation: 'acquisition.page',
      caseId: '00000000-0000-0000-0000-000000000000',
      reportId: '00000000-0000-0000-0000-000000000000',
      section: 'processes',
    };
    expect(requestSchema.parse(base)).toMatchObject({
      page: 0,
      pageSize: 50,
      query: '',
      severity: '',
      status: '',
    });
    expect(requestSchema.safeParse({ ...base, pageSize: 101 }).success).toBe(false);
    expect(requestSchema.safeParse({ ...base, page: -1 }).success).toBe(false);
    expect(requestSchema.safeParse({ ...base, section: 'actions' }).success).toBe(false);
  });
});
it('drops the matching report text and tree on close, without evicting an unrelated case', () => {
  const { reader, repo } = fixture();
  for (const id of ['other', 'case', undefined]) {
    page(reader);
    reader.clear(id);
    expect(Boolean(Reflect.get(reader, 'cache'))).toBe(id === 'other');
  }
  page(reader);
  expect(repo.getAcquisition).toHaveBeenCalledTimes(3);
});
