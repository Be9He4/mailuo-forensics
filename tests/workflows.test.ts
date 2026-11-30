import { describe, expect, it, vi } from 'vitest';
import type { WorkflowRun } from '@contracts';
import { executeWorkflow, order, type StepDefinition } from '@modules/workflows/src/engine';

const now = () => '2026-11-30T10:00:00.000Z';
const run = (): WorkflowRun => ({
  id: 'run',
  taskId: 'task',
  caseId: 'case',
  template: 'wechat',
  target: { evidenceId: 'evidence' },
  state: 'running',
  createdAt: now(),
  steps: [],
});
const step = (
  id: string,
  dependsOn: string[],
  execute: StepDefinition<null>['execute'],
  options: Partial<StepDefinition<null>> = {},
): StepDefinition<null> => ({
  id,
  label: id,
  prerequisite: 'source',
  dependsOn,
  execute,
  ...options,
});
const ok = async () => ({ state: 'succeeded' as const });

describe('workflow DAG', () => {
  it('sorts dependencies and rejects cycles, missing nodes, and duplicate steps', () => {
    expect(
      order([step('c', ['a', 'b'], ok), step('b', ['a'], ok), step('a', [], ok)]).map((x) => x.id),
    ).toEqual(['a', 'b', 'c']);
    expect(() => order([step('a', ['b'], ok), step('b', ['a'], ok)])).toThrow();
    expect(() => order([step('a', ['missing'], ok)])).toThrow();
    expect(() => order([step('a', [], ok), step('a', [], ok)])).toThrow();
  });
  it('blocks dependents after a failure, while a runnable branch preserves partial status', async () => {
    const blocked = vi.fn(ok);
    const result = await executeWorkflow(
      run(),
      [
        step('failed', [], async () => {
          throw new Error('bad report');
        }),
        step('blocked', ['failed'], blocked),
        step('independent', [], ok),
      ],
      null,
      new AbortController().signal,
      async () => {},
      now,
    );
    expect(blocked).not.toHaveBeenCalled();
    expect(result.state).toBe('partial');
    expect(result.steps.map((s) => [s.state, s.reason])).toEqual([
      ['failed', 'bad report'],
      ['skipped', '前置步骤「failed」未成功'],
      ['succeeded', undefined],
    ]);
  });
  it('enforces prerequisites, and makes an optional skip visible without failing a complete run', async () => {
    const blocked = vi.fn(ok);
    const out = await executeWorkflow(
      run(),
      [
        step('optional', [], blocked, { optional: true, check: () => 'not needed' }),
        step('work', ['optional'], ok),
      ],
      null,
      new AbortController().signal,
      async () => {},
      now,
    );
    expect(blocked).not.toHaveBeenCalled();
    expect(out.state).toBe('succeeded');
    expect(out.steps[0]?.reason).toBe('not needed');
  });
  it('passes the abort to work and publishes a terminal state only after cleanup', async () => {
    const controller = new AbortController();
    const latter = vi.fn(ok),
      observations: WorkflowRun[] = [];
    let cleaned = false;
    let started!: () => void;
    const inFlight = new Promise<void>((resolve) => {
      started = resolve;
    });
    const pending = executeWorkflow(
      run(),
      [
        step('running', [], async (_, signal) => {
          started();
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
          cleaned = true;
          signal.throwIfAborted();
          return ok();
        }),
        step('later', ['running'], latter),
      ],
      null,
      controller.signal,
      async (value) => {
        if (value.state === 'cancelled') expect(cleaned).toBe(true);
        observations.push(structuredClone(value));
      },
      now,
    );
    await inFlight;
    controller.abort();
    expect((await pending).state).toBe('cancelled');
    expect(latter).not.toHaveBeenCalled();
    expect(observations.at(-1)?.steps.map((s) => s.state)).toEqual(['cancelled', 'cancelled']);
  });
  it('retains partial artifacts and allows only explicitly declared degraded dependencies', async () => {
    const blocked = vi.fn(ok);
    const out = await executeWorkflow(
      run(),
      [
        step('limited', [], async () => ({
          state: 'partial',
          reason: 'one unreadable',
          artifacts: [{ kind: 'db', ref: 'record' }],
        })),
        step('blocks', ['limited'], blocked),
        step('usable', ['limited'], ok, { acceptPartial: ['limited'] }),
      ],
      null,
      new AbortController().signal,
      async () => {},
      now,
    );
    expect(out.state).toBe('partial');
    expect(out.steps[0]?.artifacts).toEqual([{ kind: 'db', ref: 'record' }]);
    expect(out.steps[2]?.state).toBe('succeeded');
    expect(blocked).not.toHaveBeenCalled();
  });
});
