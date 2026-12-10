import {
  reportSections,
  type ReportSection,
  type ReportSectionInfo,
  type ReportSummary,
  type ReportPage,
  type ReportDetail,
  type ReportRow,
  type ReportField,
  type AcquisitionRecord,
} from '@contracts';
import {
  scanReportModels,
  type ScanModel,
  type ScanFieldSpec,
} from '../../../contracts/src/scan-report';
import type { AcquisitionRepository, CaseLookup } from '@domain/ports';
import { AppError, invariant } from '@domain/errors';
import { parseLosslessJson } from '@domain/json';

type Definition = {
  label: string;
  model: ScanModel;
  columns: string[];
  riskField?: 'risk' | 'severity';
  statusValues?: string[];
};
export const reportDefinitions: Record<ReportSection, Definition> = {
  adapters: {
    label: '网卡',
    model: 'AdapterInfo',
    columns: ['name', 'ips', 'mac', 'up', 'physical'],
  },
  processes: {
    label: '进程',
    model: 'ProcessInfo',
    columns: ['pid', 'name', 'user', 'start_time', 'memory_kb', 'risk'],
    riskField: 'risk',
  },
  connections: {
    label: '网络连接',
    model: 'ConnInfo',
    columns: [
      'proto',
      'local_addr',
      'local_port',
      'remote_addr',
      'remote_port',
      'process',
      'state',
      'risk',
    ],
    riskField: 'risk',
  },
  dns_cache: {
    label: 'DNS 缓存',
    model: 'DnsCacheEntry',
    columns: ['name', 'rtype', 'data', 'ttl', 'risk'],
    riskField: 'risk',
  },
  neighbors: {
    label: '邻居表',
    model: 'NeighborEntry',
    columns: ['ip', 'mac', 'interface', 'state', 'is_gateway', 'risk'],
    riskField: 'risk',
  },
  persistence: {
    label: '持久化',
    model: 'PersistItem',
    columns: ['kind', 'name', 'location', 'enabled', 'sign', 'risk'],
    riskField: 'risk',
  },
  accounts: {
    label: '账户',
    model: 'Account',
    columns: ['name', 'is_admin', 'disabled', 'locked', 'last_logon', 'risk'],
    riskField: 'risk',
  },
  group_members: { label: '组成员', model: 'GroupMember', columns: ['group', 'member', 'kind'] },
  sessions: {
    label: '会话',
    model: 'SessionInfo',
    columns: ['kind', 'id', 'user', 'state', 'client_ip', 'logon_time', 'risk'],
    riskField: 'risk',
  },
  events: {
    label: '事件',
    model: 'EventRecord',
    columns: ['time', 'channel', 'event_id', 'title', 'severity'],
    riskField: 'severity',
  },
  files: {
    label: '文件痕迹',
    model: 'FileArtifact',
    columns: ['name', 'path', 'size', 'modified', 'sign', 'risk'],
    riskField: 'risk',
  },
  registry: {
    label: '注册表',
    model: 'RegItem',
    columns: ['category', 'name', 'value', 'location', 'time', 'risk'],
    riskField: 'risk',
  },
  shadow_copies: {
    label: '卷影副本',
    model: 'ShadowCopy',
    columns: ['id', 'volume', 'device', 'created'],
  },
  baseline: {
    label: '基线',
    model: 'BaselineCheck',
    columns: ['group', 'title', 'status', 'severity'],
    riskField: 'severity',
    statusValues: ['Pass', 'Fail', 'Warn', 'Unknown'],
  },
  findings: {
    label: '原报告发现',
    model: 'Finding',
    columns: ['time', 'category', 'title', 'object', 'severity'],
    riskField: 'severity',
  },
  timeline: {
    label: '时间线',
    model: 'TimelineEvent',
    columns: ['time', 'source', 'title', 'severity'],
    riskField: 'severity',
  },
  stages: {
    label: '采集阶段',
    model: 'StageLog',
    columns: ['stage', 'status', 'started', 'elapsed_ms'],
    statusValues: ['Pending', 'Running', 'Done'],
  },
  marks: { label: '研判标记', model: 'Mark', columns: ['category', 'object', 'tag', 'time'] },
  errors: { label: '采集错误', model: 'Message', columns: ['message'] },
  log_gaps: { label: '日志缺口', model: 'Message', columns: ['message'] },
};
export const reportFieldLabels: Record<string, string> = {
  hostname: '主机名',
  os_name: '操作系统',
  os_version: '系统版本',
  build: '构建号',
  arch: '架构',
  ip: 'IP',
  mac: 'MAC',
  domain: '域名',
  is_domain: '域成员',
  current_user: '当前用户',
  is_admin: '管理员',
  boot_time: '启动时间',
  uptime_secs: '运行秒数',
  install_date: '安装日期',
  timezone: '源时区',
  av_product: '安全软件',
  av_realtime: '实时保护',
  adapters: '网卡数量',
  name: '名称',
  description: '描述',
  ips: 'IP 地址',
  gateways: '网关',
  up: '已启用',
  physical: '物理网卡',
  pid: 'PID',
  ppid: '父 PID',
  parent_name: '父进程',
  path: '路径',
  cmdline: '命令行',
  user: '用户',
  start_time: '启动时间',
  threads: '线程数',
  memory_kb: '内存 KiB',
  sign: '签名状态',
  net_conns: '连接数',
  risk: '原报告风险',
  reasons: '原报告理由',
  proto: '协议',
  local_addr: '本地地址',
  local_port: '本地端口',
  remote_addr: '远程地址',
  remote_port: '远程端口',
  state: '状态',
  process: '进程',
  external: '外部连接',
  rtype: '记录类型',
  data: '数据',
  ttl: 'TTL',
  interface: '接口',
  is_static: '静态条目',
  is_gateway: '网关',
  kind: '类型',
  location: '位置',
  command: '命令',
  image: '映像',
  enabled: '已启用',
  extra: '补充信息',
  time: '源时间',
  full_name: '全名',
  comment: '说明',
  rid: 'RID',
  disabled: '已禁用',
  locked: '已锁定',
  pwd_never_expires: '密码永不过期',
  pwd_not_required: '不要求密码',
  last_logon: '最近登录',
  num_logons: '登录次数',
  bad_pw_count: '失败密码次数',
  pwd_age_days: '密码天数',
  groups: '组',
  created: '创建时间',
  group: '组别',
  member: '成员',
  id: '标识',
  station: '工作站',
  client: '客户端',
  client_ip: '客户端 IP',
  logon_time: '登录时间',
  active_secs: '活动秒数',
  channel: '通道',
  event_id: '事件 ID',
  title: '标题',
  source_ip: '来源 IP',
  logon_type: '登录类型',
  detail: '详情',
  severity: '原报告严重度',
  tactic: '战术',
  technique: '技术',
  advice: '原报告建议',
  category: '类别',
  object: '对象',
  target: '目标',
  size: '大小（字节）',
  modified: '修改时间',
  sha256: 'SHA-256',
  note: '备注',
  origin: '来源',
  streams: '备用数据流',
  value: '值',
  volume: '卷',
  device: '设备',
  expected: '预期',
  actual: '实际',
  status: '原报告状态',
  source: '来源',
  stage: '阶段',
  started: '开始时间',
  elapsed_ms: '耗时 ms',
  summary: '摘要',
  key: '原标记键',
  tag: '标记',
  message: '原始信息',
};
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
function field(value: unknown, spec: ScanFieldSpec, present: boolean): ReportField {
  const base: ReportField = { state: 'value', kind: spec.kind };
  if (!present) return { ...base, state: 'missing' };
  if (value === null)
    return {
      ...base,
      state: 'null',
      ...(spec.nullable ? {} : { issue: '原字段为 null，类型与固定模型不符' }),
    };
  const invalid = (message: string): ReportField => ({
    ...base,
    state: 'invalid',
    raw: typeof value === 'object' ? undefined : value,
    issue: message,
  });
  if (spec.kind === 'integer') {
    if (typeof value === 'number' && !Number.isSafeInteger(value))
      return invalid('整数已超出安全数值范围');
    const text = typeof value === 'number' ? String(value) : value;
    if (typeof text !== 'string' || !/^-?\d+$/.test(text)) return invalid('不是精确十进制整数');
    const number = BigInt(text),
      bits = BigInt(spec.bits ?? 64),
      min = spec.signed ? -(1n << (bits - 1n)) : 0n,
      max = spec.signed ? (1n << (bits - 1n)) - 1n : (1n << bits) - 1n;
    if (number < min || number > max) return invalid('整数超出固定原生字段范围');
    return { ...base, value: text };
  }
  if (spec.kind === 'boolean')
    return typeof value === 'boolean' ? { ...base, value } : invalid('期待布尔值');
  if (spec.kind === 'strings')
    return Array.isArray(value) && value.every((v) => typeof v === 'string')
      ? { ...base, value }
      : invalid('期待字符串列表');
  if (spec.kind === 'collection')
    return Array.isArray(value) ? { ...base, value: String(value.length) } : invalid('期待集合');
  if (typeof value !== 'string') return invalid('期待字符串');
  if (
    spec.kind === 'time' &&
    (!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value)))
  )
    return { ...base, state: 'invalid', raw: value, issue: '无法识别的源时间，原值保留' };
  if (spec.kind === 'enum' && !spec.values?.includes(value))
    return { ...base, value, issue: '未知枚举原值，未替换' };
  return { ...base, value };
}
export function projectReportRow(raw: unknown, model: ScanModel, index: number): ReportRow {
  const row = model === 'Message' && typeof raw === 'string' ? { message: raw } : raw;
  if (!object(row))
    return {
      index,
      fields: {},
      issues: [{ field: '$row', message: '原条目不是此类别的记录结构' }],
    };
  const fields: Record<string, ReportField> = {},
    issues: ReportRow['issues'] = [];
  for (const [key, spec] of Object.entries(scanReportModels[model]) as [string, ScanFieldSpec][]) {
    fields[key] = field(row[key], spec, Object.hasOwn(row, key));
    if (fields[key].issue) issues.push({ field: key, message: fields[key].issue! });
  }
  return { index, fields, issues };
}
function matchesText(value: unknown, query: string): boolean {
  const pending = [value];
  while (pending.length) {
    const item = pending.pop();
    if (Array.isArray(item)) {
      for (const child of item) pending.push(child);
    } else if (object(item)) {
      for (const child of Object.values(item)) pending.push(child);
    } else if (String(item).toLowerCase().includes(query)) return true;
  }
  return false;
}
type Cached = {
  key: string;
  record: AcquisitionRecord;
  raw: string;
  doc: Record<string, unknown>;
  filter?: { key: string; indices: number[] };
};
export class AcquisitionReader {
  private cache?: Cached;
  constructor(private repository: AcquisitionRepository & CaseLookup) {}
  clear(caseId?: string) {
    if (caseId === undefined || this.cache?.record.caseId === caseId) this.cache = undefined;
  }
  private load(caseId: string, reportId: string): Cached {
    const record = this.repository.getAcquisitionRecord(caseId, reportId);
    if (!record) throw new AppError('REPORT_NOT_FOUND', '该案件下没有这份报告');
    const key = JSON.stringify([caseId, reportId, record.sha256]);
    if (this.cache?.key === key) return this.cache;
    const found = this.repository.getAcquisition(caseId, reportId);
    invariant(found, 'REPORT_NOT_FOUND', '该案件下没有这份报告');
    const doc = parseLosslessJson(found.raw.replace(/^\uFEFF/, ''));
    invariant(object(doc), 'REPORT_SCHEMA', '保存的报告不是对象');
    return (this.cache = { key, record, raw: found.raw, doc });
  }
  private section(
    report: Cached,
    section: ReportSection,
  ): { info: ReportSectionInfo; rows: unknown[] } {
    const def = reportDefinitions[section],
      value =
        section === 'adapters'
          ? object(report.doc.host)
            ? report.doc.host.adapters
            : undefined
          : report.doc[section];
    let state: ReportSectionInfo['state'] = 'present',
      message: string | undefined;
    if (value === undefined) {
      state = 'missing';
      message = '原报告未提供此类别';
    } else if (value === null && section === 'shadow_copies') {
      state = 'unreadable';
      message = '无法读取（原报告为 null），具体原因以原报告为准';
    } else if (!Array.isArray(value)) {
      state = 'invalid';
      message = '原类别结构异常，不能作为空集合解释；请查看原始 JSON';
    }
    return {
      info: {
        section,
        label: def.label,
        state,
        total: state === 'present' ? (value as unknown[]).length : null,
        message,
        riskField: def.riskField,
        statusValues: def.statusValues,
      },
      rows: state === 'present' ? (value as unknown[]) : [],
    };
  }
  /** Read a fixed section and keep original array positions, without changing report state. */
  snapshotSection(caseId: string, reportId: string, section: ReportSection) {
    const { info, rows } = this.section(this.load(caseId, reportId), section);
    return { info, rows: rows as readonly unknown[] };
  }
  summary(caseId: string, reportId: string): ReportSummary {
    const report = this.load(caseId, reportId),
      sections = reportSections.map((section) => this.section(report, section).info);
    const diagnostics = report.doc.event_query_diagnostics;
    const known = new Set([
      'tool',
      'started',
      'finished',
      'lookback_days',
      'host',
      'event_query_diagnostics',
      'verification_scope',
      ...reportSections.filter((s) => s !== 'adapters'),
    ]);
    return {
      offlineEventVerification: report.doc.verification_scope === 'offline-evtx',
      eventQueryDiagnostics: Array.isArray(diagnostics)
        ? { state: diagnostics.length ? 'present' : 'empty', count: diagnostics.length }
        : { state: diagnostics === undefined ? 'unknown' : 'invalid', count: null },
      hostLabels: reportFieldLabels,
      record: report.record,
      host: projectReportRow(report.doc.host, 'HostInfo', 0),
      sections,
      unknownRootFields: Object.keys(report.doc).filter((k) => !known.has(k)),
      unknownHostFields: object(report.doc.host)
        ? Object.keys(report.doc.host).filter((k) => !Object.hasOwn(scanReportModels.HostInfo, k))
        : [],
      reportedErrors:
        sections.find((s) => s.section === 'errors')!.total ?? report.record.errorCount,
      reportedLogGaps:
        sections.find((s) => s.section === 'log_gaps')!.total ?? report.record.logGaps,
    };
  }
  page(
    caseId: string,
    reportId: string,
    section: ReportSection,
    page: number,
    pageSize: number,
    query: string,
    severity: string,
    status: string,
  ): ReportPage {
    const report = this.load(caseId, reportId),
      { info, rows } = this.section(report, section),
      def = reportDefinitions[section];
    invariant(!severity || def.riskField, 'INVALID_FILTER', '此类别没有风险／严重度筛选');
    invariant(!status || def.statusValues, 'INVALID_FILTER', '此类别没有状态筛选');
    const columns = def.columns.map((key) => ({ key, label: reportFieldLabels[key] ?? key }));
    if (info.state !== 'present')
      return { ...info, page, pageSize, matched: null, columns, rows: [] };
    const term = query.trim().toLowerCase(),
      key = JSON.stringify([section, term, severity, status]);
    if (report.filter?.key !== key) {
      const indices: number[] = [];
      rows.forEach((row, index) => {
        if (severity && (!object(row) || row[def.riskField!] !== severity)) return;
        if (status && (!object(row) || row.status !== status)) return;
        if (term && !matchesText(row, term)) return;
        indices.push(index);
      });
      report.filter = { key, indices };
    }
    const indices = report.filter!.indices;
    return {
      ...info,
      page,
      pageSize,
      matched: indices.length,
      columns,
      rows: indices
        .slice(page * pageSize, (page + 1) * pageSize)
        .map((index) => projectReportRow(rows[index], def.model, index)),
    };
  }
  row(caseId: string, reportId: string, section: ReportSection, index: number): ReportDetail {
    const report = this.load(caseId, reportId),
      { info, rows } = this.section(report, section),
      model = reportDefinitions[section].model;
    invariant(
      info.state === 'present',
      'REPORT_SECTION_UNAVAILABLE',
      info.message ?? '类别不可读取',
    );
    invariant(index < rows.length, 'REPORT_ROW_NOT_FOUND', '原始行号不存在');
    const raw = rows[index];
    return {
      section,
      row: projectReportRow(raw, model, index),
      raw,
      unknownFields: object(raw)
        ? Object.keys(raw).filter((k) => !Object.hasOwn(scanReportModels[model], k))
        : [],
      labels: reportFieldLabels,
    };
  }
  raw(caseId: string, reportId: string) {
    const report = this.load(caseId, reportId);
    return { record: report.record, raw: report.raw };
  }
}
