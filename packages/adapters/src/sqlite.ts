import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import { isUtf8 } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import type {
  EvidenceOperationRecord,
  EvidenceHashRecord,
  EvidenceOperationPage,
  AcquisitionRecord,
  BundleRecord,
  AttachmentRecord,
  AttachmentPage,
  CollectionRunRecord,
  CollectionJob,
  CaseRecord,
  CaseBookmark,
  EvidenceRecord,
  SourceFingerprint,
  FileOperationRecord,
  FileOperationPage,
  SearchRun,
} from '@contracts';
import type { DeliverySourceRow, WorkspaceRepository } from '@domain/ports';
import { ExportStore, exportTables } from './export-store';
import { EvidenceHashJournal } from './evidence-hash-journal';
import { SqliteTaskJournal, taskRunTables } from './task-journal';

export class SqliteWorkspaceRepository implements WorkspaceRepository {
  deliveryRows(caseId: string): import('@contracts').DeliveryRows {
    const records: import('@contracts').DeliveryRows['records'] = [];
    const schemaVersion = this.readDeliveryRows(caseId, (row) => records.push(row), false);
    return { schemaVersion, records };
  }
  visitDeliveryRows(caseId: string, visit: (row: DeliverySourceRow) => void): number {
    return this.readDeliveryRows(caseId, visit, true);
  }
  private readDeliveryRows(
    caseId: string,
    visit: (row: DeliverySourceRow) => void,
    project: boolean,
  ): number {
    // Only omit top-level baseline (never a summary field). SQLite keeps numeric
    // tokens as text; invalid / overdeep JSON goes through the original parser.
    const projection = (column: string) =>
      project
        ? `, CASE WHEN json_valid(${column}) THEN json_remove(${column}, '$.baseline') END AS projected`
        : '';
    // In UTF-8 databases, hash stored TEXT bytes directly. The legacy reader still
    // returns the original string, and other database encodings keep SQLite's conversion.
    const record = (column: string) =>
      project && this.utf8
        ? `CASE WHEN typeof(${column})='text' THEN CAST(${column} AS BLOB) ELSE ${column} END AS record, typeof(${column}) AS storage`
        : column;
    this.database.exec('BEGIN');
    try {
      const collect = (table: string, sql: string, rowJson = false) => {
        for (const row of this.database.prepare(sql).iterate(caseId)) {
          const bytes =
            row.storage === 'text' && row.record instanceof Uint8Array ? row.record : undefined;
          const input: DeliverySourceRow = {
            table,
            id: String(row.id),
            text: rowJson ? JSON.stringify(row) : bytes ? '' : String(row.record),
            encoding: rowJson ? 'sql-row-json-v2' : 'stored-utf8',
            ...(row.raw === undefined ? {} : { raw: String(row.raw) }),
            ...(typeof row.projected === 'string' ? { projectedText: row.projected } : {}),
          };
          if (bytes) {
            if (isUtf8(bytes))
              input.recordSha256 = createHash('sha256').update(bytes).digest('hex');
            Object.defineProperty(input, 'text', {
              enumerable: true,
              get: () =>
                Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8'),
            });
          }
          visit(input);
        }
      };
      collect('cases', 'SELECT id,name,createdAt,archivedAt FROM cases WHERE id=?', true);
      collect(
        'evidence',
        'SELECT id,caseId,name,sourcePath,kind,createdAt,sourceFingerprint,detachedAt FROM evidence WHERE caseId=? ORDER BY id',
        true,
      );
      collect(
        'file_operations',
        `SELECT f.id,${record('f.record')}${projection('f.record')} FROM file_operations f JOIN evidence e ON e.id=f.evidenceId WHERE f.caseId=? AND e.caseId=f.caseId ORDER BY f.id`,
      );
      collect(
        'evidence_operations',
        `SELECT o.id,${record('o.record')}${projection('o.record')} FROM evidence_operations o JOIN evidence e ON e.id=o.evidenceId WHERE e.caseId=? ORDER BY o.id`,
      );
      collect(
        'search_runs',
        `SELECT s.id,${record('s.record')}${projection('s.record')} FROM search_runs s JOIN evidence e ON e.id=s.evidenceId WHERE e.caseId=? ORDER BY s.id`,
      );
      collect('acquisitions', 'SELECT id,record,raw FROM acquisitions WHERE caseId=? ORDER BY id');
      collect(
        'collection_jobs',
        'SELECT id,record FROM collection_jobs WHERE caseId=? ORDER BY id',
      );
      collect(
        'acquisition_runs',
        'SELECT r.id,r.record FROM acquisition_runs r JOIN acquisition_bundles b ON b.id=r.id WHERE r.caseId=? AND b.caseId=r.caseId ORDER BY r.id',
      );
      collect(
        'acquisition_bundles',
        'SELECT id,record FROM acquisition_bundles WHERE caseId=? ORDER BY id',
      );
      collect(
        'acquisition_attachments',
        "SELECT a.bundleId || ':' || a.rowIndex AS id,a.record FROM acquisition_attachments a JOIN acquisition_bundles b ON b.id=a.bundleId WHERE b.caseId=? ORDER BY a.bundleId,a.rowIndex",
      );
      const schemaVersion = Number(
        this.database.prepare('PRAGMA user_version').get()!.user_version,
      );
      this.database.exec('COMMIT');
      return schemaVersion;
    } catch (e) {
      this.database.exec('ROLLBACK');
      throw e;
    }
  }
  // Five fixed queries shared by polling and case admission; never cache rows or caller SQL.
  private readonly lookups: Record<
    'cases' | 'case' | 'evidence' | 'sources' | 'acquisitions',
    ReturnType<DatabaseSync['prepare']>
  >;
  private readonly utf8: boolean;
  private readonly database: DatabaseSync;
  readonly exports: ExportStore;
  readonly taskJournal: SqliteTaskJournal;
  private readonly hashJournalPath: string;
  private hashJournal?: EvidenceHashJournal;
  constructor(root: string) {
    mkdirSync(root, { recursive: true });
    this.hashJournalPath = join(root, 'pending-evidence-hashes.sqlite');
    this.database = new DatabaseSync(join(root, 'workspace.sqlite'));
    this.taskJournal = new SqliteTaskJournal(this.database);
    const version = this.database.prepare('PRAGMA user_version').get()?.user_version;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 0 || version > 11) {
      this.database.close();
      throw new Error('此工作区数据库版本不受当前应用支持，拒绝降级写入');
    }
    try {
      this.database.exec('PRAGMA busy_timeout=5000;');
      if (version > 0 && version < 11) {
        const space = statfsSync(root, { bigint: true });
        const required = this.database.prepare(
          'SELECT page_count * page_size AS bytes FROM pragma_page_count(),pragma_page_size()',
        );
        required.setReadBigInts(true);
        if (space.bavail * space.bsize < (required.get()!.bytes as bigint) + 16777216n)
          throw new Error('工作区空间不足，无法备份并升级数据库');
        const revision = this.database.prepare('PRAGMA data_version').get()!.data_version;
        // VACUUM INTO includes committed WAL contents in a standalone snapshot.
        this.database
          .prepare('VACUUM INTO ?')
          .run(join(root, `workspace.v${version}-backup-${randomUUID()}.sqlite`));
        this.database.exec('BEGIN IMMEDIATE');
        const current = this.database.prepare('PRAGMA user_version').get()?.user_version;
        if (current === version) {
          if (this.database.prepare('PRAGMA data_version').get()!.data_version !== revision)
            throw new Error('备份期间工作区已变化，请关闭其他实例后重试');
          if (version === 1)
            this.database.exec('ALTER TABLE evidence ADD COLUMN sourceFingerprint TEXT');
          if (version < 3)
            this.database.exec(
              'CREATE TABLE file_operations (id TEXT PRIMARY KEY, caseId TEXT NOT NULL REFERENCES cases(id), evidenceId TEXT NOT NULL REFERENCES evidence(id), finishedAt TEXT NOT NULL, record TEXT NOT NULL); CREATE INDEX file_operations_case_time ON file_operations(caseId, finishedAt DESC, id);',
            );
          if (version < 4)
            this.database.exec(
              'CREATE TABLE search_runs (id TEXT PRIMARY KEY, evidenceId TEXT NOT NULL REFERENCES evidence(id), record TEXT NOT NULL); CREATE INDEX search_runs_evidence ON search_runs(evidenceId); ',
            );
          if (version < 5)
            this.database.exec(
              'CREATE TABLE evidence_operations (id TEXT PRIMARY KEY, evidenceId TEXT NOT NULL REFERENCES evidence(id), finishedAt TEXT NOT NULL, record TEXT NOT NULL); CREATE INDEX evidence_operations_time ON evidence_operations(evidenceId, finishedAt DESC, id); ',
            );
          if (version < 7)
            this.database.exec(
              (version < 6 ? this.bundleTables().replaceAll('IF NOT EXISTS ', '') : '') +
                this.collectionTables().replaceAll('IF NOT EXISTS ', ''),
            );
          if (version < 8)
            this.database.exec(
              'ALTER TABLE cases ADD COLUMN archivedAt TEXT; ALTER TABLE evidence ADD COLUMN detachedAt TEXT;',
            );
          if (version < 9) this.database.exec(this.bookmarkTable());
          if (version < 10) this.database.exec(taskRunTables);
          this.database.exec(exportTables + 'PRAGMA user_version=11;');
        } else if (current !== 11) {
          throw new Error('备份期间工作区数据库版本发生变化，请重新打开');
        }
        this.database.exec('COMMIT');
      }
      this.database.exec(
        'PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;',
      );
      if (version === 0) this.database.exec('BEGIN IMMEDIATE');
      this.database.exec(`
      CREATE TABLE IF NOT EXISTS cases (id TEXT PRIMARY KEY, name TEXT NOT NULL, createdAt TEXT NOT NULL, archivedAt TEXT);
      CREATE TABLE IF NOT EXISTS evidence (id TEXT PRIMARY KEY, caseId TEXT NOT NULL REFERENCES cases(id), name TEXT NOT NULL, sourcePath TEXT NOT NULL, kind TEXT NOT NULL, createdAt TEXT NOT NULL, sourceFingerprint TEXT, detachedAt TEXT, UNIQUE(caseId, sourcePath));
      CREATE TABLE IF NOT EXISTS acquisitions (id TEXT PRIMARY KEY, caseId TEXT NOT NULL REFERENCES cases(id), record TEXT NOT NULL, raw TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS file_operations (id TEXT PRIMARY KEY, caseId TEXT NOT NULL REFERENCES cases(id), evidenceId TEXT NOT NULL REFERENCES evidence(id), finishedAt TEXT NOT NULL, record TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS file_operations_case_time ON file_operations(caseId, finishedAt DESC, id);
      CREATE TABLE IF NOT EXISTS search_runs (id TEXT PRIMARY KEY, evidenceId TEXT NOT NULL REFERENCES evidence(id), record TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS search_runs_evidence ON search_runs(evidenceId);
      CREATE TABLE IF NOT EXISTS evidence_operations (id TEXT PRIMARY KEY, evidenceId TEXT NOT NULL REFERENCES evidence(id), finishedAt TEXT NOT NULL, record TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS evidence_operations_time ON evidence_operations(evidenceId, finishedAt DESC, id);
      ${this.bookmarkTable()}
      `);
      this.database.exec(this.bundleTables());
      this.database.exec(this.collectionTables());
      this.database.exec(`
        CREATE INDEX IF NOT EXISTS acquisitions_case ON acquisitions(caseId);
        CREATE INDEX IF NOT EXISTS collection_jobs_case_bundle ON collection_jobs(caseId,bundleId);
        CREATE INDEX IF NOT EXISTS file_operations_case_evidence_time ON file_operations(caseId,evidenceId,finishedAt DESC,id DESC);
        CREATE INDEX IF NOT EXISTS acquisition_attachments_status ON acquisition_attachments(bundleId,status,rowIndex);
      `);
      if (version === 0) {
        const current = this.database.prepare('PRAGMA user_version').get()?.user_version;
        if (current === 0)
          this.database.exec(taskRunTables + exportTables + 'PRAGMA user_version=11;');
        else if (current !== 11) throw new Error('初始化期间数据库版本发生变化，请重新打开');
        this.database.exec('COMMIT');
      }
      for (const row of this.database
        .prepare(
          "SELECT record FROM collection_jobs WHERE json_valid(record) AND json_extract(record,'$.state') IN ('running','importing')",
        )
        .all()) {
        const job = JSON.parse(String(row.record)) as CollectionJob;
        if (['running', 'importing'].includes(job.state))
          this.saveCollectionJob({
            ...job,
            state: 'interrupted',
            finishedAt: new Date().toISOString(),
            issues: [...job.issues, '应用重启，采集已中断；未自动导入或续跑'],
          });
      }
      for (const row of this.database
        .prepare(
          "SELECT record FROM acquisition_bundles WHERE json_valid(record) AND json_extract(record,'$.state') IN ('running')",
        )
        .all()) {
        const record = JSON.parse(String(row.record)) as BundleRecord;
        if (record.state === 'running')
          this.saveBundle({
            ...record,
            state: 'interrupted',
            finishedAt: new Date().toISOString(),
            issues: [...record.issues, '应用重启，导入已中断；不自动续跑'],
          });
      }
      // Running tasks are process-local; a previous process cannot still own these rows.
      for (const row of this.database
        .prepare(
          "SELECT record FROM search_runs WHERE json_valid(record) AND json_extract(record,'$.state') IN ('running')",
        )
        .all()) {
        const run = JSON.parse(String(row.record)) as SearchRun;
        if (run.state === 'running')
          this.saveSearch({
            ...run,
            state: 'failed',
            error: '应用重启，搜索已中断；结果可能不完整',
            finishedAt: new Date().toISOString(),
          });
      }
      this.exports = new ExportStore(this.database, (sql) => this.statement(sql));
      this.utf8 = this.database.prepare('PRAGMA encoding').get()?.encoding === 'UTF-8';
      this.lookups = {
        cases: this.database.prepare('SELECT * FROM cases ORDER BY createdAt DESC, id'),
        case: this.database.prepare('SELECT * FROM cases WHERE id=?'),
        evidence: this.database.prepare('SELECT * FROM evidence WHERE id=?'),
        sources: this.database.prepare('SELECT * FROM evidence ORDER BY createdAt, id'),
        acquisitions: this.database.prepare('SELECT record FROM acquisitions ORDER BY rowid DESC'),
      };
      this.taskJournal.reconcile(new Date().toISOString());
      this.database.exec(
        "UPDATE export_batches SET state=(SELECT state FROM task_runs WHERE task_runs.id=export_batches.id) WHERE state='running' AND id IN (SELECT id FROM task_runs WHERE state IN ('interrupted','failed','cancelled'))",
      );
      if (existsSync(this.hashJournalPath)) {
        this.hashJournal = new EvidenceHashJournal(this.hashJournalPath);
        this.hashJournal.reconcile((record) => {
          const owner = this.database
            .prepare('SELECT 1 FROM evidence WHERE id=? AND caseId=?')
            .get(record.evidenceId, record.caseId);
          if (!owner) throw new Error('中断的整检材哈希与登记检材归属不符');
          this.database
            .prepare('INSERT INTO evidence_operations VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING')
            .run(record.id, record.evidenceId, record.finishedAt, JSON.stringify(record));
        });
      }
    } catch (error) {
      this.hashJournal?.close();
      if (this.database.isTransaction) this.database.exec('ROLLBACK');
      this.database.close();
      throw error;
    }
  }
  // Keys below are fixed SQL shapes; all request values are bound parameters.
  private readonly statements = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  private statement(sql: string) {
    let statement = this.statements.get(sql);
    if (!statement) {
      statement = this.database.prepare(sql);
      this.statements.set(sql, statement);
    }
    return statement;
  }
  private collectionTables() {
    return `CREATE TABLE IF NOT EXISTS collection_jobs(id TEXT PRIMARY KEY,caseId TEXT NOT NULL REFERENCES cases(id),bundleId TEXT,record TEXT NOT NULL);CREATE INDEX IF NOT EXISTS collection_jobs_case ON collection_jobs(caseId);`;
  }
  saveCollectionJob(job: CollectionJob) {
    this.statement(
      'INSERT INTO collection_jobs VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET bundleId=excluded.bundleId,record=excluded.record',
    ).run(job.id, job.caseId, job.bundleId ?? null, JSON.stringify(job));
  }
  getCollectionJob(caseId: string, id: string): CollectionJob | undefined {
    const row = this.statement('SELECT record FROM collection_jobs WHERE caseId=? AND id=?').get(
      caseId,
      id,
    );
    return row ? JSON.parse(String(row.record)) : undefined;
  }
  listCollectionJobs(caseId: string, page: number, pageSize: number) {
    return {
      items: this.statement(
        'SELECT record FROM collection_jobs WHERE caseId=? ORDER BY rowid DESC LIMIT ? OFFSET ?',
      )
        .all(caseId, pageSize, page * pageSize)
        .map((r) => JSON.parse(String(r.record)) as CollectionJob),
      total: Number(
        this.statement('SELECT count(*) as n FROM collection_jobs WHERE caseId=?').get(caseId)!.n,
      ),
    };
  }
  private bundleTables() {
    return `
 CREATE TABLE IF NOT EXISTS acquisition_bundles(id TEXT PRIMARY KEY,caseId TEXT NOT NULL REFERENCES cases(id),reportId TEXT REFERENCES acquisitions(id),record TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS acquisition_bundles_report ON acquisition_bundles(caseId,reportId);
 CREATE TABLE IF NOT EXISTS acquisition_attachments(bundleId TEXT NOT NULL REFERENCES acquisition_bundles(id),rowIndex INTEGER NOT NULL,status TEXT NOT NULL,record TEXT NOT NULL,PRIMARY KEY(bundleId,rowIndex));
 CREATE TABLE IF NOT EXISTS acquisition_runs(id TEXT PRIMARY KEY REFERENCES acquisition_bundles(id),caseId TEXT NOT NULL REFERENCES cases(id),record TEXT NOT NULL);`;
  }
  saveBundle(record: BundleRecord) {
    this.statement(
      'INSERT INTO acquisition_bundles VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET reportId=excluded.reportId,record=excluded.record',
    ).run(record.id, record.caseId, record.reportId ?? null, JSON.stringify(record));
  }
  getBundle(caseId: string, id: string): BundleRecord | undefined {
    const row = this.statement(
      'SELECT record FROM acquisition_bundles WHERE id=? AND caseId=?',
    ).get(id, caseId);
    return row ? JSON.parse(String(row.record)) : undefined;
  }
  listBundles(caseId: string, reportId?: string): BundleRecord[] {
    return this.statement(
      'SELECT record FROM acquisition_bundles WHERE caseId=?' +
        (reportId ? ' AND reportId=?' : '') +
        ' ORDER BY rowid DESC',
    )
      .all(...(reportId ? [caseId, reportId] : [caseId]))
      .map((r) => JSON.parse(String(r.record)));
  }
  saveAttachment(record: AttachmentRecord) {
    this.statement(
      'INSERT INTO acquisition_attachments VALUES(?,?,?,?) ON CONFLICT(bundleId,rowIndex) DO UPDATE SET status=excluded.status,record=excluded.record',
    ).run(record.bundleId, record.index, record.status, JSON.stringify(record));
  }
  listAttachments(
    caseId: string,
    bundleId: string,
    page: number,
    pageSize: number,
    status: string,
  ): AttachmentPage {
    const where =
      ' FROM acquisition_attachments a JOIN acquisition_bundles b ON b.id=a.bundleId WHERE b.caseId=? AND a.bundleId=?' +
      (status ? ' AND a.status=?' : '');
    const args = status ? [caseId, bundleId, status] : [caseId, bundleId];
    const total = Number(this.statement('SELECT count(*) as n' + where).get(...args)!.n);
    const items = this.statement(
      'SELECT a.record' + where + ' ORDER BY a.rowIndex LIMIT ? OFFSET ?',
    )
      .all(...args, pageSize, page * pageSize)
      .map((r) => JSON.parse(String(r.record)));
    return { items, total, page, pageSize };
  }
  saveCollectionRun(record: CollectionRunRecord) {
    this.statement(
      'INSERT INTO acquisition_runs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record',
    ).run(record.id, record.caseId, JSON.stringify(record));
  }
  getCollectionRun(caseId: string, id: string): CollectionRunRecord | undefined {
    const linked = this.statement(
      'SELECT record FROM collection_jobs WHERE caseId=? AND bundleId=?',
    ).get(caseId, id);
    if (linked) {
      const job = JSON.parse(String(linked.record)) as CollectionJob;
      return {
        ...job,
        origin: 'local',
        stdoutPath: job.directory ? join(job.directory, 'stdout.log') : undefined,
        stderrPath: job.directory ? join(job.directory, 'stderr.log') : undefined,
      };
    }

    const row = this.statement('SELECT record FROM acquisition_runs WHERE id=? AND caseId=?').get(
      id,
      caseId,
    );
    return row ? JSON.parse(String(row.record)) : undefined;
  }
  listCases(): CaseRecord[] {
    return this.lookups.cases.all().map((row) => this.caseRow(row));
  }
  private caseRow({ archivedAt, ...row }: Record<string, unknown>): CaseRecord {
    return { ...row, ...(archivedAt ? { archivedAt } : {}) } as CaseRecord;
  }
  saveSearch(record: SearchRun): void {
    this.statement(
      'INSERT INTO search_runs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record',
    ).run(record.id, record.evidenceId, JSON.stringify(record));
  }
  getSearch(id: string): SearchRun | undefined {
    const row = this.statement('SELECT record FROM search_runs WHERE id=?').get(id);
    return row ? JSON.parse(String(row.record)) : undefined;
  }
  listSearches(evidenceId: string): SearchRun[] {
    return this.statement('SELECT record FROM search_runs WHERE evidenceId=? ORDER BY rowid DESC')
      .all(evidenceId)
      .map((row) => JSON.parse(String(row.record)) as SearchRun);
  }
  pageSearches(evidenceId: string, page: number, pageSize: number) {
    const total = Number(
      this.statement('SELECT count(*) AS total FROM search_runs WHERE evidenceId=?').get(
        evidenceId,
      )!.total,
    );
    const items = this.statement(
      'SELECT record FROM search_runs WHERE evidenceId=? ORDER BY rowid DESC LIMIT ? OFFSET ?',
    )
      .all(evidenceId, pageSize, page * pageSize)
      .map((row) => JSON.parse(String(row.record)) as SearchRun);
    return { items, total };
  }
  private bookmarkTable() {
    return `CREATE TABLE IF NOT EXISTS case_bookmarks (
      id TEXT PRIMARY KEY, caseId TEXT NOT NULL REFERENCES cases(id),
      evidenceId TEXT NOT NULL REFERENCES evidence(id), nodeId TEXT NOT NULL,
      createdAt TEXT NOT NULL, record TEXT NOT NULL, UNIQUE(caseId, evidenceId, nodeId)
    ); CREATE INDEX IF NOT EXISTS case_bookmarks_time ON case_bookmarks(caseId, createdAt DESC, id);`;
  }
  private bookmarkRows(caseId: string, id?: string): CaseBookmark[] {
    return this.statement(
      `SELECT b.record, e.name, e.detachedAt FROM case_bookmarks b
       JOIN evidence e ON e.id=b.evidenceId AND e.caseId=b.caseId
       WHERE b.caseId=? ${id === undefined ? '' : 'AND b.id=?'} ORDER BY b.createdAt DESC, b.id`,
    )
      .all(...(id === undefined ? [caseId] : [caseId, id]))
      .map((row) => ({
        ...(JSON.parse(String(row.record)) as CaseBookmark),
        evidenceName: String(row.name),
        detached: row.detachedAt != null,
      }));
  }
  listBookmarks(caseId: string): CaseBookmark[] {
    return this.bookmarkRows(caseId);
  }
  getBookmark(caseId: string, id: string): CaseBookmark | undefined {
    return this.bookmarkRows(caseId, id)[0];
  }
  insertBookmark(record: CaseBookmark): CaseBookmark {
    const row = this.statement(
      `INSERT INTO case_bookmarks (id,caseId,evidenceId,nodeId,createdAt,record)
       VALUES (?,?,?,?,?,?) ON CONFLICT(caseId,evidenceId,nodeId) DO NOTHING RETURNING id`,
    ).get(
      record.id,
      record.caseId,
      record.evidenceId,
      record.file.nodeId,
      record.createdAt,
      JSON.stringify(record),
    );
    if (row) return record;
    const existing = this.statement(
      'SELECT id FROM case_bookmarks WHERE caseId=? AND evidenceId=? AND nodeId=?',
    ).get(record.caseId, record.evidenceId, record.file.nodeId);
    return this.getBookmark(record.caseId, String(existing!.id))!;
  }
  updateBookmark(record: CaseBookmark): void {
    this.statement('UPDATE case_bookmarks SET record=? WHERE caseId=? AND id=?').run(
      JSON.stringify(record),
      record.caseId,
      record.id,
    );
  }
  removeBookmark(caseId: string, id: string): void {
    this.statement('DELETE FROM case_bookmarks WHERE caseId=? AND id=?').run(caseId, id);
  }
  getCase(id: string): CaseRecord | undefined {
    const row = this.lookups.case.get(id);
    return row ? this.caseRow(row) : undefined;
  }
  insertCase(record: CaseRecord): void {
    this.statement('INSERT INTO cases (id,name,createdAt) VALUES (?, ?, ?)').run(
      record.id,
      record.name,
      record.createdAt,
    );
  }
  renameCase(id: string, name: string): void {
    this.statement('UPDATE cases SET name=? WHERE id=?').run(name, id);
  }
  setCaseArchivedAt(id: string, time: string | null): void {
    this.statement('UPDATE cases SET archivedAt=? WHERE id=?').run(time, id);
  }
  evidenceCounts(): Record<string, number> {
    return Object.fromEntries(
      this.statement(
        'SELECT caseId,count(*) AS n FROM evidence WHERE detachedAt IS NULL GROUP BY caseId',
      )
        .all()
        .map((row) => [String(row.caseId), Number(row.n)]),
    );
  }
  listEvidence(caseId?: string): EvidenceRecord[] {
    const rows =
      caseId === undefined
        ? this.lookups.sources.all()
        : this.statement('SELECT * FROM evidence WHERE caseId=? ORDER BY createdAt,id').all(caseId);
    return rows.map((row) => this.evidenceRow(row));
  }
  getEvidence(id: string): EvidenceRecord | undefined {
    const row = this.lookups.evidence.get(id);
    return row ? this.evidenceRow(row) : undefined;
  }
  private evidenceRow({ detachedAt, ...row }: Record<string, unknown>): EvidenceRecord {
    return {
      ...row,
      ...(detachedAt ? { detachedAt } : {}),
      sourceFingerprint: row.sourceFingerprint ? JSON.parse(row.sourceFingerprint as string) : null,
    } as EvidenceRecord;
  }
  setEvidenceDetachedAt(id: string, time: string | null): void {
    this.statement('UPDATE evidence SET detachedAt=? WHERE id=?').run(time, id);
  }
  insertEvidence(record: EvidenceRecord): void {
    this.statement(
      'INSERT INTO evidence (id, caseId, name, sourcePath, kind, createdAt, sourceFingerprint) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      record.id,
      record.caseId,
      record.name,
      record.sourcePath,
      record.kind,
      record.createdAt,
      record.sourceFingerprint ? JSON.stringify(record.sourceFingerprint) : null,
    );
  }
  initializeEvidenceFingerprint(id: string, fingerprint: SourceFingerprint): void {
    this.statement(
      'UPDATE evidence SET sourceFingerprint=? WHERE id=? AND sourceFingerprint IS NULL',
    ).run(JSON.stringify(fingerprint), id);
  }
  listAcquisitions(caseId?: string): AcquisitionRecord[] {
    const rows =
      caseId === undefined
        ? this.lookups.acquisitions.all()
        : this.statement('SELECT record FROM acquisitions WHERE caseId=? ORDER BY rowid DESC').all(
            caseId,
          );
    return rows.map((row) => JSON.parse(row.record as string) as AcquisitionRecord);
  }
  insertAcquisition(record: AcquisitionRecord, raw: string): void {
    this.statement('INSERT INTO acquisitions VALUES (?, ?, ?, ?)').run(
      record.id,
      record.caseId,
      JSON.stringify(record),
      raw,
    );
  }
  getAcquisitionRecord(caseId: string, id: string): AcquisitionRecord | undefined {
    const row = this.statement('SELECT record FROM acquisitions WHERE id=? AND caseId=?').get(
      id,
      caseId,
    );
    return row ? (JSON.parse(String(row.record)) as AcquisitionRecord) : undefined;
  }
  getAcquisition(
    caseId: string,
    id: string,
  ): { record: AcquisitionRecord; raw: string } | undefined {
    const row = this.statement('SELECT record, raw FROM acquisitions WHERE id=? AND caseId=?').get(
      id,
      caseId,
    );
    return row
      ? { record: JSON.parse(row.record as string) as AcquisitionRecord, raw: row.raw as string }
      : undefined;
  }
  insertEvidenceOperation(record: EvidenceOperationRecord): void {
    this.statement('INSERT INTO evidence_operations VALUES(?,?,?,?)').run(
      record.id,
      record.evidenceId,
      record.finishedAt,
      this.exports.encodeEvidence(record),
    );
  }
  beginEvidenceHash(record: EvidenceHashRecord): void {
    this.hashJournal ??= new EvidenceHashJournal(this.hashJournalPath);
    this.hashJournal.begin(record);
  }
  clearPendingEvidenceHash(id: string): void {
    this.hashJournal?.clear(id);
  }
  listInterruptedEvidenceHashes(): EvidenceHashRecord[] {
    return this.statement(
      `SELECT record FROM evidence_operations
      WHERE CASE WHEN json_valid(record) THEN json_extract(record,'$.mode')='evidence-hash'
        AND json_extract(record,'$.result.state')='interrupted' END
      ORDER BY finishedAt,id`,
    )
      .all()
      .map((row) => JSON.parse(String(row.record)) as EvidenceHashRecord);
  }
  listEvidenceOperations(
    evidenceId: string,
    page: number,
    pageSize: number,
  ): EvidenceOperationPage {
    const total = Number(
      this.statement('SELECT count(*) AS total FROM evidence_operations WHERE evidenceId=?').get(
        evidenceId,
      )?.total,
    );
    const items = this.statement(
      'SELECT record FROM evidence_operations WHERE evidenceId=? ORDER BY finishedAt DESC,id DESC LIMIT ? OFFSET ?',
    )
      .all(evidenceId, pageSize, page * pageSize)
      .map((row) => this.exports.evidence(String(row.record)));
    return { items, total, page, pageSize };
  }
  close(): void {
    try {
      this.hashJournal?.close();
    } finally {
      this.database.close();
    }
  }
  insertFileOperation(record: FileOperationRecord): void {
    this.exports.insertFile(record);
  }
  listFileOperations(
    caseId: string,
    evidenceId: string | undefined,
    page: number,
    pageSize: number,
  ): FileOperationPage {
    const baselines = new Map<string, unknown>();
    const filter = evidenceId === undefined ? 'caseId=?' : 'caseId=? AND evidenceId=?';
    const args = evidenceId === undefined ? [caseId] : [caseId, evidenceId];
    const total = Number(
      this.statement(`SELECT count(*) AS total FROM file_operations WHERE ${filter}`).get(...args)
        ?.total,
    );
    const items = this.statement(
      `SELECT record FROM file_operations WHERE ${filter} ORDER BY finishedAt DESC, id DESC LIMIT ? OFFSET ?`,
    )
      .all(...args, pageSize, page * pageSize)
      .map((row) => this.exports.file(String(row.record), baselines));
    return { items, total, page, pageSize };
  }
}
