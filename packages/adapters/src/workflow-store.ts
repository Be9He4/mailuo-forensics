import { join } from 'node:path';
import { z } from 'zod';
import { workflowTemplate, type EvidenceRecord, type WorkflowRun } from '@contracts';
import { checkedOutputPath } from './output-path';
import { invariant } from '@domain/errors';
import { privateDirectory, publishDerived, readDerived, uuids } from './workflow-files';

const date = z.iso.datetime();
const step = z.strictObject({
  id: z.string(),
  label: z.string(),
  dependsOn: z.array(z.string()),
  prerequisite: z.string(),
  optional: z.boolean().optional(),
  acceptPartial: z.array(z.string()).optional(),
  afterTerminal: z.array(z.string()).optional(),
  state: z.enum(['queued', 'running', 'succeeded', 'partial', 'failed', 'skipped', 'cancelled']),
  reason: z.string().optional(),
  artifacts: z.array(z.strictObject({ kind: z.string(), ref: z.string() })),
  startedAt: date.optional(),
  finishedAt: date.optional(),
});
const runSchema = z.strictObject({
  id: z.uuid(),
  caseId: z.uuid(),
  taskId: z.uuid(),
  template: workflowTemplate,
  target: z.union([
    z.strictObject({ evidenceId: z.uuid() }),
    z.strictObject({ reportId: z.uuid() }),
  ]),
  state: z.enum(['running', 'succeeded', 'partial', 'failed', 'cancelled']),
  createdAt: date,
  finishedAt: date.optional(),
  steps: z.array(step),
});
export class WorkflowStore {
  private active = new Set<string>();
  constructor(
    private root: string,
    private now: () => string,
    private sources: () => EvidenceRecord[],
    private interrupt: (run: WorkflowRun, now: string) => WorkflowRun,
  ) {}
  async directory(caseId: string) {
    await checkedOutputPath(join(this.root, 'workflows'), this.sources());
    return privateDirectory(this.root, 'workflows', caseId);
  }
  async artifacts(caseId: string, id: string) {
    const parent = await this.directory(caseId);
    await checkedOutputPath(join(parent, id), this.sources());
    return privateDirectory(parent, id);
  }
  async save(run: WorkflowRun) {
    await publishDerived(await this.directory(run.caseId), run.id + '.json', runSchema.parse(run));
  }
  mark(id: string, active: boolean) {
    if (active) this.active.add(id);
    else this.active.delete(id);
  }
  async list(caseId: string) {
    const dir = await this.directory(caseId);
    const runs = await Promise.all(
      (await uuids(dir, '.json')).map(async (name) => {
        const record = runSchema.parse(await readDerived(join(dir, name)));
        invariant(
          record.caseId === caseId && name === record.id + '.json',
          'WORKFLOW_SOURCE',
          '工作流记录与案件不匹配',
        );
        if (record.state === 'running' && !this.active.has(record.id)) {
          this.interrupt(record, this.now());
          await this.save(record);
        }
        return record;
      }),
    );
    return runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}
