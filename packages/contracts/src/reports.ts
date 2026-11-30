import { z } from 'zod';
import { sourceU64 } from './source-ref';

export const reportTemplates = ['standard-case', 'executive-brief', 'evidence-ledger'] as const;
export const investigationReportSections = [
  'evidence',
  'references',
  'notes',
  'tags',
  'wi',
  'delivery',
] as const;
export const reportFormats = ['html', 'markdown', 'json', 'all'] as const;
export const reportTemplateLabels = {
  'standard-case': '完整案件调查报告',
  'executive-brief': '研判简报',
  'evidence-ledger': '证据引用清单',
} satisfies Record<(typeof reportTemplates)[number], string>;
export const investigationReportSectionLabels = {
  evidence: '检材清单',
  references: '调查引用',
  notes: '调查笔记',
  tags: '案件标签',
  wi: 'WI 采集概况与标注',
  delivery: '交付摘要与缺口',
} satisfies Record<(typeof investigationReportSections)[number], string>;
export const templateSections = {
  'standard-case': investigationReportSections,
  'executive-brief': ['notes', 'references', 'delivery'],
  'evidence-ledger': ['evidence', 'references', 'tags'],
} as const;
export const reportExportRequest = z.strictObject({
  operation: z.literal('reports.export'),
  caseId: z.uuid(),
  destination: z.string().min(1).max(4096),
  template: z.enum(reportTemplates),
  format: z.enum(reportFormats),
  sections: z.array(z.enum(investigationReportSections)).min(1).max(6).optional(),
  itemIds: z.array(z.uuid()).max(2000).optional(),
});
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const reportExportReceipt = z.strictObject({
  id: z.uuid(),
  caseId: z.uuid(),
  directory: z.string().min(1),
  generatedAt: z.iso.datetime(),
  template: z.enum(reportTemplates),
  itemIds: z.array(z.uuid()).max(2000),
  files: z
    .array(
      z.strictObject({
        name: z.enum(['report.html', 'report.md', 'report.json']),
        bytes: sourceU64,
        sha256: digest,
      }),
    )
    .min(1)
    .max(3),
  manifest: z.strictObject({
    name: z.literal('manifest_sha256.txt'),
    bytes: sourceU64,
    sha256: digest,
  }),
});
export type ReportExportRequest = z.infer<typeof reportExportRequest>;
export type ReportExportReceipt = z.infer<typeof reportExportReceipt>;
