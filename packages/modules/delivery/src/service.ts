import {
  deliverySections,
  reportSections,
  type DeliveryEntry,
  type DeliveryInfo,
  type DeliveryPage,
  type DeliverySection,
  type DeliverySnapshot,
} from '@contracts';
import type { DeliveryRepository, DeliveryOutputPort } from '@domain/ports';
import { AppError } from '@domain/errors';
import { parseLosslessJson } from '@domain/json';
import type { TaskService } from '@modules/tasks';

const fields: Record<string, string[]> = {
  cases: ['id', 'name', 'createdAt', 'archivedAt'],
  evidence: [
    'id',
    'caseId',
    'name',
    'sourcePath',
    'kind',
    'createdAt',
    'sourceFingerprint',
    'detachedAt',
  ],
  file_operations: [
    'baselineRef',
    'id',
    'caseId',
    'evidenceId',
    'batch',
    'mode',
    'state',
    'startedAt',
    'finishedAt',
    'sourcePath',
    'sourceFingerprint',
    'nodeId',
    'displayPath',
    'destination',
    'result',
    'context',
    'verifiedAt',
    'error',
    'errorCode',
  ],
  evidence_operations: [
    'baselineRef',
    'id',
    'caseId',
    'evidenceId',
    'mode',
    'scope',
    'startedAt',
    'finishedAt',
    'sourcePath',
    'sourceFingerprint',
    'nodeId',
    'session',
    'result',
  ],
  search_runs: [
    'id',
    'caseId',
    'evidenceId',
    'mode',
    'query',
    'encoding',
    'state',
    'startedAt',
    'finishedAt',
    'imageId',
    'indexKey',
    'sourceFingerprint',
    'view',
    'volumeKey',
    'summary',
    'error',
  ],
  acquisitions: [
    'id',
    'caseId',
    'hostname',
    'tool',
    'importedAt',
    'sha256',
    'sourceName',
    'sourcePath',
    'started',
    'finished',
    'processCount',
    'findingCount',
    'errorCount',
    'logGaps',
  ],
  collection_jobs: [
    'id',
    'caseId',
    'days',
    'attachments',
    'evtx',
    'state',
    'startedAt',
    'finishedAt',
    'directory',
    'executableSha256',
    'args',
    'exitCode',
    'reportId',
    'bundleId',
    'issues',
    'stage',
    'completedStages',
  ],
  acquisition_runs: [
    'id',
    'caseId',
    'origin',
    'executableSha256',
    'args',
    'startedAt',
    'finishedAt',
    'exitCode',
    'stdoutPath',
    'stderrPath',
  ],
  acquisition_bundles: [
    'id',
    'caseId',
    'reportId',
    'sourcePath',
    'destination',
    'startedAt',
    'finishedAt',
    'state',
    'manifestState',
    'exportWarnings',
    'issues',
    'total',
    'completed',
  ],
  acquisition_attachments: [
    'bundleId',
    'index',
    'relativePath',
    'expectedSize',
    'expectedSha256',
    'actualSize',
    'actualSha256',
    'destination',
    'status',
    'error',
  ],
};
const sections: Record<string, DeliverySection> = {
  cases: 'case',
  evidence: 'evidence',
  file_operations: 'fileOperations',
  search_runs: 'searches',
  acquisitions: 'reports',
  collection_jobs: 'collections',
  acquisition_runs: 'collections',
  acquisition_bundles: 'bundles',
  acquisition_attachments: 'attachments',
};
const omittedKeys = new Set(['raw', 'baseline', 'contextText', 'content', 'hits']);
const searchSummaryKeys = [
  'searchId',
  'imageId',
  'keywords',
  'regexes',
  'codepages',
  'matchCase',
  'searchDeleted',
  'searchEmptySpace',
  'calcHash',
  'scopeJson',
  'status',
  'error',
  'startedMs',
  'finishedMs',
  'filesTotal',
  'filesScanned',
  'matchedFileCount',
  'totalMatches',
  'recordCount',
  'readErrors',
  'truncated',
  'queryOnly',
  'count',
] as const;
const searchIndexKeys = [
  'imageId',
  'volumeKey',
  'indexed',
  'stale',
  'truncated',
  'builtAt',
  'entryCount',
  'sourceVolumeSize',
] as const;
const allowedStates = new Set([
  'recorded',
  'unknown',
  'running',
  'importing',
  'succeeded',
  'complete',
  'partial',
  'failed',
  'cancelled',
  'interrupted',
  'verified',
  'control',
  'mismatch',
  'missing',
  'unlisted',
  'unsafe',
  'not-started',
]);
const deliveryCapabilityGaps = [
  '原生 GUI 完整流程未验收',
  '其他 Windows 环境未验收',
  'EVTX 仅已实测环境与通道有效；其余通道、权限及环境待验收',
  '驱动与安装分发未验收',
  'Windows 创建的真实 4Kn 未验收',
  '其余容器／文件系统／加密格式矩阵未完整验收',
  '完整基线能力、处置、结构化文件预览和统一时间线仍待逐项接入与验收',
  '固定采集器的 EvtNext／渲染／解析失败可能返回空或部分结果，查询达到上限也无截断标记；旧报告无法追溯是否发生。',
  '固定采集器按文本过滤部分通道查询错误；JSON 查询与整通道 EVTX 导出独立，错误数量不证明采集完整性。',
  '固定采集器的 BITS URL 白名单采用子串匹配，可能过滤无关域名；PowerShell 仅保留首段、按前 200 字符去重并截断至 600 字符。',
];
const deliveryNotes = [
  '仅引用快照时刻已保存的记录；不重新验证源、不更新旧基线、不复制检材或报告附件。',
  '元数据指纹不代表内容哈希通过；三类哈希范围分列。',
  '无记录仅代表未记录，不表示没有问题；未知字段及完整原文保留在原记录。',
  '报告错误／日志缺口统计仅计已保存内容；项目能力限制单独列示，不据此新增案件错误或推断实际漏读。',
  'stored-utf8 为数据库 record 文本 UTF-8 的 SHA-256；sql-row-json-v2 在 v1 末列追加案件归档时间或检材移除时间；编码为显式 SELECT 列顺序的 JSON.stringify 行（sourceFingerprint 保留数据库文本）UTF-8 SHA-256。附件 ID 为 bundleId:index。',
  'manifest.json 清单列出 summary.json / summary.html；清单自身大小与 SHA-256 在任务完成结果中返回，避免自引用。',
];

