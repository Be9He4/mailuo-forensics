import { it, expect } from 'vitest';
import { TaskService } from '@modules/tasks/src/service';
import { AppError } from '@domain/errors';
import { iosStatus, sourceView } from '@adapters/native-ios';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import type { EvidenceRecord, IosUnlockState } from '@contracts';
const evidence: EvidenceRecord = {
  id: 'e',
  caseId: 'c',
  name: 'synthetic',
  kind: 'native',
  sourcePath: 'C:/synthetic',
  createdAt: 'now',
};
const state: IosUnlockState = {
  isIos: true,
  encrypted: true,
  locked: false,
  childAvailable: true,
  view: { kind: 'ios-unlocked', id: 'child', parentImageId: 'parent', imageId: 'child' },
};
it('uses the native successful unlock outcome over a late app cancellation without inventing byte progress', async () => {
  const tasks = new TaskService(
    () => 'task',
    () => 'now',
  );
  let finish!: (v: IosUnlockState) => void;
  const done = new Promise<IosUnlockState>((r) => (finish = r));
  const t = tasks.startUnlock(evidence, async (_id, _signal, stage) => {
    stage('派生密钥');
    return done;
  });
  expect(tasks.cancel(t.id).state).toBe('cancelling');
  finish(state);
  await tasks.close();
  const result = tasks.list()[0];
  expect(result.state).toBe('succeeded');
  expect(result.unlockResult).toEqual(state);
  expect(result.progress).toBe('0');
  expect(result.total).toBeUndefined();
  expect(result.stage).toBe('派生密钥');
  expect(tasks.cancel(t.id).state).toBe('succeeded');
});
it('keeps actual unlock cancellation distinct from a failed password', async () => {
  for (const [code, want] of [
    ['TASK_CANCELLED', 'cancelled'],
    ['IOS_UNLOCK_FAILED', 'failed'],
  ] as const) {
    const tasks = new TaskService(
      () => code,
      () => 'now',
    );
    tasks.startUnlock(evidence, async () => {
      throw new AppError(code, 'synthetic outcome');
    });
    await tasks.close();
    expect(tasks.list()[0].state).toBe(want);
    expect(tasks.list()[0].title).toBe('解锁 iOS 备份');
  }
});
it('derives iOS status from original engine metadata while distinguishing an available child from the selected view', () => {
  const session = new LovelyCarveSession('unused-protocol-fixture');
  const raw = { id: 'parent', iosBackup: { locked: true, declaredEncrypted: true } };
  const s = {
    session,
    rootImageId: 'parent',
    imageId: 'parent',
    rootOpened: raw,
    opened: raw,
    unlocked: { id: 'child', opened: { id: 'child' } },
  };
  expect(iosStatus(s)).toMatchObject({
    encrypted: true,
    locked: false,
    childAvailable: true,
    view: { kind: 'original' },
  });
  s.imageId = 'child';
  expect(sourceView(s)).toEqual(state.view);
  expect(iosStatus({ ...s, unlocked: undefined, imageId: 'parent' })).toMatchObject({
    locked: true,
    childAvailable: false,
  });
  expect(iosStatus({ ...s, rootOpened: { id: 'ordinary' } }).isIos).toBe(false);
});
