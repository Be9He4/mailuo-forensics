import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite';
import { createHash } from 'node:crypto';
import type { WechatFilter, WechatPage, WechatRow, WechatRun, WechatTable } from '@contracts';
import { invariant } from '@domain/errors';

const names: Record<WechatTable, RegExp> = {
  contacts: /^contact$/i,
  sessions: /^(session|sessiontable)$/i,
  messages: /^(msg|msg_[a-f0-9]{32})$/i,
};
const id = (value: string) => '"' + value.replaceAll('"', '""') + '"';
const timeUnit = (col: string) =>
  `CASE WHEN typeof(${col}) <> 'integer' THEN NULL
  WHEN ${col} BETWEEN -62135596800 AND 99999999999 THEN 'seconds'
  WHEN ${col} BETWEEN 100000000000 AND 253402300799999 THEN 'milliseconds' END`;
const sqlTime = (col: string) =>
  `(CASE (${timeUnit(col)}) WHEN 'seconds' THEN ${col} * 1000 WHEN 'milliseconds' THEN ${col} END)`;
const asString = (value: SQLOutputValue | undefined) =>
  typeof value === 'bigint' || typeof value === 'string' ? String(value) : null;

function catalog(db: DatabaseSync, kind: WechatTable) {
  return (
    db.prepare('PRAGMA table_list').all() as {
      name: string;
      schema: string;
      type: string;
      wr: number;
    }[]
  )
    .filter(
      (table) =>
        table.type === 'table' &&
        table.schema === 'main' &&
        table.wr === 0 &&
        names[kind].test(table.name),
    )
    .flatMap(({ name }) => {
      const columns = (
        db.prepare('SELECT name FROM pragma_table_info(?)').all(name) as { name: string }[]
      ).map((column) => column.name);
      const map = (...aliases: string[]) => {
        for (const alias of aliases) {
          const column = columns.find((c) => c.toLowerCase() === alias.toLowerCase());
          if (column) return id(column);
        }
        return 'NULL';
      };
      const rowId = ['rowid', '_rowid_', 'oid'].find(
        (alias) => !columns.some((c) => c.toLowerCase() === alias),
      );
      const local = map('localId', 'local_id'),
        server = map('MsgSvrID', 'server_id');
      const session = map('StrTalker', 'UserName', 'usrName', 'Talker', 'conversation');
      const text =
        kind === 'contacts'
          ? map('NickName', 'nick_name', 'Remark')
          : kind === 'sessions'
            ? map('Content', 'Summary', 'LastMessage', 'last_msg_content')
            : map('StrContent', 'message_content', 'Content');
      const outgoing = map('IsSender', 'is_send');
      const explicitSender = map('Sender', 'FromUserName', 'real_sender_id');
      const sender =
        kind === 'messages' &&
        explicitSender === 'NULL' &&
        session !== 'NULL' &&
        outgoing !== 'NULL'
          ? `CASE WHEN ${outgoing} = 0 AND typeof(${session}) = 'text' AND ${session} NOT LIKE '%@chatroom' THEN ${session} END`
          : explicitSender;
      const time = map('CreateTime', 'create_time', 'nTime', 'LastTimestamp', 'last_timestamp');
      const attachment = map('AttachmentPath', 'ImgPath', 'FilePath', 'attachment_path');
      if (
        !rowId ||
        (kind === 'messages' ? local === 'NULL' && server === 'NULL' : session === 'NULL')
      )
        return [];
      return [
        { name, row: id(rowId), local, server, session, text, sender, outgoing, time, attachment },
      ];
    });
}
export function withDatabase<T>(path: string, run: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(path, {
    readOnly: true,
    allowExtension: false,
    enableDoubleQuotedStringLiterals: false,
  });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY');
    return run(db);
  } finally {
    db.close();
  }
}
export function detectTables(path: string) {
  return withDatabase(path, (db) => {
    const check = db.prepare('PRAGMA quick_check(1)').get();
    invariant(check?.quick_check === 'ok', 'WECHAT_INTEGRITY', '副本 SQLite 完整性校验未通过');
    const tables = (Object.keys(names) as WechatTable[]).filter((kind) => catalog(db, kind).length);
    invariant(tables.length, 'WECHAT_SCHEMA', '数据库中没有受支持的微信表和记录标识');
    return tables;
  });
}
export function wechatStatistics(
  path: string,
  tables: readonly WechatTable[],
  signal: AbortSignal,
) {
  return withDatabase(path, (db) =>
    Object.fromEntries(
      tables.map((kind) => {
        const tables = catalog(db, kind);
        invariant(tables.length, 'WECHAT_SCHEMA', '统计所需的源表不属于当前副本');
        let count = 0n;
        for (const table of tables) {
          signal.throwIfAborted();
          const stmt = db.prepare('SELECT count(*) AS n FROM ' + id(table.name));
          stmt.setReadBigInts(true);
          count += stmt.get()?.n as bigint;
        }
        return [kind, String(count)];
      }),
    ),
  );
}
export function queryWechat(
  path: string,
  run: WechatRun,
  kind: WechatTable,
  filter: WechatFilter = {},
  page = 0,
  exact?: { table: string; rowId: string },
): WechatPage {
  return withDatabase(path, (db) => {
    const params: SQLInputValue[] = [];
    const parsed = catalog(db, kind).filter((t) => !exact || exact.table === t.name);
    invariant(parsed.length, 'WECHAT_SCHEMA', '副本没有对应的受支持表');
    const hash = filter.session ? createHash('md5').update(filter.session).digest('hex') : '';
    const queries = parsed.flatMap((t) => {
      const hashedSession = t.name.toLowerCase().startsWith('msg_')
        ? t.name.slice(4).toLowerCase()
        : null;
      if (filter.session && hashedSession && hash !== hashedSession) return [];
      const clauses: string[] = [];
      const match = (expr: string, value: SQLInputValue | undefined) => {
        if (value !== undefined) {
          clauses.push(expr);
          params.push(value);
        }
      };
      if (!hashedSession) match(`${t.session} = ?`, filter.session);
      match(`instr(lower(CAST(${t.text} AS TEXT)), lower(?)) > 0`, filter.keyword || undefined);
      match(`CAST(${t.sender} AS TEXT) = ?`, filter.sender || undefined);
      match(`${sqlTime(t.time)} >= ?`, filter.from ? Date.parse(filter.from) : undefined);
      match(`${sqlTime(t.time)} <= ?`, filter.to ? Date.parse(filter.to) : undefined);
      match(`${t.row} = ?`, exact ? BigInt(exact.rowId) : undefined);
      const castText = (col: string) =>
        `CASE WHEN typeof(${col}) = 'text' THEN substr(${col},1,65536) END`;
      return [
        `SELECT '${t.name}' AS tab,${t.row} AS rid,${t.local} AS lid,${t.server} AS sid,
        ${hashedSession ? `'${hashedSession}'` : t.session} AS session,${t.sender} AS sender,
        ${t.outgoing} AS outgoing,${castText(t.text)} AS body,${t.time} AS stamp,${sqlTime(t.time)} AS ts, ${timeUnit(t.time)} AS unit,
        CASE WHEN typeof(${t.text}) = 'blob' THEN 'binary' WHEN typeof(${t.text}) <> 'text' THEN 'missing'
          WHEN length(${t.text}) > 65536 THEN 'truncated' ELSE 'plain' END AS body_status,
        CASE WHEN typeof(${t.attachment}) = 'text' AND length(${t.attachment}) <= 4096 THEN ${t.attachment} END AS attachment FROM ${id(t.name)}${clauses.length ? ' WHERE ' + clauses.join(' AND ') : ''}`,
      ];
    });
    if (!queries.length) return { rows: [], hasNext: false };
    // A single SQLite statement has a bounded number of UNION terms.
    invariant(queries.length <= 400, 'WECHAT_TABLE_LIMIT', '消息分表超过 400 个，请先按会话筛选');
    const stmt = db.prepare(
      queries.join(' UNION ALL ') + ' ORDER BY ts DESC, tab, rid LIMIT 51 OFFSET ?',
    );
    stmt.setReadBigInts(true);
    const raw = stmt.all(...params, page * 50);
    const rows = raw.slice(0, 50).map((row): WechatRow => {
      const rowId = String(row.rid),
        localId = asString(row.lid),
        msgSvrId = asString(row.sid);
      const original = asString(row.stamp ?? undefined);
      return {
        rowId,
        localId,
        msgSvrId,
        session: asString(row.session),
        sender: asString(row.sender),
        outgoing: row.outgoing === 0n ? false : row.outgoing === 1n ? true : null,
        text: asString(row.body),
        textStatus:
          row.body_status === 'plain' ||
          row.body_status === 'truncated' ||
          row.body_status === 'binary'
            ? row.body_status
            : 'missing',
        attachment: asString(row.attachment),
        time:
          original === null
            ? null
            : {
                original,
                unit: row.unit === 'seconds' || row.unit === 'milliseconds' ? row.unit : 'unknown',
              },
        sourceRef: {
          ...run.database.source,
          table: String(row.tab),
          rowId,
          recordBasis: 'sqlite-record',
          recordKeys: {
            ...(localId === null ? {} : { localId }),
            ...(msgSvrId === null ? {} : { MsgSvrID: msgSvrId }),
          },
          limitation: '原库表及 SQLite rowid；保留源业务主键，不推定磁盘位置',
        },
      };
    });
    return { rows, hasNext: raw.length > 50 };
  });
}
