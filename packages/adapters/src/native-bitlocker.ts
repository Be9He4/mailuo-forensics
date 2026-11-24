import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { BitlockerState, SourceView, SourceFingerprint } from '@contracts';
import { AppError, invariant } from '@domain/errors';
import type { LovelyCarveSession } from './lovelycarve';

const integer = z
  .union([z.string().regex(/^\d+$/), z.number().int().nonnegative().refine(Number.isSafeInteger)])
  .transform(String);
const image = z
  .object({
    sourceFormat: z.string().optional(),
    sectorSize: integer.optional(),
    partitions: z
      .array(
        z
          .object({
            id: z.number().int().min(0).max(255),
            kind: z.string(),
            startLba: integer,
            lengthLba: integer,
            label: z.string().nullable().optional(),
            uniqueGuid: z.unknown().optional(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();
export type BitlockerSession = {
  session: LovelyCarveSession;
  imageId: string;
  rootImageId: string;
  opened: unknown;
  selectedVolume?: string;
  derivedView?: SourceView;
  bde?: Map<number, { locked: boolean; metadata: unknown }>;
};
export function partitions(state: BitlockerSession) {
  return image.parse(state.opened).partitions ?? [];
}
export function hasBitlocker(state: BitlockerSession) {
  return partitions(state).some((p) => p.kind.toLowerCase() === 'bitlocker');
}
export function partitionView(
  state: BitlockerSession,
  evidenceId: string,
  nodeId?: string,
): SourceView | undefined {
  const partitionId =
    nodeId === undefined ? undefined : /(?:^|:)part:(\d+)(?::|$)/.exec(nodeId)?.[1];
  const key =
    nodeId === undefined
      ? state.selectedVolume
      : partitionId === undefined
        ? undefined
        : `part:${partitionId}`;
  const p = partitions(state).find((p) => `part:${p.id}` === key);
  if (!p || p.kind.toLowerCase() !== 'bitlocker' || state.bde?.get(p.id)?.locked !== false) return;
  const identity = {
    volumeKey: key!,
    startLba: p.startLba,
    lengthLba: p.lengthLba,
    sectorSize: image.parse(state.opened).sectorSize ?? '512',
    volumeGuid: String(
      (state.bde?.get(p.id)?.metadata as { volumeGuid?: string })?.volumeGuid ?? '',
    ),
  };
  return {
    kind: 'bitlocker-unlocked',
    id: createHash('sha256')
      .update(JSON.stringify([evidenceId, identity]))
      .digest('hex'),
    imageId: state.imageId,
    parentImageId: state.rootImageId,
    partition: identity,
  };
}
export async function bitlockerStatus(state: BitlockerSession): Promise<BitlockerState> {
  const all = partitions(state);
  const isBitlocker = hasBitlocker(state);
  state.bde ??= new Map();
  const rows: BitlockerState['partitions'] = [];
  for (const p of isBitlocker ? all : []) {
    const encrypted = p.kind.toLowerCase() === 'bitlocker';
    let locked = false,
      metadata: unknown;
    if (encrypted) {
      const status = z
        .object({ locked: z.boolean() })
        .passthrough()
        .parse(
          await state.session.request('bitlocker get', {
            imageId: state.imageId,
            partitionId: p.id,
          }),
        );
      locked = status.locked;
      metadata = await state.session.request('bitlocker metadata get', {
        imageId: state.imageId,
        partitionId: p.id,
      });
      state.bde.set(p.id, { locked, metadata });
    }
    let indexState: 'pending' | 'ready' | 'failed' | undefined, indexError: string | undefined;
    if (encrypted && !locked && !state.derivedView) {
      const indexes = z
        .array(
          z
            .object({
              imageId: z.string(),
              volumeKey: z.string(),
              indexed: z.boolean(),
              stale: z.boolean(),
              truncated: z.boolean(),
            })
            .passthrough(),
        )
        .parse(await state.session.request('indexes list'));
      const ready = indexes.some(
        (x) =>
          x.imageId === state.imageId &&
          x.volumeKey === `part:${p.id}` &&
          x.indexed &&
          !x.stale &&
          !x.truncated,
      );
      const tasks = z
        .array(
          z
            .object({ id: z.string(), status: z.string(), error: z.string().nullable().optional() })
            .passthrough(),
        )
        .parse(await state.session.request('tasks list'));
      const task = tasks.find((t) => t.id === `snapshot:${state.imageId}:part:${p.id}`);
      indexState = ready
        ? 'ready'
        : task && ['success', 'failed', 'cancel', 'offline'].includes(task.status)
          ? 'failed'
          : 'pending';
      indexError =
        indexState === 'failed' ? (task?.error ?? '分区索引失败，请检查文件系统完整性') : undefined;
    }
    rows.push({
      indexState,
      indexError,
      id: p.id,
      volumeKey: `part:${p.id}`,
      label: p.label ?? p.kind,
      encrypted,
      locked,
      startLba: p.startLba,
      lengthLba: p.lengthLba,
      metadata,
    });
  }
  return {
    isBitlocker,
    ...(state.derivedView ? { sessionOnly: true } : {}),
    supported: ['raw', 'vhdx'].includes(
      image.parse(state.opened).sourceFormat?.toLowerCase() ?? '',
    ),
    selectedVolume: state.selectedVolume,
    partitions: rows,
  };
}
export async function bitlockerUnlockJob(
  state: BitlockerSession,
  partitionId: number,
  recoveryPassword: string,
  taskId: string,
  expectedFingerprint: SourceFingerprint,
  signal: AbortSignal,
  stage: (s: string) => void,
) {
  if (signal.aborted) throw new AppError('TASK_CANCELLED', '解锁已取消');
  stage('派生密钥');
  const starting = state.session.request('bitlocker jobs create', {
    imageId: state.imageId,
    partitionId,
    recoveryPassword,
    taskId,
    expectedFingerprint,
  });
  recoveryPassword = '';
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
        view: z.object({ unlockResult: z.unknown().optional() }).passthrough(),
      })
      .passthrough()
      .parse(await state.session.request('tasks get', { taskId }));
    if (task.status === 'success') {
      const result = z
        .object({
          imageId: z.string(),
          partitionId: z.number(),
          status: z.object({ locked: z.literal(false) }).passthrough(),
        })
        .parse(task.view.unlockResult);
      invariant(
        result.imageId === state.imageId && result.partitionId === partitionId,
        'ENGINE_SCHEMA',
        '解锁结果分区不匹配',
      );
      return;
    }
    if (task.status === 'cancel') throw new AppError('TASK_CANCELLED', 'BitLocker 解锁已取消');
    if (['failed', 'offline'].includes(task.status))
      throw new AppError(
        task.error?.includes('SOURCE_CHANGED') ? 'SOURCE_CHANGED' : 'BITLOCKER_UNLOCK_FAILED',
        task.error ?? 'BitLocker 解锁失败',
      );
    invariant(['queued', 'running'].includes(task.status), 'ENGINE_SCHEMA', '未知解锁任务状态');
    await new Promise<void>((r) => setTimeout(r, 150));
  }
}
