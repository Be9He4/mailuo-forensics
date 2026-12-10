import { assistantProvenance } from './assistant';
import { z } from 'zod';
import {
  wechatRowTarget,
  type WechatRowTarget,
  type WechatRow,
  type WechatRun,
} from './wechat-workflow';
import { memoryTarget, type MemoryArtifact, type MemoryTarget } from './memory';
import { reportSections } from './report-sections';
import { reportExportReceipt } from './reports';
import { synthesisCitation, synthesisRef } from './synthesis';
import { strictSourceRefSchema, sourceU64 } from './source-ref';

const id = z.uuid();
const ids = (max: number) =>
  z
    .array(id)
    .max(max)
    .refine((v) => new Set(v).size === v.length, '标识不得重复');
const text = (n: number) => z.string().min(1).max(n);
const date = z.iso.datetime();
const evidenceId = id;
const nodeId = text(4096);
const investigationOriginalSources = [
  wechatRowTarget,
  memoryTarget,
  z.strictObject({ kind: z.literal('file'), evidenceId, nodeId }),
  z.strictObject({ kind: z.literal('search-hit'), evidenceId, searchId: id, hit: text(4096) }),
  z.strictObject({
    kind: z.literal('timeline-event'),
    evidenceId,
    eventId: text(4096),
    epochSeconds: z.number().int().min(-62135596800).max(253402300799),
    eventKind: z.enum(['file', 'usn']),
  }),
  z.strictObject({
    kind: z.literal('wi-record'),
    reportId: id,
    section: z.enum(reportSections),
    index: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  }),
  z.strictObject({ kind: z.literal('bookmark'), evidenceId, bookmarkId: id }),
] as const;
const investigationOriginalSource = z.discriminatedUnion('kind', investigationOriginalSources);
export const investigationSource = z.discriminatedUnion('kind', [
  ...investigationOriginalSources,
  z.strictObject({ kind: z.literal('synthesis'), snapshotId: id, entry: text(150) }),
]);
export const investigationSynthesisCitation = synthesisCitation.extend({
  sources: z.array(synthesisRef.extend({ target: investigationOriginalSource.optional() })).min(1),
});
export const sourceTime = z.strictObject({
  role: text(128),
  original: text(8192).nullable(),
  display: text(8192).nullable(),
  basis: text(512),
  unit: z.enum(['source-text', 'unix-seconds', 'unix-milliseconds']).optional(),
});
export const investigationItem = z
  .strictObject({
    id,
    caseId: id,
    target: investigationSource,
    evidenceId: id.nullable(),
    evidenceLabel: text(4096),
    volumeId: text(512).nullable(),
    volumeLabel: text(512).nullable(),
    ref: strictSourceRefSchema,
    sourceDigest: z.string().regex(/^[0-9a-f]{64}$/),
    reportSha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    title: text(4096),
    summary: text(16384),
    size: sourceU64.nullable(),
    matchOffset: sourceU64.optional(),
    matchLength: sourceU64.optional(),
    times: z.array(sourceTime).max(128),
    addedAt: date,
    tagIds: ids(128),
    synthesis: investigationSynthesisCitation.optional(),
  })
  .superRefine((item, ctx) => {
    const expected = 'evidenceId' in item.target ? item.target.evidenceId : null;
    if (
      (item.target.kind === 'synthesis') !== (item.synthesis !== undefined) ||
      expected !== item.evidenceId ||
      item.ref.evidenceId !== (expected ?? undefined) ||
      (item.target.kind === 'wi-record'
        ? !item.reportSha256 ||
          item.ref.origin !== item.target.reportId ||
          item.ref.table !== item.target.section ||
          item.ref.rowIndex !== String(item.target.index)
        : item.reportSha256 !== undefined) ||
      (item.target.kind === 'memory-artifact' &&
        (item.ref.nodeId !== item.target.imageId ||
          item.ref.origin !== item.target.runId ||
          item.ref.rowIndex !== item.target.rowIndex)) ||
      (item.target.kind === 'search-hit'
        ? item.matchOffset === undefined || item.matchLength === undefined
        : item.matchOffset !== undefined || item.matchLength !== undefined)
    )
      ctx.addIssue({ code: 'custom', message: '引用与来源标识不匹配' });
  });
