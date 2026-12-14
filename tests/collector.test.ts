import { it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { WindowsCollector } from '@adapters/collector';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import type { CollectionJob } from '@contracts';
import { syntheticReport } from './report-fixture';
async function setup(mode = 'ok') {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-collector-'));
  await mkdir(join(root, 'workspace'));
  await writeFile(join(root, 'fixture.bin'), 'SYNTHETIC EXECUTABLE');
  await writeFile(join(root, 'report-source.json'), JSON.stringify(syntheticReport()));
  const hash = createHash('sha256').update('SYNTHETIC EXECUTABLE').digest('hex');
  await writeFile(
    join(root, 'baseline.lock.json'),
    JSON.stringify({ collectorArtifact: { path: 'fixture.bin', sha256: hash } }),
  );
  const launches: any[] = [];
  const collector = new WindowsCollector(join(root, 'workspace'), root, () => [], ((
    exe: any,
    args: any,
    options: any,
  ) => {
    launches.push({ exe, args });
    return spawn(process.execPath, [resolve('tests/fixtures/collector-peer.mjs'), ...args], {
      ...options,
      env: { ...process.env, PEER_MODE: mode, PEER_REPORT: join(root, 'report-source.json') },
    });
  }) as typeof spawn);
  const job: CollectionJob = {
    id: randomUUID(),
    caseId: randomUUID(),
    days: 1,
    attachments: false,
    evtx: false,
    state: 'running',
    startedAt: new Date().toISOString(),
    issues: [],
    completedStages: [],
  };
  return { root, collector, job, launches };
}
it.skipIf(process.platform !== 'win32')(
  'captures split stage messages, raw bytes and fixed arguments without launching the native collector',
  async () => {
    const f = await setup();
    try {
      await f.collector.execute(f.job, new AbortController().signal, () => {});
      expect(f.job.exitCode).toBe(0);
      expect(f.job.completedStages).toEqual(['主机信息']);
      expect(f.job.args).toContain('--days');
      expect((await f.collector.logs(f.job, 'stdout', '0', 65536)).text).toContain('synthetic');
      expect(f.launches).toHaveLength(1);
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  },
);
it.skipIf(process.platform !== 'win32')('rejects changed binary before spawn', async () => {
  const f = await setup();
  try {
    await writeFile(join(f.root, 'fixture.bin'), 'CHANGED');
    await expect(
      f.collector.execute(f.job, new AbortController().signal, () => {}),
    ).rejects.toThrow('哈希');
    expect(f.launches).toHaveLength(0);
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
});
it.skipIf(process.platform !== 'win32')(
  'cancels its owned child tree and leaves unrelated process alive',
  async () => {
    const f = await setup('wait'),
      controller = new AbortController(),
      unrelated = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    try {
      const result = f.collector.execute(f.job, controller.signal, () => {});
      let childPid = 0;
      for (let n = 0; n < 200; n++) {
        const logs = f.job.directory
          ? await readFile(join(f.job.directory, 'stdout.log'), 'utf8').catch(() => '')
          : '';
        const m = /CHILD (\d+)/.exec(logs);
        if (m) {
          childPid = Number(m[1]);
          break;
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(childPid).toBeGreaterThan(0);
      controller.abort();
      await result;
      expect(() => process.kill(unrelated.pid!, 0)).not.toThrow();
      let alive = true;
      for (let n = 0; n < 100; n++) {
        try {
          process.kill(childPid, 0);
        } catch {
          alive = false;
          break;
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(alive).toBe(false);
    } finally {
      unrelated.kill();
      await new Promise((r) => unrelated.once('close', r));
      await rm(f.root, { recursive: true, force: true });
    }
  },
);
it('migrates v6 with a complete backup and recovers unfinished jobs without rerunning them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-collection-migration-'));
  let repo = new SqliteWorkspaceRepository(root);
  const caseId = randomUUID();
  repo.insertCase({ id: caseId, name: 'Synthetic', createdAt: 'now' });
  repo.close();
  const db = new DatabaseSync(join(root, 'workspace.sqlite'));
  try {
    db.exec(
      'DROP TABLE task_runs;DROP TABLE collection_jobs;ALTER TABLE cases DROP COLUMN archivedAt;ALTER TABLE evidence DROP COLUMN detachedAt;PRAGMA user_version=6;PRAGMA journal_mode=WAL;PRAGMA wal_autocheckpoint=0;',
    );
    repo = new SqliteWorkspaceRepository(root);
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(11);
    const backups = (await readdir(root)).filter((n) => n.startsWith('workspace.v6-backup'));
    expect(backups).toHaveLength(1);
    const backup = new DatabaseSync(join(root, backups[0]), { readOnly: true });
    expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(6);
    backup.close();
    const job: CollectionJob = {
      id: randomUUID(),
      caseId,
      days: 1,
      attachments: false,
      evtx: false,
      state: 'running',
      startedAt: 'now',
      issues: [],
      completedStages: [],
    };
    repo.saveCollectionJob(job);
    repo.close();
    repo = new SqliteWorkspaceRepository(root);
    expect(repo.getCollectionJob(caseId, job.id)?.state).toBe('interrupted');
    expect(repo.getCollectionJob(randomUUID(), job.id)).toBeUndefined();
  } finally {
    repo.close();
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});
it('rolls back v6 migration when the new job index conflicts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-collection-rollback-'));
  const initial = new SqliteWorkspaceRepository(root);
  initial.close();
  const db = new DatabaseSync(join(root, 'workspace.sqlite'));
  try {
    db.exec(
      'DROP TABLE task_runs;DROP TABLE collection_jobs;PRAGMA user_version=6;CREATE INDEX collection_jobs_case ON cases(name);',
    );
    expect(() => new SqliteWorkspaceRepository(root)).toThrow();
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(6);
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE name='collection_jobs'").get(),
    ).toBeUndefined();
  } finally {
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});
it.skipIf(process.platform !== 'win32')(
  'generates explicit export root and optional EVTX flags without real collection',
  async () => {
    const f = await setup();
    try {
      f.job.attachments = true;
      f.job.evtx = true;
      await f.collector.execute(f.job, new AbortController().signal, () => {});
      expect(f.job.args).toContain('--export');
      expect(f.job.args).toContain('--export-root');
      expect(f.job.args).toContain('--evtx');
      expect(f.job.args?.[f.job.args.indexOf('--export-root') + 1]).toBe(
        join(f.job.directory!, 'exports'),
      );
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  },
);
