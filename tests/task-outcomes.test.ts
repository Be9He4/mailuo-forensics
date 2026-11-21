import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { TaskService } from '../packages/modules/tasks/src/service';
import type { CollectionJob, BundleRecord } from '@contracts';
it('preserves collection partial/interrupted/unknown terminal outcomes and source state', async () => {
  for (const state of [
    'succeeded',
    'partial',
    'interrupted',
    'failed',
    'cancelled',
    'future-state',
  ]) {
    const tasks = new TaskService(randomUUID, () => new Date().toISOString());
    const job = {
      id: randomUUID(),
      caseId: randomUUID(),
      state: 'running',
      startedAt: '2026-10-30T00:00:00Z',
    } as CollectionJob;
    tasks.startCollection(
      job,
      async () =>
        ({
          ...job,
          state,
          reportId: 'retained-report',
          issues: ['explicit coverage gap'],
        }) as CollectionJob,
    );
    while (tasks.list()[0].state === 'running') await new Promise((r) => setTimeout(r, 0));
    expect(tasks.list()[0]).toMatchObject({
      state: state === 'future-state' ? 'unknown' : state,
      sourceState: state,
      result: '报告已保留；覆盖以原报告为准',
      error: 'explicit coverage gap',
    });
  }
});
it('does not collapse retained partial bundles and interrupted imports into failed', async () => {
  for (const state of [
    'complete',
    'partial',
    'interrupted',
    'failed',
    'cancelled',
    'future-state',
  ]) {
    const tasks = new TaskService(randomUUID, () => new Date().toISOString());
    tasks.startBundle(
      randomUUID(),
      randomUUID(),
      async () =>
        ({ state, reportId: 'retained-report', issues: ['attachment missing'] }) as BundleRecord,
    );
    while (tasks.list()[0].state === 'running') await new Promise((r) => setTimeout(r, 0));
    expect(tasks.list()[0]).toMatchObject({
      state: state === 'complete' ? 'succeeded' : state === 'future-state' ? 'unknown' : state,
      sourceState: state,
    });
    if (state !== 'complete') expect(tasks.list()[0].error).toBe('attachment missing');
  }
});
