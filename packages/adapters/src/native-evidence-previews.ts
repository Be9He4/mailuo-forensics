import { NativeSqliteError } from './native-sqlite-error';
import { z } from 'zod';
import {
  realmDigestSchema,
  realmRowsSchema,
  type RealmReadOptions,
  type RealmReadResult,
} from '@contracts';
import {
  sqliteDigestSchema,
  sqliteRowsSchema,
  sqliteRecoverySchema,
  type SqliteReadOptions,
  type SqliteReadResult,
} from '@contracts';
import type { EvidenceRecord, Preview } from '@contracts';
import type { NativeEvidencePort } from '@domain/ports';
import { AppError, invariant } from '@domain/errors';
import { readBcp } from './native-bcp';
import { readStructuredResult, structuredCommands } from './native-structured-preview';
import type { StructuredPreviewRequest, StructuredPreviewResult } from '@contracts';
import { csvTableSchema, csvDelimiterSchema, type CsvReadResult } from '@contracts';
import {
  databaseSource,
  sqliteRowSources,
  sqliteRecoverySource,
  realmRowSource,
} from './database-source-ref';
import { checked } from './native-evidence-state';
import type { NativeEvidenceAdapter } from './native-evidence';
type PreviewsPort = ReturnType<NativeEvidenceAdapter['previewsPort']>;
export async function bcp(
  port: PreviewsPort,
  evidence: EvidenceRecord,
  request: Parameters<NonNullable<NativeEvidencePort['bcp']>>[1],
) {
  if (request.kind === 'rows' && !port.sessions.has(evidence.id))
    throw new AppError('BCP_EXPIRED', 'BCP所属会话已释放，请重新读取目录');
  const state = await port.state(evidence),
    generation = state.generation;
  port.readable(state);
  invariant(
    (await port.identity(evidence)) === state.identity,
    'SOURCE_CHANGED',
    'BCP登记源身份已变化，不读取旧游标或新来源',
  );
  return readBcp(
    evidence,
    state,
    request,
    (command, args) => port.request(evidence, state, command, args),
    () => port.sessions.get(evidence.id)?.generation === generation,
  );
}
export async function structuredPreview(
  port: PreviewsPort,
  evidence: EvidenceRecord,
  nodeId: string,
  request: StructuredPreviewRequest,
): Promise<StructuredPreviewResult> {
  const entry = port.sessions.get(evidence.id);
  invariant(entry, 'ENGINE_SESSION_CLOSED', '请先打开原生检材并重新选择文件');
  const generation = entry.generation;
  const state = await entry.ready;
  const { imageId, selectedVolume } = state;
  const assertCurrent = () => {
    invariant(
      port.sessions.get(evidence.id)?.generation === generation,
      'ENGINE_SESSION_CLOSED',
      '结构化预览所属会话已释放或刷新',
    );
    port.readable(state);
    invariant(
      state.imageId === imageId && state.selectedVolume === selectedVolume,
      'NODE_CONTEXT',
      '原生文件视图已切换，请重新选择文件',
    );
  };
  assertCurrent();
  await port.fileNode(evidence, state, nodeId);
  assertCurrent();
  const args =
    request.operation === 'files.zipMember'
      ? { imageId, nodeId, memberPath: request.memberPath, maxBytes: request.maxBytes }
      : { imageId, nodeId };
  const raw = await port.request(evidence, state, structuredCommands[request.operation], args);
  assertCurrent();
  return readStructuredResult(
    request,
    raw,
    port.source(evidence, state, nodeId),
    port.displayPath(state, nodeId),
  );
}
export async function csv(
  port: PreviewsPort,
  evidence: EvidenceRecord,
  nodeId: string,
  delimiter: string,
): Promise<CsvReadResult> {
  delimiter = csvDelimiterSchema.parse(delimiter);
  const state = await port.state(evidence);
  port.readable(state);
  const node = await port.fileNode(evidence, state, nodeId);
  const raw = await port.request(evidence, state, 'files csv get', { nodeId, delimiter });
  invariant(
    port.sessions.get(evidence.id)?.generation === state.generation,
    'ENGINE_SESSION_CLOSED',
    'CSV分析所属会话已释放',
  );
  const data = checked(csvTableSchema, raw);
  invariant(
    data.sniffed === (delimiter === 'auto') && (data.sniffed || data.delimiter === delimiter),
    'ENGINE_SCHEMA',
    'CSV实际分隔符与请求不一致',
  );
  const notes = [
    '固定引擎仅按UTF-8宽松解码；非法字节可能替换，未提供编码或引号错误详情。',
    '最多读取前16MiB并返回前50000行；总行数仅限读取窗口，末行可能不完整。',
    '表头保持普通数据行；分隔符自动嗅探是启发式，结果可手动重读核对。',
    '固定解析器可能丢弃文件末尾无换行的空引号字段；空结果不能证明源文件无内容。',
    '读取经原生文件视图；元数据身份不是内容哈希，未重建登记基线。',
  ];
  if (data.rows.some((r) => r.some((v) => v.includes('\uFFFD'))))
    notes.push('结果含替换字符；原生未区分原文字符与解码替换。');
  if (data.rows.some((r) => BigInt(r.length) !== BigInt(data.colCount)))
    notes.push('存在列数不齐的记录，空字段与缺列分别保留。');
  return {
    source: port.source(evidence, state, nodeId),
    node: structuredClone(node),
    readBasis: 'native-file-prefix',
    observedAt: new Date().toISOString(),
    requestedDelimiter: delimiter,
    data,
    notes,
  };
}
export async function realm(
  port: PreviewsPort,
  evidence: EvidenceRecord,
  nodeId: string,
  options: RealmReadOptions,
): Promise<RealmReadResult> {
  const state = await port.state(evidence);
  port.readable(state);
  const node = await port.fileNode(evidence, state, nodeId);
  const args: Record<string, unknown> = { nodeId };
  if (options.kind === 'rows') {
    invariant(options.tableNumber !== undefined, 'REALM_TABLE', '请选择 Realm 表');
    Object.assign(args, {
      tableNumber: BigInt(options.tableNumber),
      offset: BigInt(options.offset ?? '0'),
      limit: options.pageSize ?? 50,
    });
  }
  const raw = await port.request(
    evidence,
    state,
    options.kind === 'schema' ? 'files realm get' : 'files realm rows list',
    args,
  );
  invariant(
    port.sessions.get(evidence.id)?.generation === state.generation,
    'ENGINE_SESSION_CLOSED',
    'Realm 分析所属会话已释放',
  );
  const source = port.source(evidence, state, nodeId);
  if (options.kind === 'schema')
    return {
      kind: 'schema',
      readBasis: 'native-cached-bytes',
      source,
      data: checked(realmDigestSchema, raw),
    };
  const data = checked(realmRowsSchema, raw),
    requestedOffset = options.offset ?? '0',
    effective =
      BigInt(requestedOffset) < BigInt(data.total) ? BigInt(requestedOffset) : BigInt(data.total);
  invariant(
    data.returned === data.rows.length &&
      data.returned <= (options.pageSize ?? 50) &&
      BigInt(data.offset) === effective &&
      data.rows.every(
        (row, i) =>
          row.cells.length === data.columns.length && BigInt(row.index) === effective + BigInt(i),
      ),
    'ENGINE_SCHEMA',
    'Realm 分页的行号、列数或返回条数不一致',
  );
  const ref = databaseSource(source, port.displayPath(state, nodeId), node.name);
  return {
    kind: 'rows',
    readBasis: 'native-cached-bytes',
    source,
    requestedOffset,
    data: {
      ...data,
      rows: data.rows.map((row) => ({
        ...row,
        sourceRef: realmRowSource(ref, options.tableNumber!, row.index),
      })),
    },
  };
}
export async function sqlite(
  port: PreviewsPort,
  evidence: EvidenceRecord,
  nodeId: string,
  options: SqliteReadOptions,
): Promise<SqliteReadResult> {
  const state = await port.state(evidence);
  port.readable(state);
  const node = await port.fileNode(evidence, state, nodeId);
  const args: Record<string, unknown> = {
    nodeId,
    parentId: node.parentId ?? undefined,
    key: options.key,
  };
  if (options.kind === 'rows') {
    invariant(!!options.table, 'SQLITE_TABLE', '请选择表');
    Object.assign(args, {
      table: options.table,
      offset: BigInt(options.offset ?? '0'),
      limit: options.pageSize ?? 50,
      orderBy: options.orderBy,
      descending: options.descending ?? false,
    });
  }
  const raw = await port
    .request(
      evidence,
      state,
      options.kind === 'schema'
        ? 'files sqlite get'
        : options.kind === 'recovery'
          ? 'files sqlite deleted-records list'
          : 'files sqlite rows list',
      args,
    )
    .catch((error: unknown) => {
      if (error instanceof AppError) throw new NativeSqliteError(error, options, node.size);
      throw error;
    });
  invariant(
    port.sessions.get(evidence.id)?.generation === state.generation,
    'ENGINE_SESSION_CLOSED',
    'SQLite 分析所属会话已释放',
  );
  const source = port.source(evidence, state, nodeId);
  const ref = databaseSource(source, port.displayPath(state, nodeId), node.name);
  if (options.kind === 'recovery') {
    const data = checked(sqliteRecoverySchema, raw);
    return {
      kind: 'recovery',
      readBasis: 'native-recovery-read',
      source,
      data: {
        ...data,
        records: data.records.map((row) => ({
          ...row,
          sourceRef: sqliteRecoverySource(ref, row),
        })),
      },
    };
  }
  if (options.kind === 'schema')
    return {
      kind: 'schema',
      source,
      readBasis: 'native-cached-import',
      data: checked(sqliteDigestSchema, raw),
    };
  const data = checked(sqliteRowsSchema, raw);
  invariant(
    !options.orderBy || data.columns.some((c) => c.name === options.orderBy),
    'SQLITE_SORT_COLUMN',
    '排序列不属于所选表；原生结果未使用所请求的排序列',
  );
  invariant(
    data.rows.length === data.returned &&
      data.rows.every((row) => row.length === data.columns.length) &&
      data.returned <= (options.pageSize ?? 50) &&
      BigInt(data.offset) === BigInt(options.offset ?? '0'),
    'ENGINE_SCHEMA',
    'SQLite 分页返回的偏移或条数不一致',
  );
  return {
    kind: 'rows',
    source,
    readBasis: 'native-cached-import',
    data,
    rowSources: sqliteRowSources(ref, options.table!, data.offset, data.rows.length),
  };
}
export async function preview(
  port: PreviewsPort,
  evidence: EvidenceRecord,
  nodeId: string,
  offset: string,
  length: number,
  view?: Awaited<ReturnType<NativeEvidenceAdapter['currentView']>>,
): Promise<Preview> {
  if (!view) {
    await port.state(evidence);
    view = await port.currentView(evidence);
  }
  const { state, assertCurrent } = view;
  assertCurrent();
  const known =
    state.nodes.get(nodeId) ?? (await port.restoreNode(evidence, state, nodeId, assertCurrent));
  invariant(known?.kind === 'file', 'NODE_CONTEXT', '请先在当前会话目录中选择普通文件');
  port.assertNodeInView(state, nodeId);
  const node = port.refreshedFolderNodes.has(known)
    ? await port.fileNode(evidence, state, nodeId, assertCurrent)
    : known;
  invariant(BigInt(offset) <= 18446744073709551615n, 'OFFSET_RANGE', '偏移超过原生 u64 范围');
  const raw = await port.request(
    evidence,
    state,
    'files read',
    {
      nodeId,
      offset: BigInt(offset),
      length,
    },
    undefined,
    true,
    { assertCurrent },
  );
  assertCurrent();
  const bytes = checked(
    z
      .object({
        encoding: z.literal('hex'),
        data: z
          .string()
          .regex(/^(?:[0-9a-fA-F]{2})*$/)
          .max(length * 2),
      })
      .passthrough(),
    raw,
  );
  const buffer = Buffer.from(bytes.data, 'hex');
  const expected =
    BigInt(node.size) > BigInt(offset)
      ? Number(
          BigInt(node.size) - BigInt(offset) < BigInt(length)
            ? BigInt(node.size) - BigInt(offset)
            : BigInt(length),
        )
      : 0;
  invariant(
    buffer.length === expected,
    'SHORT_READ',
    '原生文件范围读取不完整；请重新枚举以核查源变化',
  );
  return {
    path: nodeId,
    size: node.size,
    offset,
    bytesRead: buffer.length,
    hex: bytes.data.toLowerCase(),
    text: buffer.toString('utf8'),
    binary: buffer.includes(0),
    truncated: BigInt(offset) + BigInt(buffer.length) < BigInt(node.size),
    native: port.source(evidence, state, nodeId),
    raw,
  };
}
