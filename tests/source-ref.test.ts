import { expect, it, vi } from 'vitest';
import { sourceRefSchema, type NativeSource } from '@contracts';
import { NativeRecovery } from '@adapters/native-recovery';
import {
  databaseSource,
  realmRowSource,
  sqliteRecoverySource,
  sqliteRowSources,
} from '@adapters/database-source-ref';

const high = '9007199254740993';
const evidenceId = 'c9f24efe-500a-4b3f-8181-08d254178111';
const scanId = '8421fb9b-1a55-4458-af72-0fa32f54ccba';
const imageId = 'synthetic-image';
const dbSource: NativeSource = {
  engine: 'lovelycarve',
  evidenceId,
  imageId,
  nodeId: 'synthetic-node',
  sourcePath: 'fixture',
};
const base = databaseSource(dbSource, '/data/store.db', 'store.db');

it('accepts only exact decimal locators, enforces integer ranges and forbids made-up physical ranges', () => {
  const location = {
    basis: 'carved-offset',
    ranges: [{ offset: high, length: '2', unit: 'bytes' }],
  };
  expect(sourceRefSchema.parse(location).ranges?.[0].offset).toBe(high);
  for (const offset of ['-1', '18446744073709551616', '1\n', '1e3', 'abc', 9007199254740992]) {
    expect(
      sourceRefSchema.safeParse({
        ...location,
        ranges: [{ ...location.ranges[0], offset }],
      }).success,
    ).toBe(false);
  }
  const logical = { basis: 'logical-only', limitation: '实际字节映射未知' };
  expect(sourceRefSchema.safeParse({ ...logical, rowId: '-9223372036854775808' }).success).toBe(
    true,
  );
  expect(sourceRefSchema.safeParse({ ...logical, rowId: '-9223372036854775809' }).success).toBe(
    false,
  );
  expect(sourceRefSchema.safeParse({ ...logical, ranges: location.ranges }).success).toBe(false);
  expect(sourceRefSchema.safeParse({ basis: 'logical-only' }).success).toBe(false);
});

function recovery(mode: 'signature' | 'ntfs') {
  const query = vi.fn(async (command: string) => {
    if (command === 'carve scans create') return { scanId, taskId: scanId };
    if (command === 'carve scans get')
      return {
        imageId,
        status: 'completed',
        bytesScanned: '2',
        bytesTotal: '2',
        truncated: false,
        artifactsFound: mode === 'signature' ? 1 : 0,
      };
    if (command === 'carve formats list') return [{ id: 'png', label: 'PNG' }];
    if (command === 'carve artifacts list')
      return {
        total: 1,
        nextCursor: null,
        items: [{ id: 'png-1', formatId: 'png', offset: high, length: '75', readFault: false }],
      };
    if (command === 'carve files list')
      return {
        imageId,
        truncated: false,
        readFaults: { readFaultsDetected: false },
        warnings: [],
        volumes: [{ lost: false }],
        candidates: [
          {
            status: 'checked',
            checkedClusters: 12,
            allocatedClusters: 4,
            rangesTruncated: true,
            allocatedRanges: [
              { startLcn: high, clusterCount: 2 },
              { startLcn: '9007199254740999', clusterCount: 1 },
            ],
          },
          { status: 'unknown' },
          { status: 'notApplicable' },
          {
            status: 'checked',
            checkedClusters: 2,
            allocatedClusters: 0,
            rangesTruncated: false,
            allocatedRanges: [],
          },
        ].map((clusterAllocation, i) => ({
          id: String(i),
          volumeIndex: 0,
          path: '/deleted-' + i,
          readable: true,
          node: { id: 'ntfs:part:5:' + i, name: 'deleted-' + i, size: '1024', deleted: true },
          clusterAllocation,
        })),
      };
    throw new Error(command);
  });
  return new NativeRecovery(query, imageId, 'unused-in-read-only-test', evidenceId);
}
it('maps carved candidates to exact byte offsets in the engine scan stream', async () => {
  const adapter = recovery('signature');
  await adapter.scan(
    { operation: 'recovery.scan', mode: 'signature', evidenceId, formats: ['png'] },
    new AbortController().signal,
    () => {},
  );
  const result = await adapter.page(scanId);
  expect(result.items[0].source).toContain(high);
  expect(result.items[0].sourceRef).toMatchObject({
    basis: 'carved-offset',
    evidenceId,
    ranges: [{ offset: high, length: '75', unit: 'bytes' }],
  });
});
it('keeps distinct allocated NTFS cluster ranges and discloses unknown and absent mappings', async () => {
  const adapter = recovery('ntfs');
  await adapter.scan(
    { operation: 'recovery.scan', mode: 'ntfs', evidenceId, partition: 5, formats: [] },
    new AbortController().signal,
    () => {},
  );
  const {
    items: [allocated, unknown, notApplicable, checked],
  } = await adapter.page(scanId);
  expect(allocated.sourceRef).toMatchObject({
    basis: 'physical-ranges',
    volumeIndex: '0',
    partitionId: '5',
    nodeId: 'ntfs:part:5:0',
    displayPath: '/deleted-0',
    rangesTruncated: true,
    ranges: [
      { offset: high, length: '2', unit: 'clusters', allocated: true },
      { offset: '9007199254740999', length: '1', unit: 'clusters', allocated: true },
    ],
  });
  for (const [item, reason] of [
    [unknown, '状态未知'],
    [notApplicable, '不适用'],
    [checked, '不提供完整'],
  ] as const) {
    expect(item.sourceRef?.basis).toBe('logical-only');
    expect(item.sourceRef?.limitation).toContain(reason);
    expect(item.sourceRef?.ranges).toBeUndefined();
  }
});
it('retains SQLite WAL and overflow locators without treating a page offset as physical', () => {
  const ref = sqliteRecoverySource(base, {
    table: 't',
    rowid: '-9007199254740993',
    page: '7',
    offset: '100',
    walFrame: high,
    overflowPages: ['8', '25'],
    origin: 'wal_frame',
    link: 'known',
  });
  expect(ref).toMatchObject({
    basis: 'logical-only',
    recordBasis: 'sqlite-recovery',
    evidenceId,
    nodeId: 'synthetic-node',
    database: 'store.db',
    table: 't',
    rowId: '-9007199254740993',
    page: '7',
    pageOffset: '100',
    walFrame: high,
    overflowPages: ['8', '25'],
    origin: 'wal_frame',
    link: 'known',
  });
  expect(ref.ranges).toBeUndefined();
  const regular = sqliteRowSources(base, 't', high, 2);
  expect(regular.map(({ rowIndex }) => rowIndex)).toEqual([high, '9007199254740994']);
  expect(regular[0]).toMatchObject({
    basis: 'logical-only',
    recordBasis: 'sqlite-record',
    table: 't',
  });
  expect(regular[0]).not.toHaveProperty('rowId');
});
it('uses native Realm table and row numbers and supports a field coordinate without physical offsets', () => {
  const source = realmRowSource(base, '25', high);
  expect(sourceRefSchema.parse({ ...source, column: 'account', columnIndex: '2' })).toMatchObject({
    basis: 'logical-only',
    recordBasis: 'realm-record',
    tableNumber: '25',
    rowIndex: high,
    column: 'account',
    columnIndex: '2',
  });
  expect(source.ranges).toBeUndefined();
});
