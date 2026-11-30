import { z } from 'zod';
import type { SourceRef } from './source-ref';

const id = z.uuid();
const node = z.string().min(1).max(4096);
export const wechatTable = z.enum(['contacts', 'sessions', 'messages']);
export const wechatKey = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('raw'),
    value: z.string().regex(/^[a-f0-9]{64}$/i),
    preset: z.union([z.literal(3), z.literal(4)]),
  }),
  z.strictObject({
    kind: z.literal('passphrase'),
    value: z.string().min(1).max(1024),
    preset: z.union([z.literal(3), z.literal(4)]),
  }),
]);
export const wechatRowTarget = z.strictObject({
  kind: z.literal('wechat-record'),
  evidenceId: id,
  runId: id,
  table: wechatTable,
  sourceTable: z.string().min(1).max(128),
  rowId: z.string().regex(/^-?\d{1,19}$/),
});
const utc = z.iso.datetime({ offset: true });
const filter = z
  .strictObject({
    keyword: z.string().max(256).optional(),
    sender: z.string().max(256).optional(),
    session: z.string().max(512).optional(),
    from: utc.optional(),
    to: utc.optional(),
  })
  .refine(
    (q) => !q.from || !q.to || Date.parse(q.from) <= Date.parse(q.to),
    '起始时间晚于结束时间',
  );
export const workflowTemplate = z.enum(['triage', 'windows-report', 'wechat']);
export const workflowInput = z.discriminatedUnion('template', [
  z.strictObject({ template: z.literal('triage'), evidenceId: id }),
  z.strictObject({ template: z.literal('windows-report'), reportId: id }),
  z.strictObject({
    template: z.literal('wechat'),
    evidenceId: id,
    key: wechatKey.optional(),
    keyword: z.string().min(1).max(256).optional(),
  }),
]);
export const wechatWorkflowRequests = [
  z.strictObject({ operation: z.literal('wechat.scan'), evidenceId: id }),
  z.strictObject({
    operation: z.literal('wechat.prepare'),
    evidenceId: id,
    scanId: id,
    nodeId: node,
    key: wechatKey.optional(),
  }),
  z.strictObject({ operation: z.literal('wechat.runs'), evidenceId: id }),
  z.strictObject({
    operation: z.literal('wechat.page'),
    evidenceId: id,
    runId: id,
    table: wechatTable,
    page: z.number().int().min(0).max(1000000),
    filter: filter.optional(),
  }),
  z.strictObject({
    operation: z.literal('wechat.attachment'),
    evidenceId: id,
    runId: id,
    sourceTable: wechatRowTarget.shape.sourceTable,
    rowId: wechatRowTarget.shape.rowId,
  }),
  z.strictObject({
    operation: z.literal('wechat.export'),
    evidenceId: id,
    runId: id,
    table: wechatTable,
    filter: filter.optional(),
    format: z.enum(['csv', 'json']),
  }),
  z.strictObject({
    operation: z.literal('wechat.add'),
    caseId: id,
    targets: z.array(wechatRowTarget).min(1).max(100),
  }),
  z.strictObject({ operation: z.literal('workflow.start'), caseId: id, input: workflowInput }),
  z.strictObject({ operation: z.literal('workflow.list'), caseId: id }),
] as const;
export type WechatKey = z.infer<typeof wechatKey>;
export type WechatTable = z.infer<typeof wechatTable>;
export type WechatFilter = z.infer<typeof filter>;
export type WechatRowTarget = z.infer<typeof wechatRowTarget>;
export type WorkflowInput = z.infer<typeof workflowInput>;
export type WorkflowTemplate = z.infer<typeof workflowTemplate>;
export type WechatCandidate = {
  nodeId: string;
  parent: string;
  path: string;
  name: string;
  account: string;
  size: string;
  cipher: 'plaintext' | 'unknown';
  sidecars: string[];
  source: SourceRef;
};
export type WechatScan = { id: string; candidates: WechatCandidate[]; limitations: string[] };
export type WechatRun = {
  id: string;
  evidenceId: string;
  createdAt: string;
  database: WechatCandidate;
  tables: WechatTable[];
  cipher: 'plaintext' | 'sqlcipher-3' | 'sqlcipher-4';
};
export type WechatRow = {
  rowId: string;
  localId: string | null;
  msgSvrId: string | null;
  session: string | null;
  sender: string | null;
  outgoing: boolean | null;
  text: string | null;
  textStatus: 'plain' | 'truncated' | 'binary' | 'missing';
  time: { original: string; unit: 'seconds' | 'milliseconds' | 'unknown' } | null;
  attachment: string | null;
  sourceRef: SourceRef;
};
export type WechatPage = { rows: WechatRow[]; hasNext: boolean };
export type WorkflowOutcome = 'succeeded' | 'partial' | 'failed' | 'skipped' | 'cancelled';
export type WorkflowArtifact = { kind: string; ref: string };
export type WorkflowStep = {
  id: string;
  label: string;
  dependsOn: string[];
  prerequisite: string;
  state: WorkflowOutcome | 'queued' | 'running';
  reason?: string;
  optional?: boolean;
  acceptPartial?: string[];
  afterTerminal?: string[];
  artifacts: WorkflowArtifact[];
  startedAt?: string;
  finishedAt?: string;
};
export type WorkflowRun = {
  id: string;
  taskId: string;
  caseId: string;
  template: WorkflowTemplate;
  target: { evidenceId: string } | { reportId: string };
  state: Exclude<WorkflowOutcome, 'skipped'> | 'running';
  createdAt: string;
  finishedAt?: string;
  steps: WorkflowStep[];
};
export const workflowLabels = {
  triage: '检材快速初筛',
  'windows-report': 'Windows 报告深度研判',
  wechat: '微信专项分析',
} as const;
