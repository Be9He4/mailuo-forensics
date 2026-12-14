import { expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useWorkspace } from '../apps/desktop/src/stores/workspace';
import type { AppRequest } from '@contracts';

const call = vi.hoisted(() => vi.fn());
vi.mock('../apps/desktop/src/lib/bridge', () => ({ invoke: call }));
it('loads static data once, ignores late selections and keeps progress polling independent of the catalog', async () => {
  setActivePinia(createPinia());
  const state = useWorkspace();
  let unblock!: () => void;
  let updated = false;
  const page = (caseId: string) => ({
    evidence: [{ caseId, id: caseId + '-source' }],
    acquisitions: [],
  });
  call.mockImplementation(async (r: AppRequest) => {
    switch (r.operation) {
      case 'workspace.bootstrap':
        return { capabilities: [], baseline: {} };
      case 'workspace.cases':
        return { cases: ['A', 'B', 'C'].map((id) => ({ id })), counts: { A: 1, B: 1, C: 1 } };
      case 'workspace.caseData':
        if (r.caseId === 'B')
          await new Promise<void>((done) => {
            unblock = done;
          });
        return page(r.caseId);
      case 'tasks.list':
        return [
          {
            id: 'job',
            caseId: 'C',
            bundleId: 'job',
            state: updated ? 'succeeded' : 'running',
            ...(updated ? { finishedAt: 'now' } : {}),
          },
        ];
      default:
        throw new Error('unexpected read: ' + r.operation);
    }
  });
  await state.refresh();
  expect(state.activeCaseId).toBe('A');
  const slow = state.selectCase('B');
  await state.selectCase('C');
  unblock();
  expect(await slow).toBe(false);
  expect(state.activeCaseId).toBe('C');
  expect(state.evidence.map((e) => e.id)).toEqual(['C-source']);
  expect(call.mock.calls.filter(([r]) => r.operation === 'workspace.bootstrap')).toHaveLength(1);
  call.mockClear();
  await Promise.all([state.refreshTasks(), state.refreshTasks(), state.refreshTasks()]);
  expect(call.mock.calls.map(([r]) => r.operation)).toEqual(['tasks.list', 'tasks.list']);
  updated = true;
  call.mockClear();
  await state.refreshTasks();
  await state.refreshTasks();
  expect(call.mock.calls.map(([r]) => r.operation)).toEqual([
    'tasks.list',
    'workspace.caseData',
    'tasks.list',
  ]);
  expect(call.mock.calls[1][0].caseId).toBe('C');
});
