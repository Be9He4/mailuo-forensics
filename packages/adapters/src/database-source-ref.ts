import { sourceRefSchema, type NativeSource, type SourceRef } from '@contracts';

export function databaseSource(
  source: NativeSource,
  displayPath: string,
  database: string,
): Pick<SourceRef, 'evidenceId' | 'nodeId' | 'displayPath' | 'database' | 'partitionId'> {
  return {
    evidenceId: source.evidenceId,
    nodeId: source.nodeId,
    displayPath,
    database,
    partitionId: /^part:([0-9]+)$/.exec(source.view?.partition?.volumeKey ?? '')?.[1],
  };
}
type DatabaseSource = ReturnType<typeof databaseSource>;

export function sqliteRowSources(
  source: DatabaseSource,
  table: string,
  offset: string,
  size: number,
) {
  return Array.from({ length: size }, (_, i) =>
    sourceRefSchema.parse({
      ...source,
      basis: 'logical-only',
      recordBasis: 'sqlite-record',
      table,
      rowIndex: (BigInt(offset) + BigInt(i)).toString(),
      limitation: '行序号仅对应当前查询的排序与快照；原生未返回 rowid 或物理位置',
    }),
  );
}

export function sqliteRecoverySource(
  source: DatabaseSource,
  row: {
    table: string | null;
    rowid: string | null;
    page: string | null;
    offset: string | null;
    walFrame: string | null;
    overflowPages: string[];
    origin: string;
    link: string;
  },
): SourceRef {
  return sourceRefSchema.parse({
    ...source,
    basis: 'logical-only',
    recordBasis: 'sqlite-recovery',
    table: row.table ?? undefined,
    rowId: row.rowid ?? undefined,
    page: row.page ?? undefined,
    pageOffset: row.offset ?? undefined,
    walFrame: row.walFrame ?? undefined,
    overflowPages: row.overflowPages,
    origin: row.origin,
    link: row.link,
    limitation: '页、页内偏移和 WAL 帧仅定位数据库或伴随文件中的记录，不是检材物理偏移',
  });
}

export function realmRowSource(
  source: DatabaseSource,
  tableNumber: string,
  rowIndex: string,
): SourceRef {
  return sourceRefSchema.parse({
    ...source,
    basis: 'logical-only',
    recordBasis: 'realm-record',
    tableNumber,
    rowIndex,
    limitation: '原生返回表号和行号，未返回物理位置',
  });
}
