import { operationGroup, type GroupRequest } from './route';
import type { OperationResultMap } from '@contracts';
import type { OperationContext } from '../composition';
import { runCorrelation } from '@adapters/correlation-runner';
import { executeWorkflow } from '@modules/workflows/src/engine';
import { workflowSteps } from '../workflow-templates';
import { SynthesisService } from '@modules/timeline/src/service';
import { randomUUID } from 'node:crypto';
import { workflowLabels, type WorkflowRun, type TaskRecord } from '@contracts';
import { invariant } from '@domain/errors';

export const isWorkflowRequest = operationGroup('workflow.list', 'workflow.start');

export async function handleWorkflow(
  ctx: OperationContext,
  request: GroupRequest<typeof isWorkflowRequest>,
) {
  const {
    acquisition,
    cases,
    evidence,
    investigation,
    lifecycle,
    native,
    now,
    offlineReports,
    options,
    readSynthesis,
    requireActiveCase,
    response,
    tasks,
    wechat,
    wechatCopies,
    workflowOutput,
    workflowStore,
  } = ctx;
  let data;
  switch (request.operation) {
    case 'workflow.list':
      cases.require(request.caseId);
      data = (await workflowStore.list(
        request.caseId,
      )) satisfies OperationResultMap[typeof request.operation];
      break;
    case 'workflow.start': {
      const { input, caseId } = request;
      invariant(response.mode === 'read-only-case', 'WORKFLOW_MODE', '请在只读案件模式启动工作流');
      requireActiveCase(caseId);
      const evidenceId =
        'evidenceId' in input ? wechat.owns(input.evidenceId, caseId).id : undefined;
      if (evidenceId) tasks.assertEvidenceIdle(evidenceId);
      const release = lifecycle.enter(caseId, evidenceId, true);
      let task: TaskRecord;
      let state: TaskRecord['state'] = 'failed';
      const id = randomUUID();
      workflowStore.mark(id, true);
      try {
        task = tasks.start(
          '工作流 · ' + workflowLabels[input.template],
          async (signal, progress) => {
            await Promise.resolve();
            const run: WorkflowRun = {
              id,
              taskId: task.id,
              caseId,
              template: input.template,
              target:
                'reportId' in input
                  ? { reportId: input.reportId }
                  : { evidenceId: input.evidenceId },
              state: 'running',
              createdAt: task.startedAt,
              steps: [],
            };
            const directory = await workflowStore.artifacts(caseId, id);
            const steps = workflowSteps(caseId, input, {
              evidence,
              native,
              wechat,
              copies: wechatCopies,
              investigation,
              reader: acquisition.reader,
              offlineReports,
              synthesis: (signal) =>
                new SynthesisService({
                  correlate: runCorrelation,
                  read: (id) => readSynthesis(id, signal),
                  write: (destination, artifactId, artifact) =>
                    workflowOutput.writeSynthesis(destination, artifactId, artifact),
                  id: randomUUID,
                  now,
                }),
            });
            const result = await executeWorkflow(
              run,
              steps,
              { directory },
              signal,
              async (snapshot) => {
                await workflowStore.save(snapshot);
                options.onEvent?.('workflow.updated');
                progress(
                  String(snapshot.steps.filter((step) => step.finishedAt).length),
                  String(snapshot.steps.length),
                );
              },
              now,
            );
            state = result.state;
            return result.id;
          },
          caseId,
          true,
          evidenceId,
          { outcome: () => state },
        );
      } catch (error) {
        workflowStore.mark(id, false);
        release();
        throw error;
      }
      void tasks.completion(task.id).finally(() => {
        workflowStore.mark(id, false);
        release();
      });
      data = { runId: id, task } satisfies OperationResultMap[typeof request.operation];
      break;
    }
    default:
      request satisfies never;
  }
  return data;
}
