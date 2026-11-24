import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { CaseLifecycleService } from '../packages/modules/cases/src/lifecycle';
import { TaskService } from '../packages/modules/tasks/src/service';
import type { NativeEvidencePort } from '@domain/ports';
import type { EvidenceRecord } from '@contracts';
function setup(fail = false) {
  const a = randomUUID(),
    b = randomUUID(),
    e = { id: randomUUID(), caseId: a, kind: 'native' } as EvidenceRecord,
    tasks = new TaskService(randomUUID, () => new Date().toISOString());
  let releases = 0,
    previews = 0,
    invalidations = 0;
  const native = {
    release: async () => {},
    closeCase: async () => {
      releases++;
      if (fail) {
        fail = false;
        throw new Error('controlled close failure');
      }
    },
  } as unknown as NativeEvidencePort;
  const life = new CaseLifecycleService(
    (id) => {
      if (![a, b].some((value) => value === id)) throw new Error('case absent');
    },
    () => [e],
    native,
    tasks,
    async () => {
      previews++;
    },
    () => {
      invalidations++;
    },
  );
  return { a, b, e, tasks, life, counts: () => ({ releases, previews, invalidations }) };
}
async function done(f: ReturnType<typeof setup>, id: string) {
  while (['running', 'cancelling'].includes(f.tasks.list().find((t) => t.id === id)!.state))
    await new Promise((r) => setTimeout(r, 0));
  return f.tasks.list().find((t) => t.id === id)!;
}
it('blocks admission, drains late registered tasks, excludes itself and leaves another case running', async () => {
  const f = setup(),
    leave = f.life.enter(f.a, f.e.id);
  let finishOther!: (s: string) => void;
  const other = f.tasks.start('other', () => new Promise((r) => (finishOther = r)), f.b);
  const close = f.life.close(f.a);
  expect(() => f.life.enter(f.a)).toThrow('closing');
  expect(() => f.tasks.cancel(close.id)).toThrow('当前任务不支持取消');
  await Promise.resolve();
  const late = f.tasks.start(
    'admitted',
    (signal) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      ),
    f.a,
    false,
    f.e.id,
  );
  leave();
  expect((await done(f, close.id)).state).toBe('succeeded');
  expect(f.tasks.list().find((t) => t.id === late.id)?.state).toBe('cancelled');
  expect(f.tasks.list().find((t) => t.id === other.id)?.state).toBe('running');
  expect((await f.life.runtime(f.a)).state).toBe('closed');
  expect(f.life.close(f.a).id).toBe(close.id);
  expect(f.life.open(f.a).state).toBe('open');
  finishOther('ok');
  await f.tasks.close();
});
it('keeps per-resource failure visible, refuses reopening and retries cleanup', async () => {
  const f = setup(true),
    close = f.life.close(f.a);
  expect((await done(f, close.id)).state).toBe('partial');
  expect(
    (await f.life.runtime(f.a)).resources.some((r) => r.error === 'controlled close failure'),
  ).toBe(true);
  expect(() => f.life.open(f.a)).toThrow();
  expect(() => f.life.enter(f.a)).toThrow();
  expect((await done(f, f.life.close(f.a).id)).state).toBe('succeeded');
  expect(f.counts().releases).toBe(2);
});
it('separates evidence ownership, exclusive operations and committed terminal results', async () => {
  const f = setup();
  await expect(f.life.nativeOpen(f.b, f.e.id)).rejects.toThrow('不属于');
  const leave = f.life.enter(f.a, f.e.id, true);
  expect(() => f.life.enter(f.a, f.e.id)).toThrow('正在执行');
  leave();
  let finish!: (s: string) => void;
  const task = f.tasks.start('committed', () => new Promise((r) => (finish = r)), f.a, true);
  const close = f.life.close(f.a);
  await Promise.resolve();
  finish('committed result');
  expect((await done(f, close.id)).state).toBe('succeeded');
  expect(f.tasks.list().find((t) => t.id === task.id)).toMatchObject({
    state: 'succeeded',
    result: 'committed result',
  });
});
