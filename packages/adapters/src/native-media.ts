import { randomUUID } from 'node:crypto';
import { lstat, realpath, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { z } from 'zod';
import { nativeMediaLease, type NativeMediaLease } from '@contracts';
import { AppError, invariant } from '@domain/errors';
import type { LovelyCarveSession } from './lovelycarve';
import { checkedNativeReply as checked } from './native-reply';

type Copy = { path: string; device: bigint; inode: bigint; size: bigint };
type Lease = { evidenceId: string; session: LovelyCarveSession; copy: Copy };

/** CLI leases pin a cached copy, but the CLI doesn't delete it on release. */
export class NativeMediaLeases {
  private readonly leases = new Map<string, Lease>();
  private readonly queues = new WeakMap<LovelyCarveSession, Promise<unknown>>();
  private serialize<T>(session: LovelyCarveSession, action: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(session) ?? Promise.resolve()).then(action);
    this.queues.set(
      session,
      next.catch(() => undefined),
    );
    return next;
  }

  create(
    evidenceId: string,
    session: LovelyCarveSession,
    expectedSize: string,
    create: (taskId: string) => Promise<unknown>,
    assertCurrent: () => void,
  ): Promise<NativeMediaLease> {
    return this.serialize(session, async () => {
      assertCurrent();
      const root = session.mediaScratchRoot;
      invariant(root, 'MEDIA_SCRATCH_UNAVAILABLE', '此引擎会话没有受控媒体临时目录');
      const taskId = randomUUID();
      let copy: Copy | undefined;
      let created = false;
      try {
        const raw = await create(taskId);
        created = true;
        const path = checked(z.string().min(1), raw);
        copy = await checkedCopy(root, path);
        invariant(
          copy.size === BigInt(expectedSize),
          'MEDIA_SHORT_READ',
          '原生媒体副本大小与文件记录不一致',
        );
        assertCurrent();
        const receipt = nativeMediaLease.parse({
          leaseId: taskId,
          path,
          size: copy.size.toString(),
        });
        this.leases.set(taskId, { evidenceId, session, copy });
        return receipt;
      } catch (error) {
        if (created) {
          try {
            await this.releaseCopy(session, taskId, copy);
          } catch (cleanup) {
            throw new AppError(
              'MEDIA_CLEANUP',
              `${String(error)}；临时副本清理失败：${String(cleanup)}`,
            );
          }
        }
        throw error;
      }
    });
  }

  async release(evidenceId: string, leaseId: string) {
    const lease = this.leases.get(leaseId);
    invariant(
      lease?.evidenceId === evidenceId,
      'MEDIA_LEASE_NOT_FOUND',
      '该检材没有此活动原生媒体租约',
    );
    return this.serialize(lease.session, async () => {
      invariant(this.leases.get(leaseId) === lease, 'MEDIA_LEASE_NOT_FOUND', '原生媒体租约已释放');
      await this.releaseCopy(lease.session, leaseId, lease.copy);
      this.leases.delete(leaseId);
      return null;
    });
  }

  forget(session: LovelyCarveSession) {
    for (const [id, lease] of this.leases) if (lease.session === session) this.leases.delete(id);
  }

  private async releaseCopy(session: LovelyCarveSession, leaseId: string, copy?: Copy) {
    checked(z.null(), await session.request('files media release', { taskId: leaseId }));
    if (
      !copy ||
      [...this.leases].some(([id, lease]) => id !== leaseId && lease.copy.path === copy.path)
    )
      return;
    const stat = await lstat(copy.path, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!stat) return;
    invariant(
      stat.isFile() && stat.dev === copy.device && stat.ino === copy.inode,
      'MEDIA_COPY_CHANGED',
      '原生媒体临时文件身份已变化，请释放检材会话以清理临时目录',
    );
    const root = session.mediaScratchRoot;
    invariant(root, 'MEDIA_SCRATCH_UNAVAILABLE', '此引擎会话没有受控媒体临时目录');
    await checkedCopy(root, copy.path);
    await unlink(copy.path);
  }
}

async function checkedCopy(root: string, path: string): Promise<Copy> {
  const parent = dirname(path);
  const runId = relative(root, parent);
  invariant(
    isAbsolute(path) &&
      z.uuid().safeParse(runId).success &&
      path === join(root, runId, basename(path)) &&
      relative(root, await realpath(path)) === join(runId, basename(path)),
    'MEDIA_SCRATCH_PATH',
    '原生媒体临时文件不在此会话的受控目录内',
  );
  const stat = await lstat(path, { bigint: true });
  invariant(
    stat.isFile() && stat.nlink === 1n,
    'MEDIA_SCRATCH_PATH',
    '原生媒体路径不是独立普通文件',
  );
  return { path, device: stat.dev, inode: stat.ino, size: stat.size };
}
