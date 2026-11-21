import { expect, it } from 'vitest';
import { timelineFilter } from '@contracts';
import { timelineQuery, toTimelinePage, toUsnPage } from '@adapters/native-timeline';

it('uses the same closed UTC range and exact evidence volume pairs for paging and export', () => {
  const filter = timelineFilter.parse({ start: 10, end: 20, kind: 'usn' });
  expect(timelineQuery(filter, ['part:0', 'part:2'])).toMatchObject({
    start: 10,
    end: 20,
    show_delete: true,
    pairs: [
      { from_app: 'NTFS USN · part:0', data_type: 3 },
      { from_app: 'NTFS USN · part:2', data_type: 3 },
    ],
  });
  expect(timelineFilter.safeParse({ start: 21, end: 20 }).success).toBe(false);
});

it('retains exact source time and never turns a historical USN identity into a current node', () => {
  const stamp = '2023-01-23T20:45:12.082252900+00:00';
  const base = {
    id: '9007199254740993',
    tlTime: 1674506712,
    fromApp: 'part:0',
    tlFlag: '修改',
    content: '/known.txt',
    deleted: false,
  };
  const page = toTimelinePage(
    {
      total: 2,
      items: [
        {
          ...base,
          oid: 'ntfs:part:0:66',
          dataType: 1,
          extra: JSON.stringify({ timestamp: stamp, modifiedSource: 'ntfs-mft-file-name' }),
        },
        {
          ...base,
          id: '9007199254740994',
          oid: 'usn:part:0:4096',
          dataType: 3,
          extra: JSON.stringify({ timestamp: stamp }),
        },
      ],
    },
    'evidence',
  );
  expect(page.items[0]).toMatchObject({
    id: '9007199254740993',
    originalTime: stamp,
    nodeId: 'ntfs:part:0:66',
    evidenceId: 'evidence',
    modifiedAtSource: 'ntfs-mft-file-name',
  });
  expect(page.items[1]).toMatchObject({ originalTime: stamp, kind: 'usn' });
  expect(page.items[1].nodeId).toBeUndefined();
});

it('distinguishes absent journals and clipped windows without inventing a total', () => {
  const empty = { items: [], nextCursor: null };
  expect(toUsnPage({ ...empty, truncated: false, total: 0, journalPresent: false })).toMatchObject({
    total: '0',
    journalPresent: false,
  });
  expect(toUsnPage({ ...empty, truncated: true, journalPresent: true })).toMatchObject({
    total: null,
    journalPresent: true,
    truncated: true,
  });
});
