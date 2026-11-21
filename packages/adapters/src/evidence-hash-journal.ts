import { DatabaseSync } from 'node:sqlite';
import type { EvidenceHashRecord } from '@contracts';

function exited(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/** Tracks admitted whole-evidence hashes until their terminal history is committed. */
export class EvidenceHashJournal {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    try {
      this.db.exec('PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;');
      const version = this.db.prepare('PRAGMA user_version').get()?.user_version;
      if (version !== 0 && version !== 1) throw new Error('整检材哈希任务登记版本不受支持');
      this.db.exec(`CREATE TABLE IF NOT EXISTS pending_hashes (
        id TEXT PRIMARY KEY, owner INTEGER NOT NULL CHECK(owner > 0), record TEXT NOT NULL
      ); PRAGMA user_version=1;`);
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  begin(record: EvidenceHashRecord) {
    const pending: EvidenceHashRecord = {
      ...record,
      result: {
        state: 'interrupted',
        algorithm: 'SHA-256',
        errorCode: 'TASK_INTERRUPTED',
        error: '原进程已退出，未提交哈希终态。读取进度和摘要未知，可重新发起哈希',
      },
    };
    this.db
      .prepare('INSERT INTO pending_hashes VALUES(?,?,?)')
      .run(record.id, process.pid, JSON.stringify(pending));
  }

  clear(id: string) {
    this.db.prepare('DELETE FROM pending_hashes WHERE id=?').run(id);
  }

  reconcile(save: (record: EvidenceHashRecord) => void) {
    for (const row of this.db.prepare('SELECT id,owner,record FROM pending_hashes').all()) {
      if (typeof row.owner !== 'number' || !Number.isSafeInteger(row.owner) || row.owner <= 0)
        throw new Error('整检材哈希任务的进程身份无效');
      if (!exited(row.owner)) continue;
      const record = JSON.parse(String(row.record)) as EvidenceHashRecord;
      if (
        record.id !== row.id ||
        record.mode !== 'evidence-hash' ||
        record.result.state !== 'interrupted'
      )
        throw new Error('整检材哈希任务登记与记录不符');
      save({ ...record, finishedAt: new Date().toISOString(), historySaved: true });
      this.clear(record.id);
    }
  }

  close() {
    this.db.close();
  }
}
