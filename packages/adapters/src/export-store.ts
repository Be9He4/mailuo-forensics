import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { AppError, invariant } from '@domain/errors';
import type { ExportStorePort } from '@domain/ports';
import type {
  BatchResult,
  DirectoryExportRecord,
  ExportItem,
  ExportRow,
  ExportSection,
  FileOperationRecord,
  EvidenceOperationRecord,
  EvidenceRecord,
  requestSchema,
  OperationResultMap,
} from '@contracts';

const tables = {
  items: 'export_batch_items',
  directories: 'export_directories',
  issues: 'export_issues',
} as const;
export const exportTables = `
CREATE TABLE IF NOT EXISTS operation_baselines(id TEXT PRIMARY KEY, record TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS export_batches(id TEXT PRIMARY KEY, evidenceId TEXT NOT NULL REFERENCES evidence(id),
 baselineRef TEXT NOT NULL REFERENCES operation_baselines(id), state TEXT NOT NULL, record TEXT);
CREATE INDEX IF NOT EXISTS export_batches_source ON export_batches(evidenceId,id);
${Object.values(tables)
  .map(
    (table) => `CREATE TABLE IF NOT EXISTS ${table}(
 batchId TEXT NOT NULL REFERENCES export_batches(id), idx INTEGER NOT NULL,record TEXT NOT NULL,
 ${table === tables.items ? 'operationId TEXT REFERENCES file_operations(id),' : ''}
 PRIMARY KEY(batchId,idx)) WITHOUT ROWID;`,
  )
  .join('\n')}
`;

type HistoryRequest = Extract<
  ReturnType<typeof requestSchema.parse>,
  {
    operation:
      | 'files.operationSummaries'
      | 'evidence.operationSummaries'
      | 'files.operationDetail'
      | 'evidence.operationDetail'
      | 'exports.items';
  }
>;
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

