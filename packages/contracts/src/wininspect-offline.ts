import type { WiMarksDocument } from './wininspect-marks';
import { z } from 'zod';
import { wiWorkerFileRefSchema, wiWorkerSha256Schema } from './wininspect-worker';

import { wiOfflineVersion } from './wininspect-offline-capabilities';
export const wiOfflineFormat = z.enum(['csv', 'html', 'json', 'all']);
export const wiReferenceTime = z.string().max(40).datetime({ offset: true });
const csvNames = [
  'findings',
  'baseline',
  'timeline',
  'processes',
  'connections',
  'dns_cache',
  'neighbors',
  'shadow_copies',
  'persistence',
  'accounts',
  'events',
  'files',
  'marks',
] as const;
export const wiOfflineExportDirectory = 'snapshot-export';
export const wiOfflineAnalysisFile = 'derived-analysis.json';
export const wiOfflineBindingFile = 'case-binding.json';
export const wiOfflineOwner = z.strictObject({ caseId: z.uuid(), reportId: z.uuid() });
export type WiOfflineOwner = z.infer<typeof wiOfflineOwner>;
export const wiOfflineBinding = wiOfflineOwner.extend({
  version: z.literal(1),
  sourceReportSha256: wiWorkerSha256Schema,
  artifactSha256: wiWorkerSha256Schema,
});
export const wiOfflineManifest = 'manifest_sha256.txt';

export function wiOfflineExportNames(format: WiOfflineFormat, marked = false) {
  return [
    ...(format === 'csv' || format === 'all' ? csvNames.map((name) => name + '.csv') : []),
    ...(format === 'html' || format === 'all' ? ['report.html'] : []),
    ...(format === 'json' || format === 'all'
      ? [marked ? 'report-with-case-marks.json' : 'report.json']
      : []),
    ...(marked && (format === 'all' || format === 'csv') ? ['case_marks.csv'] : []),
    wiOfflineManifest,
  ];
}

export const wiOfflineReceipt = z
  .object({
    version: z.literal(wiOfflineVersion),
    kind: z.enum(['analyze', 'export']),
    directory: z.enum(['.', wiOfflineExportDirectory]),
    sourceReportSha256: wiWorkerSha256Schema,
    marksSha256: wiWorkerSha256Schema.optional(),
    artifacts: z.array(wiWorkerFileRefSchema).min(1).max(17),
  })
  .strict();

const severity = z.enum(['Info', 'Low', 'Medium', 'High', 'Critical']);
const tactic = z
  .enum([
    'InitialAccess',
    'Execution',
    'Persistence',
    'PrivilegeEscalation',
    'DefenseEvasion',
    'CredentialAccess',
    'Discovery',
    'LateralMovement',
    'CommandAndControl',
    'Impact',
  ])
  .nullable();
const finding = z
  .object({
    time: wiReferenceTime.nullable(),
    category: z.enum([
      'Process',
      'Network',
      'Persistence',
      'Account',
      'EventLog',
      'File',
      'Baseline',
    ]),
    severity,
    tactic,
    object: z.string(),
    title: z.string(),
    detail: z.string(),
    target: z.string(),
    technique: z.string(),
    advice: z.string(),
  })
  .strict();
const timeline = z
  .object({
    time: wiReferenceTime,
    source: z.string(),
    title: z.string(),
    detail: z.string(),
    severity,
    tactic,
  })
  .strict();
export const wiDerivedAnalysis = z
  .object({
    ruleVersion: z.literal('1.0.0'),
    referenceTime: wiReferenceTime,
    sourceReportSha256: wiWorkerSha256Schema,
    findings: z.array(finding),
    timeline: z.array(timeline),
    summary: z
      .object({
        findings: z.number().int().nonnegative(),
        timeline: z.number().int().nonnegative(),
        highOrCritical: z.number().int().nonnegative(),
        logGaps: z.array(z.string()),
      })
      .strict(),
  })
  .strict()
  .refine(
    (data) =>
      data.findings.length === data.summary.findings &&
      data.timeline.length === data.summary.timeline &&
      data.findings.filter(({ severity }) => severity === 'High' || severity === 'Critical')
        .length === data.summary.highOrCritical,
  );

export type WiOfflineFormat = z.infer<typeof wiOfflineFormat>;
export type WiOfflineAction =
  | { kind: 'analyze'; referenceTime?: string }
  | { kind: 'export'; format: WiOfflineFormat; destination: string; caseMarks?: WiMarksDocument };
export type WiDerivedAnalysis = z.infer<typeof wiDerivedAnalysis>;
export type WiOfflineReceipt = z.infer<typeof wiOfflineReceipt>;
type Published = Omit<WiOfflineReceipt, 'kind'>;
export type WiOfflineResult =
  | (Published & { kind: 'analyze'; artifactPath: string; analysis: WiDerivedAnalysis })
  | (Published & { kind: 'export'; outputDirectory: string });
