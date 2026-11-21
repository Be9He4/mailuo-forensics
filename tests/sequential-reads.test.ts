import { describe, expect, it } from 'vitest';
import { partitionDisk } from '@adapters/source-disk';
import { SequentialReads } from '@modules/tasks/src/sequential-reads';

describe('source disk identification', () => {
  it('groups partitions on one disk and respects mounted-folder boundaries', () => {
    const partitions = [
      { DiskNumber: 0, AccessPaths: ['C:\\', 'E:\\'] },
      { DiskNumber: 1, AccessPaths: ['C:\\mounted\\'] },
    ];
    expect(partitionDisk('C:\\image.dd', partitions)).toBe('0');
    expect(partitionDisk('e:\\image.dd', partitions)).toBe('0');
    expect(partitionDisk('C:\\MOUNTED\\image.dd', partitions)).toBe('1');
    expect(partitionDisk('C:\\mounted-old\\image.dd', partitions)).toBe('0');
    expect(partitionDisk('\\\\host\\share\\image.dd', partitions)).toBeUndefined();
    expect(
      partitionDisk('C:\\image.dd', [...partitions, { DiskNumber: 2, AccessPaths: ['C:\\'] }]),
    ).toBeUndefined();
  });
});

describe('sequential read admission', () => {
  it('admits one atomic contender per disk, permits another disk, and releases once', async () => {
    const reads = new SequentialReads(async (path) => path[0], 1);
    const outcomes = await Promise.allSettled([reads.acquire('a1'), reads.acquire('a2')]);
    const [first, second] = outcomes;
    expect(first.status).toBe('fulfilled');
    expect(second).toMatchObject({ status: 'rejected', reason: { code: 'DISK_READ_BUSY' } });
    const other = await reads.acquire('b1');
    if (first.status !== 'fulfilled') throw first.reason;
    first.value();
    const next = await reads.acquire('a3');
    first.value();
    await expect(reads.acquire('a4')).rejects.toMatchObject({ code: 'DISK_READ_BUSY' });
    next();
    other();
  });

  it('accounts for unidentified sources against the configured limit', async () => {
    const reads = new SequentialReads(async (path) => (path === '?' ? undefined : path), 2);
    const unknown = await reads.acquire('?');
    const known = await reads.acquire('a');
    await expect(reads.acquire('a')).rejects.toMatchObject({ code: 'DISK_READ_BUSY' });
    await expect(reads.acquire('?')).rejects.toMatchObject({ code: 'DISK_READ_BUSY' });
    unknown();
    const second = await reads.acquire('a');
    await expect(reads.acquire('a')).rejects.toMatchObject({ code: 'DISK_READ_BUSY' });
    known();
    second();
  });
});
