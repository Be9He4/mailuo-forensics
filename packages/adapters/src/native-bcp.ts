import { readdir, lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import {
  bcpCatalogSchema,
  bcpPageSchema,
  type BcpCatalogResult,
  type BcpPageResult,
  type BcpSource,
  type EvidenceRecord,
} from '@contracts';
import { AppError, invariant } from '@domain/errors';
type Cursor = NonNullable<BcpPageResult['data']['nextCursor']>;
export type BcpCache = {
  result: BcpCatalogResult;
  generation: number;
  tokens: Map<string, { code: string; cursor: Cursor }>;
};
export type BcpState = {
  generation: number;
  imageId: string;
  rootImageId: string;
  bcp?: BcpCache;
  bcpEpoch?: number;
};
const key = (s: string) => (process.platform === 'win32' ? s.toLowerCase() : s);
function safeName(name: string) {
  invariant(
    !/[\\/:\0]/.test(name) && name !== '.' && name !== '..' && /\.bcp$/i.test(name),
    'BCP_PATH',
    'BCP索引文件名不在登记目录边界内',
  );
}
async function observe(e: EvidenceRecord, generation: number): Promise<BcpSource> {
  const rootStat = await lstat(e.sourcePath);
  invariant(
    rootStat.isDirectory() && !rootStat.isSymbolicLink(),
    'BCP_SOURCE',
    'BCP源必须是登记的普通目录，不跟随根目录链接',
  );
  const root = e.sourcePath,
    entries = await readdir(root, { withFileTypes: true });
  invariant(entries.length <= 10000, 'BCP_LIMIT', 'BCP根目录超过10000个条目');
  const names = entries
    .filter((d) => /\.bcp$/i.test(d.name) || key(d.name) === key('GAB_ZIP_INDEX.xml'))
    .map((d) => d.name)
    .sort();
  const files: BcpSource['files'] = [];
  for (const name of names) {
    const p = join(root, name),
      s = await lstat(p, { bigint: true });
    invariant(
      s.isFile() && !s.isSymbolicLink(),
      'BCP_SOURCE',
      'BCP索引和数据文件必须是登记目录内的普通文件，不跟随链接',
    );
    invariant(key(await realpath(p)) === key(p), 'BCP_SOURCE', 'BCP文件路径不是登记目录原始路径');
    if (key(name) === key('GAB_ZIP_INDEX.xml'))
      invariant(s.size <= 16n * 1024n * 1024n, 'BCP_LIMIT', 'BCP索引超过16MiB');
    files.push({
      name,
      device: String(s.dev),
      fileId: String(s.ino),
      size: String(s.size),
      mtimeNs: String(s.mtimeNs),
    });
  }
  return {
    caseId: e.caseId,
    evidenceId: e.id,
    path: root,
    view: 'original-directory',
    generation,
    readBasis: 'native-live-folder',
    observedAt: new Date().toISOString(),
    indexPresent: files.some((f) => key(f.name) === key('GAB_ZIP_INDEX.xml')),
    metadataSha256: createHash('sha256').update(JSON.stringify(files)).digest('hex'),
    files,
  };
}
function notes(source: BcpSource) {
  return [
    source.indexPresent
      ? '原生报告计数可能来自索引声明；索引存在不证明所有表都有完整声明。'
      : '无索引时原生会扫描BCP文件生成目录；分页也会重新读取目录。',
    '来源为原始目录的实时读取，元数据指纹不是内容哈希；不更新登记基线。',
    '原生每页最多100条，单行最多8MiB，结果还受16MiB传输行上限约束。',
    '原生未报告编码替换详情；无错误记录不等于编码完全正确。',
  ];
}
export async function readBcp(
  e: EvidenceRecord,
  state: BcpState,
  request:
    | { kind: 'catalog' }
    | { kind: 'rows'; snapshotId: string; code: string; cursor?: string | null },
  call: (command: string, args: Record<string, unknown>) => Promise<unknown>,
  current: () => boolean,
): Promise<BcpCatalogResult | BcpPageResult> {
  invariant(
    e.sourceFingerprint?.kind === 'directory' && state.imageId === state.rootImageId,
    'BCP_SOURCE',
    'BCP仅支持原生登记目录的原始视图，请直接登记BCP根目录',
  );
  if (request.kind === 'catalog') {
    const epoch = (state.bcpEpoch = (state.bcpEpoch ?? 0) + 1);
    state.bcp = undefined;
    const before = await observe(e, state.generation),
      data = bcpCatalogSchema.parse(await call('bcp tables list', { imageId: state.imageId }));
    for (const d of data.datasets) for (const f of d.files) safeName(f.name);
    invariant(
      key(await realpath(data.path)) === key(e.sourcePath),
      'BCP_SOURCE',
      '原生目录来源与登记目录不一致',
    );
    const after = await observe(e, state.generation);
    invariant(
      before.metadataSha256 === after.metadataSha256,
      'BCP_SOURCE_CHANGED',
      'BCP源在读取期间发生变化，结果未发布',
    );
    invariant(
      current() && state.bcpEpoch === epoch,
      'BCP_EXPIRED',
      'BCP读取已被替换或所属会话已释放，请重新读取',
    );
    const warnings = notes(after);
    for (const d of data.datasets) {
      if (data.datasets.filter((v) => v.code === d.code).length > 1)
        warnings.push(`表编码重复，固定引擎不能区分同编码目录项：${d.code}`);
      for (const f of d.files)
        if (!after.files.some((v) => key(v.name) === key(f.name)))
          warnings.push(`目录声明文件不存在：${f.name}`);
    }
    const result = { snapshotId: randomUUID(), source: after, data, notes: [...new Set(warnings)] };
    state.bcp = { result, generation: state.generation, tokens: new Map() };
    return structuredClone(result);
  }
  const cache = state.bcp;
  invariant(
    cache &&
      cache.result.snapshotId === request.snapshotId &&
      cache.generation === state.generation,
    'BCP_EXPIRED',
    'BCP快照已失效，请重新读取目录',
  );
  const datasets = cache.result.data.datasets.filter((d) => d.code === request.code);
  invariant(
    datasets.length === 1,
    'BCP_TABLE',
    datasets.length ? '表编码重复，不能将第一个匹配项冒充所选表' : '表编码不属于此BCP目录',
  );
  const dataset = datasets[0];
  const token = request.cursor ? cache.tokens.get(request.cursor) : undefined;
  invariant(
    !request.cursor || token?.code === request.code,
    'BCP_CURSOR',
    'BCP游标不属于此检材、快照或数据表，或已过期',
  );
  const before = await observe(e, state.generation);
  invariant(
    before.metadataSha256 === cache.result.source.metadataSha256,
    'BCP_SOURCE_CHANGED',
    'BCP源元数据已变化，旧页不可继续；请核对后重新读取目录',
  );
  for (const f of dataset.files)
    invariant(
      before.files.some((v) => key(v.name) === key(f.name)),
      'BCP_FILE_MISSING',
      `BCP目录声明文件不存在：${f.name}`,
    );
  const rawCursor = token?.cursor;
  const data = bcpPageSchema.parse(
    await call('bcp rows list', {
      imageId: state.imageId,
      code: request.code,
      ...(rawCursor
        ? {
            cursor: {
              fileIndex: BigInt(rawCursor.fileIndex),
              byteOffset: BigInt(rawCursor.byteOffset),
              rowIndex: BigInt(rawCursor.rowIndex),
            },
          }
        : {}),
    }),
  );
  const after = await observe(e, state.generation);
  invariant(
    after.metadataSha256 === before.metadataSha256,
    'BCP_SOURCE_CHANGED',
    'BCP源在分页读取期间发生变化，结果未发布',
  );
  invariant(
    current() && state.bcp === cache && cache.generation === state.generation,
    'BCP_EXPIRED',
    'BCP读取已被替换或所属会话已释放，请重新读取',
  );
  const start = BigInt(rawCursor?.rowIndex ?? '0');
  invariant(
    data.rows.every(
      (row, i) =>
        BigInt(row.number) === start + BigInt(i) + 1n &&
        dataset.files.some((f) => f.name === row.fileName),
    ),
    'BCP_SCHEMA',
    'BCP行号或来源文件与请求不一致',
  );
  const warnings = notes(after);
  for (const row of data.rows) {
    if (row.values.length !== dataset.fields.length)
      warnings.push(
        `第${row.number}行列数${row.values.length}与目录字段数${dataset.fields.length}不一致，原值完整保留。`,
      );
    if (row.values.some((v) => v.includes('\uFFFD')))
      warnings.push('结果含替换字符，原生未区分原文字符与解码替换。');
  }
  const end = start + BigInt(data.rows.length);
  if (!data.nextCursor && end !== BigInt(dataset.rows))
    warnings.push(`已读至文件末尾：实际${end}行，目录报告${dataset.rows}行；未修改原声明。`);
  let nextCursor: string | null = null;
  if (data.nextCursor) {
    invariant(
      BigInt(data.nextCursor.rowIndex) === end &&
        BigInt(data.nextCursor.fileIndex) <= BigInt(dataset.files.length),
      'BCP_SCHEMA',
      'BCP下一页游标与返回记录不一致',
    );
    invariant(
      data.rows.length > 0 || JSON.stringify(data.nextCursor) !== JSON.stringify(rawCursor),
      'BCP_SCHEMA',
      'BCP游标未推进',
    );
    nextCursor = randomUUID();
    cache.tokens.set(nextCursor, { code: request.code, cursor: structuredClone(data.nextCursor) });
    while (cache.tokens.size > 1000) cache.tokens.delete(cache.tokens.keys().next().value!);
  }
  return structuredClone({
    snapshotId: cache.result.snapshotId,
    code: request.code,
    source: after,
    data,
    nextCursor,
    notes: [...new Set(warnings)],
  });
}
