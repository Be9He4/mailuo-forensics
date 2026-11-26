import { TaskService } from '../packages/modules/tasks/src/service';
import { it, expect } from 'vitest';
import { CollectionService } from '../packages/modules/acquisition/src/collection';
import type { CollectionRepository, CollectorPort } from '@domain/ports';
import type { CollectionJob } from '@contracts';
import { requestSchema } from '@contracts';
function fixture(mode = 'ok', cancelDuringExecution?: () => void) {
  const rows = new Map<string, CollectionJob>();
  const repo = {
    getCase: (id: string) => (id === 'case' ? { id } : undefined),
    saveCollectionJob: (j: CollectionJob) => rows.set(j.id, structuredClone(j)),
    getCollectionJob: (c: string, id: string) =>
      rows.get(id)?.caseId === c ? rows.get(id) : undefined,
  } as unknown as CollectionRepository;
  let calls = 0;
  let imports = 0;
  const port: CollectorPort = {
    execute: async (job, signal, publish) => {
      calls++;
      if (mode === 'throw') throw new Error('controlled startup error');
      if (mode === 'unverified-worker') job.worker = { protocolVersion: '1.0.0' };
      job.exitCode = mode === 'nonzero' ? 1 : 0;
      publish(job);
      cancelDuringExecution?.();
      return {
        reportPath: 'synthetic',
        ...(mode === 'bundle' ? { bundlePath: 'synthetic-bundle' } : {}),
      };
    },
    logs: async () => ({ text: 'synthetic', nextOffset: '9', size: '9' }),
  };
  const reports = {
    import: async () => {
      imports++;
      if (mode === 'missing')
        throw Object.assign(new Error('collector output missing'), { code: 'ENOENT' });
      if (mode === 'invalid') throw new Error('invalid JSON');
      return { id: 'report' };
    },
  };
  const bundles = {
    create: () => ({ id: 'bundle' }),
    run: async () => ({ state: 'complete', reportId: 'report' }),
  };
  let n = 0;
  const service = new CollectionService(
    repo,
    port,
    reports as any,
    bundles as any,
    () => String(++n),
    () => new Date().toISOString(),
  );
  return { service, rows, calls: () => calls, imports: () => imports };
}
it('binds cases, permits only one collector and does not retry on failed startup', async () => {
  const f = fixture('throw');
  expect(() => f.service.create('other', 1, false, false)).toThrow();
  const j = f.service.create('case', 1, false, false);
  expect(() => f.service.create('case', 1, false, false)).toThrow();
  expect((await f.service.run(j, new AbortController().signal, () => {})).state).toBe('failed');
  expect(f.calls()).toBe(1);
  expect(f.service.create('case', 1, false, false)).toBeTruthy();
  expect(() => f.service.get('other', j.id)).toThrow();
});
it('requires valid report and separates nonzero exit from retained valid JSON', async () => {
  for (const [mode, state] of [
    ['ok', 'succeeded'],
    ['nonzero', 'partial'],
    ['invalid', 'failed'],
  ]) {
    const f = fixture(mode);
    const j = f.service.create('case', 1, false, false);
    expect((await f.service.run(j, new AbortController().signal, () => {})).state).toBe(state);
    expect(f.rows.get(j.id)?.finishedAt).toBeTruthy();
  }
});
it('retains bundle association and does not import a cancelled collector output', async () => {
  const f = fixture('bundle');
  const j = f.service.create('case', 1, true, false);
  const result = await f.service.run(j, new AbortController().signal, () => {});
  expect(result).toMatchObject({ state: 'succeeded', reportId: 'report', bundleId: 'bundle' });
  const next = f.service.create('case', 1, false, false);
  const c = new AbortController();
  c.abort();
  expect(await f.service.run(next, c.signal, () => {})).toMatchObject({ state: 'cancelled' });
});
it('persists an explicit failure when the collector exits zero without a report', async () => {
  const f = fixture('missing');
  const job = f.service.create('case', 1, false, false);
  await f.service.run(job, new AbortController().signal, () => {});
  expect(f.rows.get(job.id)).toMatchObject({ state: 'failed', exitCode: 0 });
  expect(f.rows.get(job.id)?.issues).toEqual(['独立 JSON：collector output missing']);
  expect(f.rows.get(job.id)?.reportId).toBeUndefined();
});
it('persists an in-flight cancellation and skips importing the returned output', async () => {
  const controller = new AbortController();
  const f = fixture('ok', () => controller.abort());
  const job = f.service.create('case', 1, false, false);
  await f.service.run(job, controller.signal, () => {});
  expect(f.rows.get(job.id)?.state).toBe('cancelled');
  expect(f.rows.get(job.id)?.finishedAt).toBeTruthy();
  expect(f.rows.get(job.id)?.reportId).toBeUndefined();
  expect(f.imports()).toBe(0);
});
it('close waits for cancellation of its registered collector task', async () => {
  const tasks = new TaskService(
    () => 'owned',
    () => new Date().toISOString(),
  );
  const f = fixture(),
    job = f.service.create('case', 1, false, false);
  let stopped = false;
  tasks.startCollection(job, async (signal) => {
    await new Promise<void>((done) =>
      signal.addEventListener(
        'abort',
        () => {
          stopped = true;
          done();
        },
        { once: true },
      ),
    );
    return { ...job, state: 'cancelled' };
  });
  await tasks.close();
  expect(stopped).toBe(true);
  expect(tasks.list()[0].state).toBe('cancelled');
});
it('limits collect options and log requests through public contracts', () => {
  const base = { operation: 'acquisition.collect', caseId: '00000000-0000-0000-0000-000000000000' };
  expect(requestSchema.parse(base)).toMatchObject({ days: 1, attachments: false, evtx: false });
  expect(requestSchema.safeParse({ ...base, evtx: true }).success).toBe(false);
  expect(requestSchema.safeParse({ ...base, days: 0 }).success).toBe(false);
  expect(requestSchema.safeParse({ ...base, days: 4294967296 }).success).toBe(false);
});

it('never falls back to a legacy report path for a worker without an authoritative snapshot', async () => {
  const f = fixture('unverified-worker');
  const job = f.service.create('case', 1, false, false);
  const states: string[] = [];
  await f.service.run(job, new AbortController().signal, (update) => states.push(update.state));
  expect(states).not.toContain('importing');
  expect(f.rows.get(job.id)).toMatchObject({
    state: 'failed',
    worker: { failureCode: 'WI_WORKER_REPORT' },
  });
  expect(f.imports()).toBe(0);
});
