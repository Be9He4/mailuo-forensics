import { describe, expect, it } from 'vitest';
import { TaskService } from '@modules/tasks/src/service';
import { taskStateText, isTerminalTask } from '../apps/desktop/src/lib/task-state';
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
  it('keeps conflicting requests FIFO, admits unrelated disks and reserves multiple disks together', async () => {
    const reads = new SequentialReads(async (path) => path, 1);
    const a = await reads.acquire('a');
    const order: string[] = [];
    const pair = reads.acquireSources(['b', 'a', 'a']).then((r) => {
      order.push('ab');
      return r;
    });
    const b = reads.acquire('b').then((r) => {
      order.push('b');
      return r;
    });
    (await reads.acquire('c'))();
    expect(order).toEqual([]);
    a();
    const release = await pair;
    a();
    await expect(reads.tryAcquireSources(['a'])).rejects.toMatchObject({ code: 'DISK_READ_BUSY' });
    expect(order).toEqual(['ab']);
    release();
    (await b)();
    expect(order).toEqual(['ab', 'b']);
  });

  it('waits for earlier disk identification before deciding direct reads', async () => {
    let identify!: (disk: string) => void;
    const reads = new SequentialReads((path) =>
      path === 'slow'
        ? new Promise((resolve) => {
            identify = resolve;
          })
        : Promise.resolve(path),
    );
    const first = reads.acquire('slow');
    const settled: string[] = [];
    const direct = (disk: string) =>
      reads.tryAcquireSources([disk]).finally(() => {
        settled.push(disk);
      });
    const result = Promise.allSettled([direct('b'), direct('a')]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(settled).toEqual([]);
    identify('a');
    const release = await first;
    const [different, same] = await result;
    expect(different.status).toBe('fulfilled');
    if (different.status === 'fulfilled') different.value();
    expect(same).toMatchObject({ status: 'rejected', reason: { code: 'DISK_READ_BUSY' } });
    release();
  });

  it('counts unknown disks against the configured limit and unblocks successors on abort', async () => {
    const reads = new SequentialReads(async (path) => (path === '?' ? undefined : path), 2);
    const unknown = await reads.acquire('?');
    const a = await reads.acquire('a');
    const controller = new AbortController();
    const waiting = reads.acquire('?', controller.signal);
    const b = reads.acquire('b');
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    (await b)();
    await expect(reads.tryAcquireSources(['a'])).rejects.toMatchObject({ code: 'DISK_READ_BUSY' });
    unknown();
    a();
  });

  it('cancels before identification, without holding the disk or a pending promise', async () => {
    let identify!: (disk: string) => void;
    const reads = new SequentialReads((path) =>
      path === 'slow'
        ? new Promise((r) => {
            identify = r;
          })
        : Promise.resolve(path),
    );
    const controller = new AbortController();
    const waiting = reads.acquire('slow', controller.signal);
    const next = reads.acquire('fast');
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    (await next)();
    identify('fast');
    (await reads.acquire('fast'))();
  });

  it('publishes queued → running, cancels fixed-CLI waiters, drains on case close and shutdown', async () => {
    let id = 0;
    const tasks = new TaskService(
      () => String(++id),
      () => new Date().toISOString(),
      [],
      1,
    );
    const reads = new SequentialReads(async () => 'disk');
    const held = await reads.acquire('a');
    const began: string[] = [];
    const start = (name: string) =>
      tasks.start(
        name,
        async () => {
          expect(tasks.list().find((task) => task.title === name)).toMatchObject({
            state: 'running',
            cancellable: false,
          });
          began.push(name);
          return name;
        },
        name,
        true,
        undefined,
        { disk: (s) => reads.acquire('a', s), cancellable: false },
      );
    const first = start('cancel'),
      second = start('case'),
      third = start('run');
    expect(taskStateText(third)).toBe('排队中');
    expect(isTerminalTask(third)).toBe(false);
    expect(tasks.cancel(first.id).state).toBe('cancelled');
    await tasks.cancelCase('case');
    expect(tasks.get(second.id)?.state).toBe('cancelled');
    held();
    await tasks.completion(third.id);
    expect(tasks.get(third.id)?.state).toBe('succeeded');
    const lock = await reads.acquire('a');
    const last = start('exit');
    await tasks.close();
    expect(tasks.get(last.id)?.state).toBe('cancelled');
    expect(began).toEqual(['run']);
    lock();
    (await reads.acquire('a'))();
  });
});
