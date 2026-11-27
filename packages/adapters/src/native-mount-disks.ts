import {
  nativeMountResponses,
  type NativeMountDiskRequest,
  type NativeMountRequest,
  type NativeMountDiskResult,
} from '@contracts';
import { AppError, errorMessage, invariant } from '@domain/errors';
import type { MountPathPolicy } from '@domain/ports';
import type { LovelyCarveSession } from './lovelycarve';
import { checkedNativeReply } from './native-reply';

type Send = Pick<LovelyCarveSession, 'request'>;
const commands = {
  'disks.list': 'disks list',
  'mounts.create': 'mounts create',
  'mounts.delete': 'mounts delete',
  'mounts.list': 'mounts list',
  'mounts.share': 'mounts share',
  'mounts.unshare': 'mounts unshare',
  'mounts.pointsGet': 'mounts points get',
  'mounts.pointsList': 'mounts points list',
  'mounts.pointsCreate': 'mounts points create',
} as const;

export function requireWindowsMounts(platform = process.platform) {
  invariant(platform === 'win32', 'PLATFORM_UNSUPPORTED', '此入口仅支持 Windows。');
}

export async function runMountDisk<K extends NativeMountDiskRequest['operation']>(
  session: Send,
  operation: K,
  args: Record<string, unknown> = {},
  assertCurrent?: () => void,
) {
  const raw = await session.request(commands[operation], args, undefined, {
    assertCurrent,
    ...(operation === 'mounts.delete' && { force: true }),
  });
  return checkedNativeReply<unknown>(
    nativeMountResponses[operation],
    raw,
  ) as NativeMountDiskResult<K>;
}

/** Ownership and queued retirement belong to the same JSONL process as the mounts. */
export class NativeMountSession {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly ids = new Set<string>();
  private readonly shared = new Set<string>();
  private readonly folders = new Set<string>();
  private retirement?: Promise<void>;

  constructor(
    private readonly session: Send,
    private readonly reportCleanupFailure: (
      message: string,
    ) => void | Promise<void> = console.error,
  ) {}

  invoke(
    request: NativeMountRequest,
    imageId: string,
    assertCurrent: () => void,
    paths: MountPathPolicy,
  ): Promise<NativeMountDiskResult<NativeMountRequest['operation']>> {
    const current = () => {
      assertCurrent();
      invariant(!this.retirement, 'NATIVE_VIEW_CHANGED', '挂载所属会话正在释放');
    };
    const result = this.queue.then(async () => {
      current();
      const op = request.operation;
      let data: NativeMountDiskResult<NativeMountRequest['operation']>;
      let undo: (() => Promise<unknown>) | undefined;
      switch (op) {
        case 'mounts.create': {
          const point = request.mountPoint;
          if (/^[a-z]:[\\/]$/i.test(point)) {
            const available = await runMountDisk(this.session, 'mounts.pointsList', {}, current);
            invariant(
              available.includes(point[0]!.toUpperCase() + ':\\'),
              'MOUNT_DRIVE_UNAVAILABLE',
              '所选盘符不再可用，请重新选取。',
            );
          } else {
            invariant(
              this.folders.has(point),
              'MOUNT_POINT_UNOWNED',
              '请选择可用盘符或本会话创建的空目录',
            );
            await paths.checkFolder(point);
          }
          const row = await runMountDisk(
            this.session,
            op,
            { imageId, nodeId: request.nodeId, mountPoint: point },
            current,
          );
          this.ids.add(row.id);
          undo = () => this.remove(row.id);
          data = row;
          break;
        }
        case 'mounts.delete':
        case 'mounts.share':
        case 'mounts.unshare': {
          const id = request.mountId;
          invariant(this.ids.has(id), 'MOUNT_NOT_OWNED', '挂载不属于本检材会话或已卸载');
          if (op === 'mounts.share') {
            const wasShared = this.shared.has(id);
            // Use the native UUID-derived default unless the caller supplies an explicit name.
            data = await runMountDisk(
              this.session,
              op,
              {
                mountId: id,
                ...(request.shareName !== undefined && { shareName: request.shareName }),
              },
              current,
            );
            this.shared.add(id);
            if (!wasShared) undo = () => this.unshare(id);
          } else {
            data = await runMountDisk(this.session, op, { mountId: id }, current);
            if (op === 'mounts.delete') this.ids.delete(id);
            this.shared.delete(id);
          }
          break;
        }
        case 'mounts.list': {
          const rows = await runMountDisk(this.session, op, {}, current);
          data = rows.filter(({ id }) => this.ids.has(id));
          break;
        }
        case 'mounts.pointsGet':
        case 'mounts.pointsList':
          data = await runMountDisk(this.session, op, {}, current);
          break;
        case 'mounts.pointsCreate': {
          const root = await paths.reserveRoot(request.root, request.name);
          const folder = await runMountDisk(
            this.session,
            op,
            { root, imageId, name: request.name },
            current,
          );
          await paths.acceptFolder(root, folder);
          this.folders.add(folder);
          data = folder;
          break;
        }
      }
      try {
        current();
      } catch (error) {
        if (undo && !this.retirement) {
          try {
            await undo();
          } catch (cause) {
            await this.reportCleanupFailure('丢弃迟到挂载操作后清理失败：' + errorMessage(cause));
          }
        }
        throw error;
      }
      return data;
    });
    const checked = result.catch((error) => {
      current(); // Discard a stale native failure as well as a stale success.
      throw error;
    });
    this.queue = checked.catch(() => undefined);
    return checked;
  }

  private async remove(mountId: string) {
    // The fixed native delete first unshares and only then stops the mount.
    await runMountDisk(this.session, 'mounts.delete', { mountId });
    this.ids.delete(mountId);
    this.shared.delete(mountId);
  }

  private async unshare(mountId: string) {
    await runMountDisk(this.session, 'mounts.unshare', { mountId });
    this.shared.delete(mountId);
  }

  close(): Promise<void> {
    return (this.retirement ??= this.queue.then(async () => {
      const failures: string[] = [];
      for (const mountId of this.ids) {
        try {
          await this.remove(mountId);
        } catch (error) {
          const code = error instanceof AppError ? error.code : 'IO_ERROR';
          failures.push(mountId + '：' + code + ' · ' + errorMessage(error));
        }
      }
      if (failures.length) {
        const message = '只读挂载／SMB 清理失败：' + failures.join('；');
        await this.reportCleanupFailure(message);
        throw new AppError('MOUNT_CLEANUP_FAILED', message);
      }
    }));
  }
}
