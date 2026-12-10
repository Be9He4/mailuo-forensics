import { it, expect, vi } from 'vitest';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { locateFilePage } from '@adapters/native-locate-page';
import type { FilePage, FileRecord, EvidenceRecord } from '@contracts';
import { NativeNodeCache } from '@adapters/native-node-cache';

it('reads beyond 100,000 nodes, pins ancestors and revalidates a cold, exact-size receipt in its original view', async () => {
  const native = new NativeEvidenceAdapter('unused', 'unused');
  const evidence = { id: 'e', kind: 'native' } as EvidenceRecord;
  const node = {
    id: 'old',
    kind: 'file',
    name: '旧证据',
    parentId: 'dir',
    size: '9007199254740999',
    deleted: false,
    timestamps: { modified: null },
  };
  const nodes = new NativeNodeCache<typeof node>((n) =>
    JSON.stringify([n.kind, n.name, n.parentId, null, n.size, n.deleted, '', null]),
  );
  const state = { generation: 1, viewEpoch: 0, imageId: 'img', opened: {}, nodes };
  Reflect.get(native, 'sessions').set('e', { generation: 1, ready: Promise.resolve(state) });
  const request = vi
    .spyOn(native as any, 'request')
    .mockResolvedValue({ ...node, path: '/dir/旧证据', indexOnly: false });
  vi.spyOn(native as any, 'state').mockResolvedValue(state);
  try {
    nodes.directory('root');
    nodes.directory('dir', 'root');
    nodes.pin('dir');
    nodes.set('old', node);
    for (let i = 0; i < 100001; i++) nodes.set(String(i), { ...node, id: String(i) });
    expect(nodes.isDirectory('dir') && nodes.isDirectory('root')).toBe(true);
    expect(nodes.get('old')).toBeUndefined();
    expect(await native.fileMetadata(evidence, 'old')).toMatchObject({
      size: node.size,
      name: node.name,
    });
    expect(request.mock.calls.map((x) => x[2])).toEqual(['files get']);
    request.mockImplementationOnce(async () => {
      state.viewEpoch++;
      return { ...node, id: '0', path: '/dir/旧证据' };
    });
    await expect(native.fileMetadata(evidence, '0')).rejects.toMatchObject({
      code: 'NATIVE_VIEW_CHANGED',
    });
    request.mockResolvedValueOnce({ ...node, id: '1', size: '1', path: '/dir/旧证据' });
    await expect(native.fileMetadata(evidence, '1')).rejects.toMatchObject({
      code: 'SOURCE_CHANGED',
    });
    request.mockResolvedValueOnce({ ...node, id: '2', path: '/dir/旧证据' });
    request.mockResolvedValueOnce({ encoding: 'hex', data: 'ab' });
    await expect(native.preview(evidence, '2', '9007199254740998', 1)).resolves.toMatchObject({
      size: node.size,
      offset: '9007199254740998',
      hex: 'ab',
    });
    expect(request.mock.calls.at(-1)?.[3]).toMatchObject({ offset: 9007199254740998n });
    nodes.clear();
    await expect(native.fileMetadata(evidence, 'old')).rejects.toMatchObject({
      code: 'NODE_CONTEXT',
    });
  } finally {
    nodes.clear();
  }
});

it('seeks to the verified file rather than paging across preceding siblings', async () => {
  const target = { name: '末页', path: 'folder:ff99' } as FileRecord;
  const first = { name: 'a', path: '1' } as FileRecord;
  const read = vi.fn(
    async (page: number, cursor: string | null) =>
      ({
        page,
        path: 'dir',
        pageSize: 100,
        total: 100000,
        items: [cursor ? target : first],
        nextCursor: cursor ? null : '61:31',
      }) satisfies FilePage,
  );
  const result = await locateFilePage(target, read);
  expect(read.mock.calls).toEqual([
    [0, null],
    [0, Buffer.from(target.name).toString('hex') + ':' + Buffer.from('folder:ff9').toString('hex')],
  ]);
  expect(result.page.items).toEqual([target]);
});
