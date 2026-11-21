import { it, expect } from 'vitest';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { bcpInteger, bcpCatalogSchema, bcpPageSchema, requestSchema } from '@contracts';
import type { EvidenceRecord } from '@contracts';
import { readBcp, type BcpState } from '../packages/adapters/src/native-bcp';
it('keeps exact unsigned counts and requires bound UUID cursors', () => {
  expect(bcpInteger.parse('9007199254740993')).toBe('9007199254740993');
  expect(bcpInteger.parse('18446744073709551615')).toBe('18446744073709551615');
  for (const v of [9007199254740992, '18446744073709551616', '-1'])
    expect(bcpInteger.safeParse(v).success).toBe(false);
  expect(
    requestSchema.safeParse({
      operation: 'bcp.rows',
      evidenceId: randomUUID(),
      snapshotId: randomUUID(),
      code: 'WA_X',
      cursor: { fileIndex: 0, byteOffset: 1, rowIndex: 0 },
    }).success,
  ).toBe(false);
});
it('preserves unknown native metadata, empty strings, missing/extra columns and raw cursor integers', () => {
  const c = bcpCatalogSchema.parse({
    path: 'root',
    datasets: [
      { code: 'WA_X', encoding: 'GBK', fields: [], files: [], rows: 0, unknownField: 'kept' },
    ],
    totalRows: 0,
    totalFiles: 0,
    futureFlag: true,
  });
  expect(c.futureFlag).toBe(true);
  expect(c.datasets[0].unknownField).toBe('kept');
  const p = bcpPageSchema.parse({
    rows: [{ number: '9007199254740993', fileName: 'a.bcp', values: ['', 'literal', 'extra'] }],
    nextCursor: { fileIndex: 0, byteOffset: '18446744073709551615', rowIndex: '9007199254740993' },
  });
  expect(p.rows[0].values).toEqual(['', 'literal', 'extra']);
  expect(p.nextCursor?.byteOffset).toBe('18446744073709551615');
});
it('does not let a delayed old catalog replace the newer metadata snapshot', async () => {
  const root = await mkdtemp(resolve('.work', 'bcp-late-'));
  await writeFile(join(root, 'one.bcp'), 'x\t1\n');
  const e = {
      id: randomUUID(),
      caseId: randomUUID(),
      sourcePath: root,
      sourceFingerprint: { kind: 'directory' },
    } as EvidenceRecord,
    state: BcpState = { generation: 1, imageId: 'image', rootImageId: 'image' };
  const raw = {
    path: root,
    datasets: [
      {
        code: 'WA_X',
        encoding: 'UTF-8',
        fields: [],
        files: [{ name: 'one.bcp', rows: 1 }],
        rows: 1,
      },
    ],
    totalRows: 1,
    totalFiles: 1,
  };
  let finish!: (v: unknown) => void, entered!: () => void;
  const started = new Promise<void>((r) => (entered = r));
  const first = readBcp(
    e,
    state,
    { kind: 'catalog' },
    async () => {
      entered();
      return new Promise((r) => (finish = r));
    },
    () => true,
  );
  const outcome = first.catch((error) => error);
  await started;
  const newer = await readBcp(
    e,
    state,
    { kind: 'catalog' },
    async () => raw,
    () => true,
  );
  finish(raw);
  expect((await outcome).code).toBe('BCP_EXPIRED');
  expect(state.bcp?.result.snapshotId).toBe(newer.snapshotId);
});
