import { describe, it, expect } from 'vitest';
import { csvTableSchema, csvDelimiterSchema, requestSchema } from '@contracts';
const base = {
  delimiter: ',',
  sniffed: true,
  rows: [['18446744073709551615', '', '<b>x</b>'], ['x']],
  colCount: 3,
  totalRows: 2,
  truncatedRows: false,
  truncatedBytes: false,
};
describe('native CSV contract', () => {
  it('keeps exact text, empty/ragged values and unknown fields', () => {
    const parsed = csvTableSchema.parse({ ...base, sourceDiagnostic: 'unknown' });
    expect(parsed.rows).toEqual(base.rows);
    expect(parsed.colCount).toBe('3');
    expect(parsed.totalRows).toBe('2');
    expect(parsed.sourceDiagnostic).toBe('unknown');
  });
  it('rejects silent count/width/truncation mismatches', () => {
    for (const override of [
      { colCount: 2 },
      { totalRows: 3 },
      { totalRows: 9007199254740992 },
      { truncatedRows: true },
      { totalRows: '18446744073709551616' },
    ])
      expect(csvTableSchema.safeParse({ ...base, ...override }).success).toBe(false);
    expect(csvTableSchema.safeParse({ ...base, rows: [], colCount: 0, totalRows: 0 }).success).toBe(
      true,
    );
  });
  it('requires auto or one Unicode scalar, without truncating parameters', () => {
    for (const v of ['auto', ',', '\t', ':', '😀']) expect(csvDelimiterSchema.parse(v)).toBe(v);
    for (const v of ['', ',;', '\uD800', '自动'])
      expect(csvDelimiterSchema.safeParse(v).success).toBe(false);
    const req = requestSchema.parse({
      operation: 'files.csv',
      evidenceId: '00000000-0000-4000-8000-000000000001',
      path: 'native-node',
    });
    expect(req).toHaveProperty('delimiter', 'auto');
  });
});
