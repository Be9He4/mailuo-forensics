import { afterEach, beforeEach, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mailuo-migrate-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
function legacy(extraColumn = '') {
  const db = new DatabaseSync(join(root, 'workspace.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE cases (id TEXT PRIMARY KEY, name TEXT NOT NULL, createdAt TEXT NOT NULL);
    CREATE TABLE evidence (id TEXT PRIMARY KEY, caseId TEXT NOT NULL REFERENCES cases(id), name TEXT NOT NULL, sourcePath TEXT NOT NULL, kind TEXT NOT NULL, createdAt TEXT NOT NULL ${extraColumn}, UNIQUE(caseId,sourcePath));
    CREATE TABLE acquisitions (id TEXT PRIMARY KEY, caseId TEXT NOT NULL REFERENCES cases(id), record TEXT NOT NULL, raw TEXT NOT NULL);
    INSERT INTO cases VALUES ('case','WAL 中的案件','2026');
    INSERT INTO evidence (id,caseId,name,sourcePath,kind,createdAt) VALUES ('e','case','源','C:/synthetic.img','native','2026');
    INSERT INTO acquisitions VALUES ('r','case','{"id":"r"}','原始报告');
    PRAGMA user_version=1;`);
  return db;
}
it('migrates v1 with a standalone snapshot including committed WAL data and backs up only once', async () => {
  const writer = legacy();
  let repository: SqliteWorkspaceRepository | undefined;
  try {
    repository = new SqliteWorkspaceRepository(root);
    expect(repository.listCases()[0].name).toBe('WAL 中的案件');
    expect(repository.getEvidence('e')?.sourceFingerprint).toBeNull();
    const files = (await readdir(root)).filter((file) => file.startsWith('workspace.v1-backup-'));
    expect(files).toHaveLength(1);
    const snapshot = new DatabaseSync(join(root, files[0]), { readOnly: true });
    try {
      expect(snapshot.prepare('PRAGMA user_version').get()?.user_version).toBe(1);
      expect(snapshot.prepare('SELECT name FROM cases').get()?.name).toBe('WAL 中的案件');
      expect(snapshot.prepare('SELECT raw FROM acquisitions').get()?.raw).toBe('原始报告');
      expect(snapshot.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');
    } finally {
      snapshot.close();
    }
    expect(writer.prepare('PRAGMA user_version').get()?.user_version).toBe(11);
    repository.close();
    repository = new SqliteWorkspaceRepository(root);
    expect((await readdir(root)).filter((file) => file.startsWith('workspace.v1-backup-'))).toEqual(
      files,
    );
  } finally {
    repository?.close();
    writer.close();
  }
});
it('migrates v2 once, preserving fingerprints and committed WAL in the full backup', async () => {
  const writer = legacy(', sourceFingerprint TEXT');
  writer.exec(
    `PRAGMA user_version=2; UPDATE evidence SET sourceFingerprint='{"path":"C:/synthetic.img","origin":"legacy"}';`,
  );
  let repository: SqliteWorkspaceRepository | undefined;
  try {
    repository = new SqliteWorkspaceRepository(root);
    expect(repository.getEvidence('e')?.sourceFingerprint?.origin).toBe('legacy');
    expect(repository.listFileOperations('case', undefined, 0, 20).items).toEqual([]);
    const backups = (await readdir(root)).filter((file) => file.startsWith('workspace.v2-backup-'));
    expect(backups).toHaveLength(1);
    const backup = new DatabaseSync(join(root, backups[0]), { readOnly: true });
    try {
      expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(2);
      expect(backup.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');
      expect(
        backup.prepare('SELECT sourceFingerprint FROM evidence').get()?.sourceFingerprint,
      ).toContain('legacy');
    } finally {
      backup.close();
    }
    repository.close();
    repository = new SqliteWorkspaceRepository(root);
    expect((await readdir(root)).filter((file) => file.startsWith('workspace.v2-backup-'))).toEqual(
      backups,
    );
  } finally {
    repository?.close();
    writer.close();
  }
});
it('rolls back a failed migration and leaves the original version and records intact', async () => {
  const writer = legacy(', sourceFingerprint TEXT');
  try {
    expect(() => new SqliteWorkspaceRepository(root)).toThrow(/duplicate column/);
    expect(writer.prepare('PRAGMA user_version').get()?.user_version).toBe(1);
    expect(writer.prepare('SELECT name FROM cases').get()?.name).toBe('WAL 中的案件');
    expect(
      (await readdir(root)).filter((file) => file.startsWith('workspace.v1-backup-')),
    ).toHaveLength(1);
  } finally {
    writer.close();
  }
});
it('rolls back the v2 migration when its new index cannot be created', async () => {
  const writer = legacy(', sourceFingerprint TEXT');
  writer.exec('PRAGMA user_version=2; CREATE INDEX file_operations_case_time ON cases(name);');
  try {
    expect(() => new SqliteWorkspaceRepository(root)).toThrow(/already exists/);
    expect(writer.prepare('PRAGMA user_version').get()?.user_version).toBe(2);
    expect(
      writer.prepare("SELECT name FROM sqlite_master WHERE name='file_operations'").get(),
    ).toBeUndefined();
    expect(writer.prepare('SELECT name FROM cases').get()?.name).toBe('WAL 中的案件');
  } finally {
    writer.close();
  }
});

it('migrates v3 with file operations and committed WAL preserved in its backup', async () => {
  const writer = legacy(', sourceFingerprint TEXT');
  writer.exec(
    "CREATE TABLE file_operations(id TEXT PRIMARY KEY,caseId TEXT,evidenceId TEXT,finishedAt TEXT,record TEXT); INSERT INTO file_operations VALUES('op','case','e','2026','{\"id\":\"op\"}'); PRAGMA user_version=3;",
  );
  let repository: SqliteWorkspaceRepository | undefined;
  try {
    repository = new SqliteWorkspaceRepository(root);
    expect(repository.listFileOperations('case', 'e', 0, 20).items[0].id).toBe('op');
    expect(repository.listSearches('e')).toEqual([]);
    const name = (await readdir(root)).find((n) => n.startsWith('workspace.v3-backup-'))!;
    const backup = new DatabaseSync(join(root, name), { readOnly: true });
    try {
      expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(3);
      expect(backup.prepare('SELECT id FROM file_operations').get()?.id).toBe('op');
    } finally {
      backup.close();
    }
    repository.close();
    repository = new SqliteWorkspaceRepository(root);
    expect((await readdir(root)).filter((n) => n.startsWith('workspace.v3-backup-'))).toHaveLength(
      1,
    );
  } finally {
    repository?.close();
    writer.close();
  }
});
it('rolls back v3 search schema and version on an index creation failure', async () => {
  const writer = legacy(', sourceFingerprint TEXT');
  writer.exec('PRAGMA user_version=3; CREATE INDEX search_runs_evidence ON cases(name);');
  try {
    expect(() => new SqliteWorkspaceRepository(root)).toThrow(/already exists/);
    expect(writer.prepare('PRAGMA user_version').get()?.user_version).toBe(3);
    expect(
      writer.prepare("SELECT name FROM sqlite_master WHERE name='search_runs'").get(),
    ).toBeUndefined();
  } finally {
    writer.close();
  }
});
// v4 -> v5 adds evidence-level terminal operations without rewriting file history.
it('migrates v4 once with a complete WAL backup and refuses future schema versions', async () => {
  const writer = legacy(', sourceFingerprint TEXT');
  writer.exec(
    'CREATE TABLE file_operations(id TEXT PRIMARY KEY,caseId TEXT,evidenceId TEXT,finishedAt TEXT,record TEXT); CREATE TABLE search_runs(id TEXT PRIMARY KEY,evidenceId TEXT,record TEXT); PRAGMA user_version=4;',
  );
  const repository = new SqliteWorkspaceRepository(root);
  try {
    expect(repository.listEvidenceOperations('e', 0, 20).items).toEqual([]);
    expect(writer.prepare('PRAGMA user_version').get()?.user_version).toBe(11);
    const name = (await readdir(root)).find((n) => n.startsWith('workspace.v4-backup-'))!;
    const backup = new DatabaseSync(join(root, name), { readOnly: true });
    try {
      expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(4);
      expect(backup.prepare('SELECT raw FROM acquisitions').get()?.raw).toBe('原始报告');
      expect(backup.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');
    } finally {
      backup.close();
    }
  } finally {
    repository.close();
  }
  writer.exec('PRAGMA user_version=12');
  try {
    expect(() => new SqliteWorkspaceRepository(root)).toThrow(/拒绝降级/);
    expect(writer.prepare('PRAGMA user_version').get()?.user_version).toBe(12);
  } finally {
    writer.close();
  }
});
it('rolls back v4 evidence operation schema when its index cannot be created', async () => {
  const writer = legacy(', sourceFingerprint TEXT');
  writer.exec('PRAGMA user_version=4; CREATE INDEX evidence_operations_time ON cases(name);');
  try {
    expect(() => new SqliteWorkspaceRepository(root)).toThrow(/already exists/);
    expect(writer.prepare('PRAGMA user_version').get()?.user_version).toBe(4);
    expect(
      writer.prepare("SELECT name FROM sqlite_master WHERE name='evidence_operations'").get(),
    ).toBeUndefined();
  } finally {
    writer.close();
  }
});

it('migrates v8 without changing archived cases or detached evidence, and preserves a v8 backup', async () => {
  const initial = new SqliteWorkspaceRepository(root);
  initial.close();
  const writer = new DatabaseSync(join(root, 'workspace.sqlite'));
  writer.exec(`
    DROP TABLE task_runs;
    DROP TABLE case_bookmarks;
    PRAGMA user_version=8;
    INSERT INTO cases VALUES ('c','归档案件','created','archived');
    INSERT INTO evidence (id,caseId,name,sourcePath,kind,createdAt,detachedAt)
      VALUES ('e','c','证据','C:/synthetic.img','native','created','detached');
    INSERT INTO file_operations VALUES ('op','c','e','finished','{"id":"op","evidenceId":"e"}');
  `);
  const repository = new SqliteWorkspaceRepository(root);
  try {
    expect(writer.prepare('PRAGMA user_version').get()?.user_version).toBe(11);
    expect(repository.getCase('c')?.archivedAt).toBe('archived');
    expect(repository.getEvidence('e')?.detachedAt).toBe('detached');
    expect(repository.listBookmarks('c')).toEqual([]);
    expect(repository.listFileOperations('c', 'e', 0, 10).items).toEqual([
      { id: 'op', evidenceId: 'e' },
    ]);
    const backups = (await readdir(root)).filter((name) => name.startsWith('workspace.v8-backup-'));
    expect(backups).toHaveLength(1);
    const backup = new DatabaseSync(join(root, backups[0]), { readOnly: true });
    try {
      expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(8);
      expect(
        backup.prepare('SELECT detachedAt FROM evidence WHERE id=?').get('e')?.detachedAt,
      ).toBe('detached');
      expect(
        backup.prepare('SELECT record FROM file_operations WHERE id=?').get('op')?.record,
      ).toBe('{"id":"op","evidenceId":"e"}');
    } finally {
      backup.close();
    }
  } finally {
    repository.close();
    writer.close();
  }
});
it('repairs the paging indexes on reopening v11 without migrating again', () => {
  new SqliteWorkspaceRepository(root).close();
  const path = join(root, 'workspace.sqlite');
  const indexes = {
    acquisitions_case: ['caseId'],
    collection_jobs_case_bundle: ['caseId', 'bundleId'],
    file_operations_case_evidence_time: ['caseId', 'evidenceId', 'finishedAt', 'id'],
    acquisition_attachments_status: ['bundleId', 'status', 'rowIndex'],
  };
  const old = new DatabaseSync(path);
  try {
    for (const name of Object.keys(indexes)) old.exec('DROP INDEX ' + name);
  } finally {
    old.close();
  }
  new SqliteWorkspaceRepository(root).close();
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(11);
    for (const [name, columns] of Object.entries(indexes))
      expect(
        db
          .prepare('PRAGMA index_info(' + name + ')')
          .all()
          .map((x) => x.name),
      ).toEqual(columns);
  } finally {
    db.close();
  }
});

it('reconciles active v11 rows without parsing malformed history or rewriting terminal records', () => {
  new SqliteWorkspaceRepository(root).close();
  const path = join(root, 'workspace.sqlite');
  const db = new DatabaseSync(path);
  const tables = [
    {
      table: 'collection_jobs',
      key: 'caseId',
      owner: 'case',
      state: 'importing',
      final: 'interrupted',
    },
    {
      table: 'acquisition_bundles',
      key: 'caseId',
      owner: 'case',
      state: 'running',
      final: 'interrupted',
    },
    { table: 'search_runs', key: 'evidenceId', owner: 'e', state: 'running', final: 'failed' },
  ];
  try {
    db.exec(
      "INSERT INTO cases(id,name,createdAt) VALUES('case','Fixture','2026'); INSERT INTO evidence(id,caseId,name,sourcePath,kind,createdAt) VALUES('e','case','Fixture','synthetic','native','2026');",
    );
    for (const { table, key, owner, state } of tables) {
      const put = db.prepare(`INSERT INTO ${table}(id,${key},record) VALUES(?,?,?)`);
      put.run('active', owner, JSON.stringify({ id: 'active', [key]: owner, issues: [], state }));
      put.run('legacy', owner, '{invalid json');
      put.run('done', owner, '{ "state": "succeeded", "id": "done" }');
    }
    new SqliteWorkspaceRepository(root).close();
    for (const { table, final } of tables) {
      const get = db.prepare(`SELECT record FROM ${table} WHERE id=?`);
      expect(JSON.parse(String(get.get('active')?.record))).toMatchObject({ state: final });
      expect(get.get('done')?.record).toBe('{ "state": "succeeded", "id": "done" }');
      expect(get.get('legacy')?.record).toBe('{invalid json');
    }
  } finally {
    db.close();
  }
});

it('opens an unmodified v10 inline export after migration and preserves its WAL backup', async () => {
  const path = join(root, 'workspace.sqlite');
  const repo = new SqliteWorkspaceRepository(root);
  repo.insertCase({ id: 'c', name: 'synthetic', createdAt: 'now' });
  repo.insertEvidence({
    id: 'e',
    caseId: 'c',
    sourcePath: 'test',
    kind: 'native',
    createdAt: 'now',
    name: 'test',
  });
  repo.close();
  const old = new DatabaseSync(path);
  const raw =
    '{"mode":"directory-export","id":"d","caseId":"c","evidenceId":"e","baseline":{"version":"old"},"result":{"items":[{"index":0,"nodeId":"one"},{"index":1,"nodeId":"two"}]}}';
  try {
    old.exec(
      'DROP TABLE export_batch_items; DROP TABLE export_directories; DROP TABLE export_issues; DROP TABLE export_batches; DROP TABLE operation_baselines; PRAGMA user_version=10;',
    );
    old.prepare('INSERT INTO evidence_operations VALUES(?,?,?,?)').run('d', 'e', 'now', raw);
    const upgraded = new SqliteWorkspaceRepository(root);
    try {
      const evidence = upgraded.getEvidence('e')!;
      expect(upgraded.listEvidenceOperations('e', 0, 10).items).toEqual([JSON.parse(raw)]);
      expect(
        upgraded.exports.history(evidence, {
          operation: 'exports.items',
          section: 'items',
          id: 'd',
          evidenceId: 'e',
          page: 1,
          pageSize: 1,
        }),
      ).toMatchObject({ total: 2, items: [{ nodeId: 'two' }] });
      expect(
        upgraded.exports.history(evidence, {
          operation: 'evidence.operationDetail',
          id: 'd',
          evidenceId: 'e',
        }),
      ).toEqual({ ...JSON.parse(raw), result: {} });
      const file = (await readdir(root)).find((n) => n.startsWith('workspace.v10-backup-'))!;
      const snapshot = new DatabaseSync(join(root, file), { readOnly: true });
      try {
        expect(snapshot.prepare('PRAGMA user_version').get()?.user_version).toBe(10);
        expect(snapshot.prepare('SELECT record FROM evidence_operations').get()?.record).toBe(raw);
        expect(old.prepare('SELECT record FROM evidence_operations').get()?.record).toBe(raw);
      } finally {
        snapshot.close();
      }
    } finally {
      upgraded.close();
    }
  } finally {
    old.close();
  }
});
