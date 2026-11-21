import { z } from 'zod';
import type { IosUnlockState, SourceView } from '@contracts';
import { AppError, invariant } from '@domain/errors';
import { LovelyCarveSession } from './lovelycarve';
export type IosSession = {
  session: LovelyCarveSession;
  imageId: string;
  rootImageId: string;
  opened: unknown;
  rootOpened: unknown;
  unlocked?: { id: string; opened: unknown };
};
const info = z
  .object({
    iosBackup: z
      .object({ locked: z.boolean(), declaredEncrypted: z.boolean() })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();
export function sourceView(state: IosSession): SourceView {
  return {
    kind: state.imageId === state.rootImageId ? 'original' : 'ios-unlocked',
    id: state.imageId,
    parentImageId: state.rootImageId,
    imageId: state.imageId,
  };
}
export function iosStatus(state: IosSession): IosUnlockState {
  const parsed = info.parse(state.rootOpened).iosBackup;
  return {
    isIos: parsed != null,
    encrypted: parsed?.declaredEncrypted ?? false,
    locked: !!parsed?.locked && !state.unlocked,
    childAvailable: !!state.unlocked,
    view: sourceView(state),
    metadata: parsed,
  };
}
export async function iosUnlockJob(
  state: IosSession,
  viewId: string,
  password: string,
  taskId: string,
  expectedIdentity: { path: string; device: string; fileId: string },
  signal: AbortSignal,
  stage: (value: string) => void,
) {
  if (signal.aborted) throw new AppError('TASK_CANCELLED', '解锁已取消');
  stage('派生密钥／读取清单');
  const starting = state.session.request('ios-backups jobs create', {
    imageId: state.rootImageId,
    viewId,
    password,
    taskId,
    expectedIdentity,
  });
  password = '';
  await starting;
  let sent = false;
  for (;;) {
    if (signal.aborted && !sent) {
      stage('正在取消，等待原生确认');
      await state.session.request('tasks cancel', { taskId });
      sent = true;
    }
    const task = z
      .object({
        status: z.string(),
        error: z.string().nullable().optional(),
        view: z
          .object({
            unlockResult: z
              .object({
                parentImageId: z.string(),
                image: z
                  .object({
                    id: z.string(),
                    iosBackup: z.object({ locked: z.literal(false) }).passthrough(),
                  })
                  .passthrough(),
              })
              .optional(),
          })
          .passthrough(),
      })
      .passthrough()
      .parse(await state.session.request('tasks get', { taskId }));
    if (task.status === 'success') {
      const result = task.view.unlockResult;
      invariant(
        result && result.parentImageId === state.rootImageId && result.image.id === viewId,
        'ENGINE_SCHEMA',
        '解锁结果缺少正确的父子视图身份',
      );
      return result.image;
    }
    if (task.status === 'cancel') throw new AppError('TASK_CANCELLED', 'iOS 解锁已取消');
    if (task.status === 'failed' || task.status === 'offline')
      throw new AppError(
        task.error?.includes('SOURCE_CHANGED') ? 'SOURCE_CHANGED' : 'IOS_UNLOCK_FAILED',
        task.error ?? 'iOS 解锁失败或中断',
      );
    invariant(['queued', 'running'].includes(task.status), 'ENGINE_SCHEMA', '未知解锁任务状态');
    await new Promise<void>((r) => setTimeout(r, 150));
  }
}