function pickKeys(
  source: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    if (key in source) result[key] = source[key];
  }
  return result;
}

function pickClean(
  source: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    if (key in source && !omittedKeys.has(key)) result[key] = clean(source[key]);
  }
  return result;
}

// Omit unbounded native raw payloads and search hit content; original records remain referenced.
function clean(value: unknown): unknown {
  if (Array.isArray(value)) {
    const out = new Array<unknown>(value.length);
    for (let i = 0; i < value.length; i++) out[i] = clean(value[i]);
    return out;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key in record) {
      if (Object.hasOwn(record, key) && !omittedKeys.has(key)) out[key] = clean(record[key]);
    }
    return out;
  }
  return value;
}
const terminal = new Set(['succeeded', 'complete', 'verified', 'control']);
export class DeliveryService {
  private current?: DeliverySnapshot;
  invalidateCase(caseId: string) {
    if (this.current?.caseId === caseId) this.current = undefined;
  }
  constructor(
    private readonly repository: DeliveryRepository,
    private readonly output: DeliveryOutputPort,
    private readonly tasks: TaskService,
    private readonly id: () => string,
    private readonly now: () => string,
    private readonly sha: (text: string) => string,
    private readonly tool: Record<string, unknown>,
  ) {}
  private snapshot(caseId: string): DeliverySnapshot {
    const snapshot: DeliverySnapshot = {
      formatVersion: '1.1.0',
      snapshotId: this.id(),
      caseId,
      generatedAt: this.now(),
      tool: { ...this.tool },
      sections: Object.fromEntries(
        deliverySections.map((s) => [s, [] as DeliveryEntry[]]),
      ) as DeliverySnapshot['sections'],
      counts: Object.fromEntries(deliverySections.map((s) => [s, 0])) as DeliveryInfo['counts'],
      states: {},
      capabilityGaps: [...deliveryCapabilityGaps],
      notes: [...deliveryNotes],
    };
    const gap = (entry: DeliveryEntry, message: string) =>
      snapshot.sections.gaps.push({
        reference: { ...entry.reference },
        state: 'gap',
        data: { message },
      });
    let foundCase = false;
    snapshot.tool.databaseVersion = this.repository.visitDeliveryRows(caseId, (row) => {
      if (row.table === 'cases') foundCase = true;
      const original = parseLosslessJson(row.projectedText ?? row.text) as Record<string, any>;
      if (original.caseId !== undefined && original.caseId !== caseId) return;
      const data = pickClean(original, fields[row.table] ?? []) as Record<string, any>;
      if (row.table === 'evidence')
        data.registrationStatus =
          data.detachedAt === undefined
            ? '未记录'
            : data.detachedAt === null
              ? '已登记'
              : '已移除登记';
      if (row.table === 'cases')
        data.archiveStatus =
          data.archivedAt === undefined ? '未记录' : data.archivedAt === null ? '未归档' : '已归档';
      if (row.table === 'evidence' && typeof data.sourceFingerprint === 'string')
        data.sourceFingerprint = parseLosslessJson(data.sourceFingerprint);
      if (row.table === 'search_runs' && data.summary && typeof data.summary === 'object') {
        const summary = data.summary as Record<string, unknown>;
        const cleanedSummary = pickKeys(summary, searchSummaryKeys);
        if (Array.isArray(summary.indexes))
          cleanedSummary.indexes = summary.indexes.map((v: Record<string, unknown>) =>
            pickKeys(v, searchIndexKeys),
          );
        data.summary = cleanedSummary;
      }
      let state = String(original.state ?? original.result?.state ?? original.status ?? 'unknown');
      if (['cases', 'evidence'].includes(row.table)) state = 'recorded';
      if (!allowedStates.has(state)) {
        data.originalState = state;
        state = 'unknown';
      }
      const entry: DeliveryEntry = {
        reference: {
          table: row.table,
          id: row.id,
          recordSha256: row.recordSha256 ?? this.sha(row.text),
          encoding: row.encoding,
        },
        state,
        data,
      };
      let section = sections[row.table];
      if (row.table === 'evidence_operations') {
        section =
          original.mode === 'directory-export'
            ? 'directoryExports'
            : original.mode === 'evidence-hash' && original.scope === 'source-file'
              ? 'physicalHashes'
              : original.mode === 'evidence-hash' && original.scope === 'logical-disk'
                ? 'logicalHashes'
                : 'gaps';
        if (section === 'gaps') gap(entry, '未知检材操作范围；原记录未计入任一哈希范围');
        if (original.mode === 'evidence-hash')
          data.hashScope =
            original.scope === 'source-file'
              ? '物理源文件字节'
              : original.scope === 'logical-disk'
                ? '原始逻辑磁盘字节（加密分区仍为密文）'
                : '未知范围；未认定为任一整检材哈希';
      }
      if (row.table === 'file_operations') {
        data.hashScope = '单文件／记录来源视图';
        data.algorithm = 'SHA-256';
      }
      if (row.table === 'evidence') {
        data.fingerprintMeaning = '仅元数据身份，不是内容哈希验证';
        if (!data.sourceFingerprint) gap(entry, '缺少已保存源指纹');
      }
      if (row.table === 'acquisitions') {
        entry.reference.rawSha256 = this.sha(row.raw ?? '');
        const report = parseLosslessJson((row.raw ?? '{}').replace(/^\uFEFF/, '')) as Record<
          string,
          unknown
        >;
        data.errors = Array.isArray(report.errors) ? report.errors : null;
        data.logGapsSummary = Array.isArray(report.log_gaps) ? report.log_gaps : null;
        const statistics: Record<string, number | null> = {};
        for (const k of reportSections)
          statistics[k] = Array.isArray(report[k]) ? report[k].length : null;
        data.statistics = statistics;
        data.lookbackDays = report.lookback_days ?? null;
        entry.state =
          Array.isArray(data.errors) && Array.isArray(data.logGapsSummary)
            ? data.errors.length || data.logGapsSummary.length
              ? 'partial'
              : 'recorded'
            : 'unknown';
        if (data.errors === null || data.logGapsSummary === null)
          gap(entry, '缺少采集错误或日志缺口信息');
        for (const message of data.errors ?? []) gap(entry, `采集错误：${String(message)}`);
        for (const message of data.logGapsSummary ?? []) gap(entry, `日志缺口：${String(message)}`);
        if (!data.sourcePath) gap(entry, '旧报告未保存完整来源路径；仅有 sourceName，不推断原目录');
      }
      if (row.table === 'acquisition_bundles') {
        if (data.exportWarnings === null || data.exportWarnings === undefined)
          gap(entry, '缺少警告信息');
        for (const message of data.exportWarnings ?? [])
          gap(entry, `附件导出警告：${String(message)}`);
        if (data.manifestState !== 'verified')
          gap(entry, `附件清单未核验通过：${String(data.manifestState)}`);
      }
      for (const issue of Array.isArray(data.issues) ? data.issues : [])
        gap(entry, `记录问题：${typeof issue === 'string' ? issue : JSON.stringify(issue)}`);
      if (!terminal.has(entry.state) && entry.state !== 'recorded')
        gap(
          entry,
          `状态 ${entry.state}：${String(data.error ?? data.result?.error ?? '未记录具体原因；不能推断完整成功')}`,
        );
      if (data.result?.issues?.length)
        for (const issue of data.result.issues) gap(entry, `导出问题：${JSON.stringify(issue)}`);
      if (section === 'directoryExports' && data.result?.enumerationComplete !== true)
        gap(entry, '目录枚举未完整确认');
      if (section === 'fileOperations' && !data.result?.sha256)
        gap(entry, '单文件哈希未完成或未记录');
      if (['physicalHashes', 'logicalHashes'].includes(section) && !data.result?.sha256)
        gap(entry, '整检材哈希未完成或未记录');
      if (
        section === 'fileOperations' &&
        data.mode === 'export' &&
        data.result?.outputVerified !== true
      )
        gap(entry, '单文件导出未核验通过或缺少核验记录');
      snapshot.sections[section].push(entry);
      snapshot.states[entry.state] = (snapshot.states[entry.state] ?? 0) + 1;
    });
    if (!foundCase) throw new AppError('CASE_NOT_FOUND', '案件不存在');
    const batches = new Map<string, DeliveryEntry[]>();
    for (const entry of snapshot.sections.fileOperations) {
      const batch = entry.data.batch as { id?: string } | undefined;
      if (batch?.id) {
        let group = batches.get(batch.id);
        if (!group) {
          group = [];
          batches.set(batch.id, group);
        }
        group.push(entry);
      }
    }
    for (const [batchId, entries] of batches) {
      let expected = 0n;
      let valid = true;
      const indexes = new Set<string>();
      for (const e of entries) {
        const batch = e.data.batch as { total: unknown; index: unknown };
        const text = String(batch.total);
        if (!/^\d+$/.test(text)) valid = false;
        else if (BigInt(text) > expected) expected = BigInt(text);
        indexes.add(String(batch.index));
      }
      const complete =
        valid &&
        BigInt(entries.length) === expected &&
        indexes.size === entries.length &&
        entries.every((e) => e.state === 'succeeded');
      const entry: DeliveryEntry = {
        reference: { ...entries[0].reference },
        state: complete ? 'succeeded' : 'partial',
        data: {
          batchId,
          expectedItems: valid ? expected.toString() : null,
          savedItems: entries.length,
          records: entries.map((e) => ({
            reference: e.reference,
            state: e.state,
            batch: e.data.batch,
          })),
          note: '由已保存的逐文件记录汇总；未保存项的状态未知。此处仅统计文件操作，不代表批次清单已成功发布。',
        },
      };
      snapshot.sections.batches.push(entry);
      if (!complete) gap(entry, '批次部分失败或已保存条目不足；未保存项不计为成功');
    }
    for (const entry of snapshot.sections.evidence) {
      for (const [section, label] of [
        ['physicalHashes', '物理源文件'],
        ['logicalHashes', '原始逻辑磁盘'],
        ['fileOperations', '单文件'],
      ] as const) {
        if (!snapshot.sections[section].some((r) => r.data.evidenceId === entry.data.id))
          gap(entry, `未执行哈希／无已保存记录：${label}`);
      }
    }
    for (const section of deliverySections)
      snapshot.counts[section] = snapshot.sections[section].length;
    return snapshot;
  }
  prepare(caseId: string): DeliveryInfo {
    const snapshot = this.snapshot(caseId);
    this.current = snapshot;
    return this.info(snapshot);
  }
  reportSummary(caseId: string) {
    const snapshot = this.snapshot(caseId);
    return {
      summary: this.info(snapshot),
      gaps: snapshot.sections.gaps.map(
        (entry) => `${entry.reference.table}/${entry.reference.id}：${String(entry.data.message)}`,
      ),
    };
  }
  private info(s: DeliverySnapshot): DeliveryInfo {
    return {
      snapshotId: s.snapshotId,
      caseId: s.caseId,
      generatedAt: s.generatedAt,
      counts: { ...s.counts },
      states: { ...s.states },
      capabilityGaps: [...s.capabilityGaps],
      notes: [...s.notes],
    };
  }
  private require(caseId: string, snapshotId: string) {
    if (!this.current || this.current.snapshotId !== snapshotId || this.current.caseId !== caseId)
      throw new AppError('DELIVERY_EXPIRED', '该快照已失效或不属于此案件，请重新生成并刷新预览');
    return this.current;
  }
  page(
    caseId: string,
    snapshotId: string,
    section: DeliverySection,
    page: number,
    pageSize: number,
  ): DeliveryPage {
    const s = this.require(caseId, snapshotId),
      items = s.sections[section];
    return structuredClone({
      snapshotId,
      section,
      items: items.slice(page * pageSize, (page + 1) * pageSize),
      total: items.length,
      page,
      pageSize,
    });
  }
  export(caseId: string, snapshotId: string, destination: string) {
    const snapshot = this.require(caseId, snapshotId);
    return this.tasks.start(
      '交付摘要导出',
      (signal, progress) => this.output.export(snapshot, destination, signal, progress),
      caseId,
      true,
      undefined,
      { journalKind: 'delivery-export' },
    );
  }
}
