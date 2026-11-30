import type { WorkflowArtifact, WorkflowOutcome, WorkflowRun, WorkflowStep } from '@contracts';
import { AppError, errorMessage } from '@domain/errors';

export type StepResult = {
  state: WorkflowOutcome;
  reason?: string;
  artifacts?: WorkflowArtifact[];
};
export type StepDefinition<C> = Pick<
  WorkflowStep,
  'id' | 'label' | 'dependsOn' | 'prerequisite' | 'optional' | 'acceptPartial' | 'afterTerminal'
> & {
  check?: (context: C) => string | undefined;
  execute: (context: C, signal: AbortSignal) => Promise<StepResult>;
};
export function order<C>(definitions: readonly StepDefinition<C>[]) {
  const byId = new Map(definitions.map((step) => [step.id, step]));
  const ordered: StepDefinition<C>[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();
  function visit(id: string) {
    if (visited.has(id)) return;
    const node = byId.get(id);
    if (!node || visiting.has(id)) throw new AppError('WORKFLOW_GRAPH', '步骤缺失或存在循环依赖');
    if (
      [...(node.acceptPartial ?? []), ...(node.afterTerminal ?? [])].some(
        (dependency) => !node.dependsOn.includes(dependency),
      )
    )
      throw new AppError('WORKFLOW_GRAPH', '降级依赖必须列于步骤依赖');
    visiting.add(id);
    node.dependsOn.forEach(visit);
    visiting.delete(id);
    visited.add(id);
    ordered.push(node);
  }
  if (!byId.size || byId.size !== definitions.length)
    throw new AppError('WORKFLOW_GRAPH', '步骤为空或标识重复');
  byId.forEach((_, id) => visit(id));
  return ordered;
}

export function summarize(steps: WorkflowStep[]): Exclude<WorkflowOutcome, 'skipped'> {
  if (steps.some((step) => step.state === 'cancelled')) return 'cancelled';
  if (steps.some((step) => step.state === 'partial')) return 'partial';
  const completed = steps.some((step) => step.state === 'succeeded');
  if (steps.some((step) => step.state === 'failed' || (step.state === 'skipped' && !step.optional)))
    return completed ? 'partial' : 'failed';
  return completed ? 'succeeded' : 'failed';
}

export function interruptWorkflow(run: WorkflowRun, now: string) {
  for (const step of run.steps) {
    if (step.state !== 'running' && step.state !== 'queued') continue;
    step.state = step.state === 'running' ? 'failed' : 'skipped';
    step.reason = '上次运行中断；请重新启动，不自动续跑';
    step.finishedAt = now;
  }
  run.state = summarize(run.steps);
  run.finishedAt = now;
  return run;
}

export async function executeWorkflow<C>(
  run: WorkflowRun,
  definitions: readonly StepDefinition<C>[],
  context: C,
  signal: AbortSignal,
  publish: (run: WorkflowRun) => Promise<void>,
  now: () => string,
) {
  const ordered = order(definitions);
  run.steps = ordered.map(
    ({ id, label, dependsOn, prerequisite, optional, acceptPartial, afterTerminal }) => ({
      id,
      label,
      dependsOn,
      prerequisite,
      optional,
      acceptPartial,
      afterTerminal,
      state: 'queued',
      artifacts: [],
    }),
  );
  await publish(run);
  for (const [i, step] of run.steps.entries()) {
    const definition = ordered[i]!;
    const blocked = step.dependsOn.find((id) => {
      const dep = run.steps.find((it) => it.id === id)!;
      return (
        !step.afterTerminal?.includes(id) &&
        dep.state !== 'succeeded' &&
        !(dep.state === 'partial' && step.acceptPartial?.includes(id)) &&
        !(dep.state === 'skipped' && dep.optional)
      );
    });
    if (signal.aborted) {
      step.state = 'cancelled';
      step.reason = '运行已取消，未开始';
    } else if (blocked) {
      step.state = 'skipped';
      step.reason = `前置步骤「${run.steps.find((it) => it.id === blocked)?.label}」未成功`;
    } else {
      step.state = 'running';
      step.startedAt = now();
      await publish(run);
      try {
        signal.throwIfAborted();
        const reason = definition.check?.(context);
        const result = reason
          ? { state: 'skipped' as const, reason }
          : await definition.execute(context, signal);
        step.state = result.state;
        step.reason = result.reason;
        step.artifacts = result.artifacts ?? [];
      } catch (error) {
        step.state = signal.aborted ? 'cancelled' : 'failed';
        step.reason = signal.aborted ? '已停止并清理在途操作' : errorMessage(error);
      }
    }
    step.finishedAt = now();
    await publish(run);
  }
  run.state = summarize(run.steps);
  run.finishedAt = now();
  await publish(run);
  return run;
}
