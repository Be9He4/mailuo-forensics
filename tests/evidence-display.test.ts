import { expect, it } from 'vitest';
import { evidenceInfo, type FileRecord } from '@contracts';
import {
  findVolumePartition,
  knownNodeNames,
  nodeInode,
} from '../apps/desktop/src/lib/evidence-display';

function node(path: string, name: string, raw?: unknown): FileRecord {
  return {
    path,
    name,
    raw,
    kind: 'file',
    size: '0',
    modifiedAt: '',
    readable: true,
    deleted: false,
    native: {
      engine: 'lovelycarve',
      evidenceId: 'fixture',
      imageId: 'raw',
      nodeId: path,
      sourcePath: '/image',
    },
  };
}

it('maps only already-loaded native nodes and keeps a miss distinguishable', () => {
  const visible = node('ext4:part:0:13', 'a.txt');
  const selected = node('ext4:part:0:15', 'b.txt');
  const names = knownNodeNames(
    [visible, { ...node('unrelated', 'local'), native: undefined }],
    selected,
  );
  expect([...names]).toEqual([
    [visible.path, 'a.txt'],
    [selected.path, 'b.txt'],
  ]);
  expect(names.get('ext4:part:0:19')).toBeUndefined();
});

it('matches the real partition key but never treats a partition number as volId', () => {
  const info = evidenceInfo.parse({
    id: 'raw',
    path: '/image',
    sourceFormat: 'raw',
    sizeBytes: '1024',
    sectorSize: '512',
    partitions: [{ id: 3, kind: 'ntfs', startLba: '0', lengthLba: '2', label: 'Volume' }],
  });
  expect(findVolumePartition(info, 'part:3')?.label).toBe('Volume');
  expect(findVolumePartition(info, 'ntfs:part:3:10')).toBeUndefined();
});

it('shows only explicit lossless node inode metadata', () => {
  expect(nodeInode(node('ext4:part:42:12', 'file'))).toBeUndefined();
  expect(nodeInode(node('test', 'file', { inode: 2 ** 53 }))).toBeUndefined();
  expect(nodeInode(node('test', 'file', { inode: '18446744073709551615' }))).toBe(
    '18446744073709551615',
  );
});