const title = z.string().trim().min(1).max(200);
const markdown = z.string().max(65536);
const noteInput = z.strictObject({ title, markdown, itemIds: ids(2000), tagIds: ids(128) });
export const investigationNote = noteInput.extend({
  id,
  createdAt: date,
  updatedAt: date,
  origin: z.literal('assistant-reviewed').optional(),
  assistant: assistantProvenance.optional(),
  history: z
    .array(
      z.strictObject({
        at: date,
        fields: z
          .array(z.enum(['title', 'markdown', 'itemIds', 'tagIds']))
          .min(1)
          .max(4),
      }),
    )
    .max(24),
});
export const caseTagCategories = [
  'high-risk',
  'verify',
  'key-evidence',
  'excluded',
  'custom',
] as const;
export const caseTagLabels = {
  'high-risk': '高风险',
  verify: '待核查',
  'key-evidence': '关键证据',
  excluded: '已排除',
  custom: '自定义',
} as const;
const tagInput = z.strictObject({
  name: z.string().trim().min(1).max(80),
  category: z.enum(caseTagCategories),
  description: z.string().max(512),
});
export const caseTag = tagInput.extend({ id });
export const investigationTab = z.enum(['basket', 'notes', 'tags', 'reports', 'assistant']);
export const investigationView = z.strictObject({ tab: investigationTab });
export const investigationDocument = z
  .strictObject({
    version: z.literal(1),
    caseId: id,
    items: z.array(investigationItem).max(2000),
    retiredItems: z.array(investigationItem).max(2000).default([]),
    notes: z.array(investigationNote).max(500),
    tags: z.array(caseTag).max(128),
    reports: z.array(reportExportReceipt).max(250),
    view: investigationView,
  })
  .superRefine((doc, ctx) => {
    const itemIds = new Set(doc.items.map((x) => x.id));
    const retiredIds = new Set(doc.retiredItems.map((x) => x.id));
    const reportIds = new Set(doc.reports.flatMap((x) => x.itemIds));
    const tagIds = new Set(doc.tags.map((x) => x.id));
    for (const rows of [doc.items, doc.retiredItems, doc.notes, doc.tags, doc.reports])
      if (new Set(rows.map((x) => x.id)).size !== rows.length)
        ctx.addIssue({ code: 'custom', message: '调查工作区存在重复标识' });
    if (
      doc.items.some((x) => x.caseId !== doc.caseId || x.tagIds.some((id) => !tagIds.has(id))) ||
      doc.notes.some(
        (x) => x.itemIds.some((id) => !itemIds.has(id)) || x.tagIds.some((id) => !tagIds.has(id)),
      ) ||
      doc.retiredItems.some(
        (x) =>
          x.caseId !== doc.caseId || itemIds.has(x.id) || !reportIds.has(x.id) || x.tagIds.length,
      ) ||
      [...reportIds].some((id) => !itemIds.has(id) && !retiredIds.has(id)) ||
      doc.reports.some((x) => x.caseId !== doc.caseId) ||
      new Set(doc.tags.map((x) => x.name.normalize('NFKC').toLowerCase())).size !== doc.tags.length
    )
      ctx.addIssue({ code: 'custom', message: '调查工作区包含失效引用、重复名称或跨案件记录' });
  });

export const investigationChange = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('add'), target: investigationSource }),
  z.strictObject({ kind: z.literal('item-tags'), id, tagIds: ids(128) }),
  z.strictObject({ kind: z.literal('remove-item'), id }),
  z.strictObject({ kind: z.literal('save-note'), id: id.optional(), note: noteInput }),
  z.strictObject({ kind: z.literal('remove-note'), id }),
  z.strictObject({ kind: z.literal('save-tag'), id: id.optional(), tag: tagInput }),
  z.strictObject({ kind: z.literal('remove-tag'), id }),
  z.strictObject({ kind: z.literal('view'), view: investigationView }),
]);
export const investigationRequests = [
  z.strictObject({ operation: z.literal('investigation.get'), caseId: id }),
  z.strictObject({
    operation: z.literal('investigation.change'),
    caseId: id,
    change: investigationChange,
  }),
  z.strictObject({ operation: z.literal('investigation.locate'), caseId: id, itemId: id }),
] as const;
export type InvestigationSource = z.infer<typeof investigationSource>;
export type InvestigationItem = z.infer<typeof investigationItem>;
export type InvestigationNote = z.infer<typeof investigationNote>;
export type CaseTag = z.infer<typeof caseTag>;
export type InvestigationDocument = z.infer<typeof investigationDocument>;
export type InvestigationChange = z.infer<typeof investigationChange>;
export type InvestigationCapture = Omit<
  InvestigationItem,
  'id' | 'caseId' | 'addedAt' | 'tagIds' | 'target'
>;
export type InvestigationLanding =
  | { kind: 'memory-artifact'; target: MemoryTarget; artifact: MemoryArtifact }
  | {
      kind: 'wechat-record';
      evidenceId: string;
      target: WechatRowTarget;
      row: WechatRow;
      run: WechatRun;
    }
  | {
      kind: 'file';
      evidenceId: string;
      node: import('./index').FileRecord;
      preview?: import('./index').Preview;
    }
  | {
      kind: 'synthesis-native';
      evidenceId: string;
      event: import('./synthesis').SynthesisNativeEvent;
    }
  | { kind: 'synthesis'; itemId: string; citation: z.infer<typeof investigationSynthesisCitation> }
  | { kind: 'note'; noteId: string }
  | {
      kind: 'wi-derived';
      reportId: string;
      event: { title: string; detail: string; time: string };
      sha256: string;
      index: number;
    }
  | { kind: 'search-hit'; evidenceId: string; hit: import('./index').SearchLocation }
  | { kind: 'timeline-event'; evidenceId: string; event: import('./timeline').TimelineEvent }
  | {
      kind: 'wi-record';
      reportId: string;
      section: (typeof reportSections)[number];
      index: number;
    };
