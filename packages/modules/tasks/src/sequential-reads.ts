import { AppError } from '@domain/errors';

type Disk = string | undefined;
type Release = () => void;
type Request = {
  disks?: Set<Disk>;
  grant: (release: Release) => void;
  reject: (reason: unknown) => void;
  cleanup: () => void;
  wait: boolean;
};

export class SequentialReads {
  private readonly active = new Map<Disk, number>();
  private readonly pending = new Set<Request>();

  constructor(
    private readonly identify: (path: string) => Promise<Disk>,
    private readonly limit = 1,
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('无效的磁盘并发上限');
  }

  acquire(path: string, signal?: AbortSignal) {
    return this.acquireSources([path], signal);
  }

  // Direct RPCs have no task ID or cancellation handle: keep their fail-fast contract.
  tryAcquireSources(paths: string[]) {
    return this.request(paths, false);
  }

  acquireSources(paths: string[], signal?: AbortSignal) {
    return this.request(paths, true, signal);
  }

  private request(paths: string[], wait: boolean, signal?: AbortSignal): Promise<Release> {
    return new Promise((grant, reject) => {
      signal?.throwIfAborted();
      if (this.pending.size >= 256)
        throw new AppError('DISK_READ_QUEUE_FULL', '磁盘读取等待队列已满，请稍后重试');
      const abort = () => {
        if (this.pending.delete(entry)) {
          entry.cleanup();
          reject(signal?.reason);
          this.drain();
        }
      };
      const entry: Request = {
        grant,
        reject,
        wait,
        cleanup: () => signal?.removeEventListener('abort', abort),
      };
      this.pending.add(entry);
      signal?.addEventListener('abort', abort, { once: true });
      void Promise.all(paths.map(async (path) => this.identify(path))).then(
        (disks) => {
          entry.disks = new Set(disks.includes(undefined) ? [undefined] : disks);
          this.drain();
        },
        (error) => {
          entry.cleanup();
          this.pending.delete(entry);
          reject(error);
          this.drain();
        },
      );
    });
  }

  private drain() {
    const blocked = new Set<Disk>();
    let identifying = false;
    for (const entry of this.pending) {
      const disks = entry.disks;
      // An earlier unresolved identity might share any disk.
      if (!disks) {
        identifying = true;
        continue;
      }
      const busy = [...disks].some((disk) => {
        if (blocked.has(undefined) || blocked.has(disk) || (disk === undefined && blocked.size))
          return true;
        const count =
          disk === undefined
            ? [...this.active.values()].reduce((a, b) => a + b, 0)
            : (this.active.get(disk) ?? 0) + (this.active.get(undefined) ?? 0);
        return count >= this.limit;
      });
      if (busy && entry.wait) {
        for (const disk of disks) blocked.add(disk);
        continue;
      }
      // Identification is pending, not a confirmed conflict. Revisit on resolution or abort.
      if (!busy && identifying) continue;
      this.pending.delete(entry);
      entry.cleanup();
      if (busy) {
        entry.reject(
          new AppError('DISK_READ_BUSY', '检材磁盘已达到重读取并发上限，请在任务结束后重试'),
        );
        continue;
      }
      for (const disk of disks) this.active.set(disk, (this.active.get(disk) ?? 0) + 1);
      let released = false;
      entry.grant(() => {
        if (released) return;
        released = true;
        for (const disk of disks) {
          const n = this.active.get(disk)! - 1;
          if (n) this.active.set(disk, n);
          else this.active.delete(disk);
        }
        this.drain();
      });
    }
  }
}
