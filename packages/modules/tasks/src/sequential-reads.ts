import { AppError } from '@domain/errors';

export class SequentialReads {
  private readonly active = new Map<string | undefined, number>();

  constructor(
    private readonly identify: (path: string) => Promise<string | undefined>,
    private readonly limit: number,
  ) {}

  async acquire(path: string): Promise<() => void> {
    return this.acquireDisk(await this.identify(path));
  }

  async acquireSources(paths: string[]): Promise<() => void> {
    const disks = new Set(await Promise.all(paths.map(this.identify)));
    // An unidentified device conflicts with all other work. Reserve one global
    // slot for this operation rather than conflicting with its own members.
    const releases: (() => void)[] = [];
    try {
      for (const disk of disks.has(undefined) ? [undefined] : disks)
        releases.push(this.acquireDisk(disk));
      return () => releases.forEach((release) => release());
    } catch (error) {
      releases.forEach((release) => release());
      throw error;
    }
  }

  private acquireDisk(disk: string | undefined): () => void {
    const count = this.active.get(disk) ?? 0;
    const competing =
      disk === undefined
        ? [...this.active.values()].reduce((sum, value) => sum + value, 0)
        : count + (this.active.get(undefined) ?? 0);
    if (competing >= this.limit)
      throw new AppError(
        'DISK_READ_BUSY',
        disk === undefined
          ? '无法识别检材磁盘，已有重读取任务占用可用并发，请在任务结束后重试'
          : '检材磁盘已达到重读取并发上限，请在任务结束后重试',
      );

    this.active.set(disk, count + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const remaining = (this.active.get(disk) ?? 0) - 1;
      if (remaining > 0) this.active.set(disk, remaining);
      else this.active.delete(disk);
    };
  }
}
