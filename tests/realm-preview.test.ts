import { it, expect } from 'vitest';
import { realmCell, realmRowsSchema, realmDigestSchema, requestSchema } from '@contracts';
const id = '00000000-0000-4000-8000-000000000001';
it('keeps exact signed integers, native timestamps and non-finite float null separate', () => {
  expect(realmCell.parse({ kind: 'int', value: '-9223372036854775808' })).toHaveProperty(
    'value',
    '-9223372036854775808',
  );
  expect(
    realmCell.parse({ kind: 'timestamp', value: '1970-01-01T00:02:03.000000456+00:00' }),
  ).toHaveProperty('value', '1970-01-01T00:02:03.000000456+00:00');
  expect(realmCell.parse({ kind: 'float', value: null })).not.toEqual(
    realmCell.parse({ kind: 'null' }),
  );
  for (const value of [9223372036854775807, '9223372036854775808'])
    expect(realmCell.safeParse({ kind: 'int', value }).success).toBe(false);
});
it('retains string/binary/link truncation and reverse-link attribution', () => {
  expect(
    realmCell.parse({ kind: 'string', value: { text: '中文', truncated: true } }),
  ).toHaveProperty('value.truncated', true);
  expect(
    realmCell.parse({
      kind: 'binary',
      value: { size: '18446744073709551615', hex: '00ff', truncated: true },
    }),
  ).toHaveProperty('value.size', '18446744073709551615');
  expect(
    realmCell.parse({
      kind: 'backlink',
      value: {
        originTableNumber: 3,
        originColumnNumber: 2,
        rowNumbers: ['18446744073709551615'],
        truncated: true,
      },
    }),
  ).toHaveProperty('value.originTableNumber', '3');
  expect(
    realmCell.safeParse({
      kind: 'linkList',
      value: {
        links: Array.from({ length: 25 }, () => ({ targetTableNumber: 0, rowNumber: 1 })),
        truncated: true,
      },
    }).success,
  ).toBe(false);
});
it('does not turn per-table/per-cell parser errors or unsupported values into empty success', () => {
  const d = realmDigestSchema.parse({
    tables: [
      {
        name: 'broken',
        tableNumber: 2,
        columns: [],
        rowCount: null,
        error: 'synthetic parse error',
      },
    ],
    bytesRead: 100,
    truncatedBytes: true,
    notes: ['prefix only'],
  });
  expect(d.tables[0]).toMatchObject({ rowCount: null, error: 'synthetic parse error' });
  const r = realmRowsSchema.parse({
    columns: [],
    rows: [
      {
        index: 0,
        cells: [
          { kind: 'unsupported', value: 'OldMixed' },
          { kind: 'error', value: 'bad reference' },
        ],
      },
    ],
    total: 1,
    offset: 0,
    returned: 1,
  });
  expect(r.rows[0].cells).toEqual([
    { kind: 'unsupported', value: 'OldMixed' },
    { kind: 'error', value: 'bad reference' },
  ]);
});
it('bounds Realm paging and transports u64 table/offset strings exactly', () => {
  const r = {
    operation: 'files.realmRows',
    evidenceId: id,
    path: 'node',
    tableNumber: '18446744073709551615',
    offset: '18446744073709551615',
  };
  expect(requestSchema.parse(r)).toMatchObject({
    pageSize: 50,
    offset: r.offset,
    tableNumber: r.tableNumber,
  });
  for (const v of [{ pageSize: 501 }, { tableNumber: '-1' }, { offset: '18446744073709551616' }])
    expect(requestSchema.safeParse({ ...r, ...v }).success).toBe(false);
});
