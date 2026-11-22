import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApplication } from '@application';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { TaskService } from '@modules/tasks/src/service';
import type { PersistedTaskRun, Workspace } from '@contracts';

let root: string;
let path: string;
const caseId = '2eaf5a13-4ef2-4c20-8eff-01e8a8b0883d';
const now = () => new Date().toISOString();
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mailuo-task-journal-'));
  path = join(root, 'workspace.sqlite');
  const repo = new SqliteWorkspaceRepository(root);
  repo.insertCase({ id: caseId, name: 'Synthetic task run', createdAt: now() });
  repo.close();
});
afterEach(async () => rm(root, { recursive: true, force: true }));

it('backs up committed v9 WAL before installing task_runs and bumps the version atomically', async () => {
  const writer = new DatabaseSync(path);
  try {
    writer.exec(`
      PRAGMA wal_autocheckpoint=0;
      DROP TABLE task_runs;
      PRAGMA user_version=9;
      UPDATE cases SET name='仅存在于 WAL 的新案名';
    `);
    expect((await stat(path + '-wal')).size).toBeGreaterThan(0);
    const repo = new SqliteWorkspaceRepository(root);
    try {
      const names = (await readdir(root)).filter((name) => name.startsWith('workspace.v9-backup-'));
      expect(names).toHaveLength(1);
      const backup = new DatabaseSync(join(root, names[0]), { readOnly: true });
      try {
        expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(9);
        expect(backup.prepare('SELECT name FROM cases').get()?.name).toBe('仅存在于 WAL 的新案名');
        expect(
          backup.prepare("SELECT name FROM sqlite_schema WHERE name='task_runs'").get(),
        ).toBeUndefined();
      } finally {
        backup.close();
      }
      expect(writer.prepare('PRAGMA user_version').get()?.user_version).toBe(10);
      expect(repo.taskJournal.listInterrupted(20)).toEqual([]);
    } finally {
      repo.close();
    }
  } finally {
    writer.close();
  }
});

it('rolls back v9 migration when creating the journal index fails', () => {
  const writer = new DatabaseSync(path);
  try {
    writer.exec(
      'DROP TABLE task_runs; CREATE INDEX task_runs_state_time ON cases(name); PRAGMA user_version=9;',
    );
    expect(() => new SqliteWorkspaceRepository(root)).toThrow(/already exists/);
    expect(writer.prepare('PRAGMA user_version').get()?.user_version).toBe(9);
    expect(
      writer.prepare("SELECT name FROM sqlite_schema WHERE name='task_runs'").get(),
    ).toBeUndefined();
  } finally {
    writer.close();
  }
});

