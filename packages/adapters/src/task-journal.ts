import type { DatabaseSync } from 'node:sqlite';
import type { PersistedTaskRun } from '@contracts';
import type { TaskJournalPort } from '@domain/ports';
import { AppError } from '@domain/errors';

export const taskRunTables = `
  CREATE TABLE task_runs (
    id TEXT PRIMARY KEY NOT NULL,
    caseId TEXT NOT NULL REFERENCES cases(id),
    ownerPid INTEGER NOT NULL CHECK(ownerPid BETWEEN 1 AND 2147483647),
    state TEXT NOT NULL CHECK(state IN ('running','cancelling','succeeded','partial','interrupted','unknown','failed','cancelled')),
    finishedAt TEXT,
    record TEXT NOT NULL,
    CHECK((state IN ('running','cancelling')) = (finishedAt IS NULL))
  );
  CREATE INDEX task_runs_state_time ON task_runs(state,finishedAt DESC,id DESC);
`;

function exited(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

// The repository owns the shared SQLite connection and its migration.
export class SqliteTaskJournal implements TaskJournalPort {
  constructor(private readonly db: DatabaseSync) {}

  begin(run: PersistedTaskRun): void {
    if (run.state !== 'running' || run.finishedAt !== undefined)
      throw new AppError('TASK_JOURNAL_STATE', '只能登记尚未结束的任务');
    this.db
      .prepare('INSERT INTO task_runs VALUES(?,?,?,?,NULL,?)')
      .run(run.id, run.caseId, run.ownerPid, run.state, JSON.stringify(run));
  }

  update(run: PersistedTaskRun): void {
    if (!['running', 'cancelling'].includes(run.state) || run.finishedAt !== undefined)
      throw new AppError('TASK_JOURNAL_STATE', '只能更新运行中的任务');
    this.writeActive(run);
  }

  finish(run: PersistedTaskRun): void {
    if (['running', 'cancelling'].includes(run.state) || !run.finishedAt)
      throw new AppError('TASK_JOURNAL_STATE', '只能提交带结束时间的任务终态');
    this.writeActive(run);
  }

  private writeActive(run: PersistedTaskRun): void {
    const result = this.db
      .prepare(
        `
      UPDATE task_runs SET state=?,finishedAt=?,record=?
      WHERE id=? AND caseId=? AND ownerPid=? AND state IN ('running','cancelling')
    `,
      )
      .run(
        run.state,
        run.finishedAt ?? null,
        JSON.stringify(run),
        run.id,
        run.caseId,
        run.ownerPid,
      );
    if (result.changes !== 1)
      throw new AppError('TASK_JOURNAL_STATE', '任务未登记、归属不符或已提交终态');
  }

  reconcile(now: string): void {
    // The scan and all transitions share one write transaction; another
    // workspace process cannot race reconciliation with task completion.
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const rows = this.db
        .prepare(
          "SELECT id, ownerPid, caseId, state, record FROM task_runs WHERE state IN ('running','cancelling')",
        )
        .all();
      const dead = new Map<number, boolean>();
      for (const row of rows) {
        const pid = Number(row.ownerPid);
        if (!dead.has(pid)) dead.set(pid, exited(pid));
        if (!dead.get(pid)) continue;
        const run = JSON.parse(String(row.record)) as PersistedTaskRun;
        if (
          run.id !== row.id ||
          run.caseId !== row.caseId ||
          run.ownerPid !== pid ||
          run.state !== row.state
        )
          throw new AppError('TASK_JOURNAL_STATE', '持久任务记录与索引不一致');
        this.finish({
          ...run,
          state: 'interrupted',
          finishedAt: now,
          resumable: false,
          errorCode: 'TASK_INTERRUPTED',
          error: '原进程已退出，未确认任务终态；输出可能已部分写入。无检查点，不会自动续跑',
        });
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  listInterrupted(limit = 200): PersistedTaskRun[] {
    return this.db
      .prepare(
        "SELECT record FROM task_runs WHERE state='interrupted' ORDER BY finishedAt DESC,id DESC LIMIT ?",
      )
      .all(limit)
      .map((row) => JSON.parse(String(row.record)) as PersistedTaskRun);
  }
}