export class ExportStore implements ExportStorePort {
  constructor(
    private db: DatabaseSync,
    private statement: (sql: string) => ReturnType<DatabaseSync['prepare']>,
  ) {}
  private transaction<T>(work: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw e;
    }
  }
  private saveBaseline(value: unknown) {
    const text = JSON.stringify(value);
    const id = digest(text);
    this.statement('INSERT OR IGNORE INTO operation_baselines VALUES(?,?)').run(id, text);
    return id;
  }
  private baseline(id: string) {
    const text = this.statement('SELECT record FROM operation_baselines WHERE id=?').get(
      id,
    )?.record;
    invariant(
      typeof text === 'string' && digest(text) === id,
      'BASELINE_MISSING',
      '操作基线缺失或已更改',
    );
    return JSON.parse(text) as unknown;
  }
  begin(id: string, evidenceId: string, baseline: unknown) {
    this.transaction(() =>
      this.statement("INSERT INTO export_batches VALUES(?,?,?,'running',NULL)").run(
        id,
        evidenceId,
        this.saveBaseline(baseline),
      ),
    );
  }
  finish(id: string, result: BatchResult, directory?: DirectoryExportRecord) {
    const { items: _items, directories: _dirs, issues: _issues, ...summary } = result;
    this.transaction(() => {
      const updated = this.statement('UPDATE export_batches SET state=?,record=? WHERE id=?').run(
        result.state,
        JSON.stringify(summary),
        id,
      );
      invariant(updated.changes === 1, 'EXPORT_INDEX', '找不到批次记录');
      if (directory) {
        invariant(directory.id === id, 'EXPORT_INDEX', '目录导出记录与批次不匹配');
        this.statement('INSERT INTO evidence_operations VALUES(?,?,?,?)').run(
          id,
          directory.evidenceId,
          directory.finishedAt,
          this.encodeEvidence(directory),
        );
      }
    });
  }
  append(id: string, section: ExportSection, start: number, rows: ExportRow[]) {
    if (!rows.length) return;
    const insert = this.statement(`INSERT INTO ${tables[section]}(batchId,idx,record) VALUES(?,?,?)
 ON CONFLICT(batchId,idx) DO UPDATE SET record=excluded.record`);
    this.transaction(() =>
      rows.forEach((row, i) => insert.run(id, start + i, JSON.stringify(row))),
    );
  }
  // A successful operation and its index entry are committed together. No transaction spans a native call.
  insertFile(record: FileOperationRecord) {
    this.transaction(() => {
      const { baseline, ...body } = record;
      const batch = record.batch;
      const ref =
        batch &&
        this.statement('SELECT baselineRef FROM export_batches WHERE id=? AND evidenceId=?').get(
          batch.id,
          record.evidenceId,
        )?.baselineRef;
      const stored =
        baseline === undefined
          ? body
          : { ...body, baselineRef: ref ?? this.saveBaseline(baseline) };
      this.statement('INSERT INTO file_operations VALUES(?,?,?,?,?)').run(
        record.id,
        record.caseId,
        record.evidenceId,
        record.finishedAt,
        JSON.stringify(stored),
      );
      if (batch && ref)
        invariant(
          this.statement(
            'UPDATE export_batch_items SET operationId=? WHERE batchId=? AND idx=? AND operationId IS NULL',
          ).run(record.id, batch.id, batch.index).changes === 1,
          'EXPORT_INDEX',
          '批次明细不存在或已提交',
        );
    });
  }
  file(text: string, baselines = new Map<string, unknown>()) {
    const { baselineRef, ...record } = JSON.parse(text) as FileOperationRecord & {
      baselineRef?: string;
    };
    if (baselineRef) {
      if (!baselines.has(baselineRef)) baselines.set(baselineRef, this.baseline(baselineRef));
      record.baseline = baselines.get(baselineRef);
    }
    return record;
  }
  encodeEvidence(record: EvidenceOperationRecord) {
    if (record.mode !== 'directory-export') return JSON.stringify(record);
    const ref = this.statement(
      'SELECT baselineRef FROM export_batches WHERE id=? AND evidenceId=?',
    ).get(record.id, record.evidenceId)?.baselineRef;
    if (!ref) return JSON.stringify(record);
    const { baseline: _baseline, result, ...header } = record;
    const { items: _items, directories: _dirs, issues: _issues, ...summary } = result;
    return JSON.stringify({ ...header, baselineRef: ref, result: summary });
  }
  evidence(text: string) {
    const { baselineRef, ...record } = JSON.parse(text) as EvidenceOperationRecord & {
      baselineRef?: string;
    };
    if (baselineRef && record.mode === 'directory-export') {
      record.baseline = this.baseline(baselineRef);
      record.result.items = Array.from(this.items(record.id, true));
      record.result.directories = Array.from(
        this.rows(record.id, 'directories'),
      ) as BatchResult['directories'];
      record.result.issues = Array.from(this.rows(record.id, 'issues')) as BatchResult['issues'];
    }
    return record;
  }
  private read(
    id: string,
    section: ExportSection,
    start: number,
    count: number,
    legacy = false,
  ): ExportRow[] {
    if (section !== 'items')
      return this.statement(
        `SELECT record FROM ${tables[section]} WHERE batchId=? AND idx>=? ORDER BY idx LIMIT ?`,
      )
        .all(id, start, count)
        .map((row) => JSON.parse(String(row.record)) as ExportRow);
    const rows = this.statement(
      `SELECT i.record,i.idx, i.operationId,b.baselineRef, f.record AS op FROM export_batch_items i
 JOIN export_batches b ON b.id=i.batchId LEFT JOIN file_operations f ON f.id=i.operationId AND f.evidenceId=b.evidenceId
 WHERE i.batchId=? AND i.idx>=? ORDER BY i.idx LIMIT ?`,
    ).all(id, start, count);
    let baseline: unknown;
    return rows.map((row) => {
      const item = JSON.parse(String(row.record)) as ExportItem;
      invariant(item.index === row.idx, 'EXPORT_INDEX', '批次序号不一致');
      if (row.operationId) {
        invariant(row.op, 'EXPORT_INDEX', '批次文件记录缺失');
        const { baselineRef, ...op } = JSON.parse(String(row.op)) as FileOperationRecord & {
          baselineRef: string;
        };
        invariant(
          op.batch?.id === id &&
            op.batch.index === item.index &&
            row.baselineRef === baselineRef &&
            op.id === row.operationId,
          'EXPORT_INDEX',
          '批次文件引用不匹配',
        );
        if (legacy) op.baseline = baseline ??= this.baseline(baselineRef);
        item.operation = legacy ? op : Object.assign(op, { baselineRef });
        item.state = op.state;
        item.historySaved = true;
      }
      return item;
    });
  }
  *rows(id: string, section: ExportSection, legacy = false) {
    for (let start = 0; ; start += 500) {
      const page = this.read(id, section, start, 500, legacy);
      yield* page;
      if (page.length < 500) return;
    }
  }
  items(id: string, legacy = false) {
    return this.rows(id, 'items', legacy) as Iterable<ExportItem>;
  }
  history(
    evidence: EvidenceRecord,
    req: HistoryRequest,
  ): OperationResultMap[HistoryRequest['operation']] {
    const file = req.operation.startsWith('files.');
    const table = file ? 'file_operations' : 'evidence_operations';
    const args = file ? [evidence.id, evidence.caseId] : [evidence.id];
    const where = file ? 'evidenceId=? AND caseId=?' : 'evidenceId=?';
    if (req.operation === 'exports.items') {
      const { section, id, page, pageSize } = req;
      const offset = page * pageSize;
      if (
        this.statement('SELECT 1 FROM export_batches WHERE id=? AND evidenceId=?').get(
          id,
          evidence.id,
        )
      ) {
        const total = Number(
          this.statement(`SELECT count(*) AS n FROM ${tables[section]} WHERE batchId=?`).get(id)!.n,
        );
        return { page, pageSize, total, items: this.read(id, section, offset, pageSize) };
      }
      // Old v10 rows remain byte-identical, including the original baseline.
      const path = '$.result.' + section;
      const row = this.statement(
        "SELECT json_array_length(record,?) AS n FROM evidence_operations WHERE id=? AND evidenceId=? AND json_extract(record,'$.mode')='directory-export'",
      ).get(path, id, evidence.id);
      if (!row) throw new AppError('OPERATION_NOT_FOUND', '找不到此批次');
      const items = this.statement(
        'SELECT j.value FROM evidence_operations o, json_each(o.record,?) j WHERE o.id=? AND o.evidenceId=? LIMIT ? OFFSET ?',
      )
        .all(path, id, evidence.id, pageSize, offset)
        .map((r) => JSON.parse(String(r.value)) as ExportRow);
      return { page, pageSize, total: Number(row.n ?? 0), items };
    }
    const header = "json_remove(record,'$.result.items','$.result.directories','$.result.issues')";
    if ('id' in req) {
      const row = this.statement(
        `SELECT ${file ? 'record' : header} AS record FROM ${table} WHERE ${where} AND id=?`,
      ).get(...args, req.id);
      if (!row) throw new AppError('OPERATION_NOT_FOUND', '找不到此检材的操作记录');
      if (file) return this.file(String(row.record));
      const { baselineRef, ...value } = JSON.parse(String(row.record));
      if (baselineRef) value.baseline = this.baseline(baselineRef);
      return value;
    }
    const { page, pageSize } = req;
    const total = Number(
      this.statement(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get(...args)!.n,
    );
    const projection = file
      ? "json_remove(record,'$.baseline','$.context','$.result.engine','$.result.source','$.result.node.raw','$.result.readFaults')"
      : `json_remove(${header},'$.baseline','$.result.engine','$.result.readFaults')`;
    const items = this.statement(
      `SELECT ${projection} AS record FROM ${table} WHERE ${where} ORDER BY finishedAt DESC,id DESC LIMIT ? OFFSET ?`,
    )
      .all(...args, pageSize, page * pageSize)
      .map((row) => JSON.parse(String(row.record)));
    return { items, total, page, pageSize };
  }
}
