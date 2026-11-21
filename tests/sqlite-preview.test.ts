import { it, expect } from 'vitest';
import {
  requestSchema,
  sqliteRowsSchema,
  sqliteDigestSchema,
  sqliteRecoverySchema,
} from '@contracts';
const id = '00000000-0000-4000-8000-000000000001';
it('keeps recovery attribution, source chains, uncertainty and prior/current values separate', () => {
  const value = {
    pageSize: 4096,
    pageCount: 4,
    freelistPages: 1,
    cipher: null,
    sidecars: ['known.sqlite-journal'],
    notes: ['synthetic caveat'],
    omitted: 5,
    schemas: [],
    records: [
      {
        table: 'known',
        link: 'ambiguous',
        origin: 'journal_prior',
        page: 2,
        offset: 128,
        rowid: '-9223372036854775808',
        confidence: null,
        walFrame: null,
        overflowPages: [3, 4],
        values: [{ kind: 'text', value: 'prior' }],
        currentValues: [{ kind: 'text', value: 'current' }],
        unknownNativeField: 'preserved',
      },
    ],
  };
  const r = sqliteRecoverySchema.parse(value);
  expect(r.omitted).toBe('5');
  expect(r.records[0]).toMatchObject({
    link: 'ambiguous',
    origin: 'journal_prior',
    rowid: '-9223372036854775808',
    overflowPages: ['3', '4'],
    confidence: null,
    unknownNativeField: 'preserved',
  });
  expect(r.records[0].values).not.toEqual(r.records[0].currentValues);
  for (const changed of [
    { ...value, records: [{ ...value.records[0], confidence: 1.1 }] },
    { ...value, records: [{ ...value.records[0], rowid: '9223372036854775808' }] },
  ])
    expect(sqliteRecoverySchema.safeParse(changed).success).toBe(false);
});
it('accepts an empty candidate result without changing omitted counts or engine caveats', () => {
  const r = sqliteRecoverySchema.parse({
    pageSize: 1024,
    pageCount: 2,
    freelistPages: 0,
    cipher: 'v3',
    sidecars: [],
    notes: ['encrypted sidecars skipped'],
    omitted: 0,
    records: [],
    schemas: [],
  });
  expect(r.records).toEqual([]);
  expect(r.notes).toEqual(['encrypted sidecars skipped']);
  expect(r.omitted).toBe('0');
  expect(
    requestSchema.parse({ operation: 'files.sqliteRecovery', evidenceId: id, path: 'node' }),
  ).toHaveProperty('operation', 'files.sqliteRecovery');
});
it('keeps signed i64 limits and BLOB lengths exact without serializing BLOB contents', () => {
  const r = sqliteRowsSchema.parse({
    columns: [{ name: 'value', typeName: 'INTEGER', notnull: false, defaultValue: null, pk: 0 }],
    rows: [
      [{ kind: 'integer', value: '9223372036854775807' }],
      [{ kind: 'integer', value: '-9223372036854775808' }],
      [{ kind: 'blob', value: { size: 1024 } }],
      [{ kind: 'null' }],
    ],
    total: 4,
    offset: 0,
    returned: 4,
  });
  expect(r.rows[0][0]).toEqual({ kind: 'integer', value: '9223372036854775807' });
  expect(r.rows[1][0]).toEqual({ kind: 'integer', value: '-9223372036854775808' });
  expect(r.rows[2][0]).toEqual({ kind: 'blob', value: { size: '1024' } });
});
it.each([9223372036854775807, '9223372036854775808', '-9223372036854775809'])(
  'rejects unsafe or out-of-range native integer %s',
  (value) => {
    expect(
      sqliteRowsSchema.safeParse({
        columns: [],
        rows: [[{ kind: 'integer', value }]],
        total: 1,
        offset: 0,
        returned: 1,
      }).success,
    ).toBe(false);
  },
);
it('bounds paging and accepts exact signed-offset strings without rounding', () => {
  const input = { operation: 'files.sqliteRows', evidenceId: id, path: 'node', table: 'known' };
  expect(requestSchema.parse(input)).toMatchObject({
    offset: '0',
    pageSize: 50,
    descending: false,
  });
  expect(requestSchema.parse({ ...input, offset: '9223372036854775807' })).toHaveProperty(
    'offset',
    '9223372036854775807',
  );
  for (const extra of [
    { offset: '9223372036854775808' },
    { offset: '-1' },
    { pageSize: 1001 },
    { pageSize: 0 },
  ])
    expect(requestSchema.safeParse({ ...input, ...extra }).success).toBe(false);
});
it('rejects conflicting SQLCipher materials and invalid native parameter ranges', () => {
  const input = { operation: 'files.sqliteSchema', evidenceId: id, path: 'node' };
  for (const key of [
    { passphrase: 'one', rawHexKey: 'a'.repeat(64) },
    { rawHexKey: 'bad' },
    { compatibility: 5 },
    { pageSize: 1000 },
    { kdfIter: 0 },
  ])
    expect(requestSchema.safeParse({ ...input, key }).success).toBe(false);
  expect(
    requestSchema.safeParse({
      ...input,
      key: { rawHexKey: 'a'.repeat(96), compatibility: 3, pageSize: 1024, kdfIter: 64000 },
    }).success,
  ).toBe(true);
  expect(
    requestSchema.parse({ ...input, key: { rawHexKey: '  0x ' + 'aa '.repeat(32) } }),
  ).toHaveProperty('key.rawHexKey', 'aa'.repeat(32));
});
it('retains per-table errors, absent counts and sidecar/truncation scope', () => {
  const d = sqliteDigestSchema.parse({
    header: {
      pageSize: 4096,
      userVersion: 0,
      applicationId: 0,
      schemaVersion: 1,
      encoding: 'UTF-8',
      journalMode: null,
    },
    tables: [
      {
        name: 'broken_view',
        kind: 'view',
        columns: [],
        rowCount: null,
        sampleRows: [],
        error: 'synthetic invalid view',
        createSql: null,
      },
    ],
    indexes: [],
    encrypted: false,
    sidecars: ['known.sqlite-wal'],
    bytesCopied: 4096,
    truncated: true,
  });
  expect(d.tables[0]).toMatchObject({ error: 'synthetic invalid view', rowCount: null });
  expect(d.sidecars).toEqual(['known.sqlite-wal']);
  expect(d.truncated).toBe(true);
});