it('preserves live PIDs and recovers all admitted task families after the owner is killed', async () => {
  const child = fork(resolve('tests/fixtures/task-journal-child.ts'), [root, caseId], {
    execArgv: ['--import', 'tsx'],
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const death = once(child, 'exit');
  try {
    const ids = await Promise.race([
      once(child, 'message').then(([value]) => value as string[]),
      death.then(([code]) => {
        throw new Error(`journal writer exited early: ${code}`);
      }),
    ]);
    expect(ids).toHaveLength(8);
    const duplicateLegacyId = ids[3];
    const other = new SqliteWorkspaceRepository(root);
    try {
      expect(other.taskJournal.listInterrupted(10)).toEqual([]);
      expect(other.listInterruptedEvidenceHashes()).toEqual([]);
      const writer = new DatabaseSync(path);
      try {
        const row = writer.prepare('SELECT record FROM task_runs WHERE id=?').get(ids[0]);
        const run = JSON.parse(String(row!.record)) as PersistedTaskRun;
        other.taskJournal.update({ ...run, state: 'cancelling', stage: '测试：终止请求完成登记' });
        other.taskJournal.reconcile(now());
        expect(other.taskJournal.listInterrupted(10)).toEqual([]);
      } finally {
        writer.close();
      }
    } finally {
      other.close();
    }
    expect(child.kill('SIGKILL')).toBe(true);
    await death;
    const repo = new SqliteWorkspaceRepository(root);
    try {
      const rows = repo.taskJournal.listInterrupted(10);
      expect(rows.map(({ id }) => id).sort()).toEqual(ids.sort());
      expect(rows.map(({ kind }) => kind).sort()).toEqual([
        'batch-export',
        'batch-hash',
        'delivery-export',
        'directory-export',
        'file-export',
        'file-hash',
        'recovery-export',
        'recovery-scan',
      ]);
      for (const row of rows) {
        expect(row).toMatchObject({
          ownerPid: child.pid,
          state: 'interrupted',
          resumable: false,
          errorCode: 'TASK_INTERRUPTED',
        });
        expect(row.finishedAt).toBeTruthy();
        expect(row.error).toContain('不会自动续跑');
      }
      repo.taskJournal.reconcile(now());
      expect(repo.taskJournal.listInterrupted(10)).toEqual(rows);
      expect(
        repo
          .listInterruptedEvidenceHashes()
          .map(({ id }) => id)
          .sort(),
      ).toEqual([duplicateLegacyId, 'old-hash-only'].sort());
      const legacyDb = new DatabaseSync(join(root, 'pending-evidence-hashes.sqlite'), {
        readOnly: true,
      });
      try {
        expect(legacyDb.prepare('SELECT id FROM pending_hashes').all()).toEqual([]);
      } finally {
        legacyDb.close();
      }
    } finally {
      repo.close();
    }
    const app = await createApplication({ dataRoot: root, repoRoot: resolve('.') });
    try {
      const response = await app.invoke({ operation: 'workspace.get' });
      expect(response.ok).toBe(true);
      if (!response.ok) throw new Error(response.error.message);
      const tasks = (response.data as Workspace).tasks;
      expect(tasks.map(({ id }) => id).sort()).toEqual([...ids, 'old-hash-only'].sort());
      expect(tasks.find(({ id }) => id === duplicateLegacyId)?.evidenceHash).toBe(true);
      expect(
        tasks.every((task) => task.state === 'interrupted' && task.cancellable === false),
      ).toBe(true);
    } finally {
      await app.close();
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await death;
  }
}, 15000);

it('registers before processing, commits the terminal after the output, and never reports success on a journal write failure', async () => {
  const repo = new SqliteWorkspaceRepository(root);
  const writer = new DatabaseSync(path);
  const read = (id: string) =>
    writer.prepare('SELECT state,record FROM task_runs WHERE id=?').get(id);
  let serial = 0;
  const id = () => String(++serial);
  const tasks = new TaskService(id, now, [], 200, {
    port: repo.taskJournal,
    ownerPid: process.pid,
  });
  const start = (run: () => Promise<string>) =>
    tasks.start('交付导出', run, caseId, true, undefined, { journalKind: 'delivery-export' });
  try {
    const task = start(async () => {
      expect(read('1')?.state).toBe('running');
      return '/verified/manifest.json';
    });
    await tasks.completion(task.id);
    expect(read(task.id)?.state).toBe('succeeded');
    expect(JSON.parse(String(read(task.id)?.record))).toMatchObject({
      summary: '/verified/manifest.json',
    });
    repo.taskJournal.reconcile(now());
    expect(repo.taskJournal.listInterrupted(20)).toEqual([]);
    writer.exec(
      "CREATE TRIGGER reject_terminal BEFORE UPDATE ON task_runs BEGIN SELECT RAISE(ABORT,'test write failure'); END;",
    );
    const failed = start(async () => '/possibly-written/output');
    await tasks.completion(failed.id);
    expect(tasks.get(failed.id)).toMatchObject({
      state: 'failed',
      errorCode: 'TASK_JOURNAL_WRITE',
      result: undefined,
    });
    expect(read(failed.id)?.state).toBe('running');
    const blocked = vi.fn<() => Promise<string>>();
    writer.exec(
      "CREATE TRIGGER reject_admission BEFORE INSERT ON task_runs BEGIN SELECT RAISE(ABORT,'test admission failure'); END;",
    );
    expect(() => start(blocked)).toThrow(/test admission failure/);
    expect(blocked).not.toHaveBeenCalled();
  } finally {
    await tasks.close();
    writer.close();
    repo.close();
  }
});
