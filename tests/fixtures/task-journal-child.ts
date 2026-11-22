import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { TaskService } from '@modules/tasks/src/service';
import { randomUUID } from 'node:crypto';

const repository = new SqliteWorkspaceRepository(process.argv[2]);
const now = () => new Date().toISOString();
const tasks = new TaskService(randomUUID, now, [], 200, {
  port: repository.taskJournal,
  ownerPid: process.pid,
});
const pending = () => new Promise<never>(() => {});
const ids = [
  ...(['directory-export', 'batch-hash', 'batch-export'] as const).map((kind) =>
    tasks.startBatch(kind, process.argv[3], kind, 0, pending, kind),
  ),
  ...(['file-hash', 'file-export'] as const).map((kind) =>
    tasks.startFile(kind, process.argv[3], kind, pending, kind),
  ),
  ...(['recovery-scan', 'recovery-export', 'delivery-export'] as const).map((kind) =>
    tasks.start(kind, pending, process.argv[3], true, undefined, { journalKind: kind }),
  ),
].map(({ id }) => id);
const legacyEvidence = '655f9744-3980-47ac-a74d-09a9b40448d4';
repository.insertEvidence({
  id: legacyEvidence,
  caseId: process.argv[3],
  name: 'Legacy synthetic hash',
  sourcePath: 'synthetic.img',
  kind: 'native',
  createdAt: now(),
});
for (const id of [ids[3], 'old-hash-only']) {
  repository.beginEvidenceHash({
    id,
    caseId: process.argv[3],
    evidenceId: legacyEvidence,
    mode: 'evidence-hash',
    scope: 'source-file',
    startedAt: now(),
    finishedAt: '',
    sourcePath: 'synthetic.img',
    baseline: null,
    result: { state: 'failed', algorithm: 'SHA-256' },
  });
}
process.send?.(ids);
setInterval(() => {}, 1000);
