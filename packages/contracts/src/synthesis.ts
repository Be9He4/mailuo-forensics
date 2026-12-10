import { z } from 'zod';
import type { InvestigationSource } from './investigation';
import type { TimelineEvent, TimelineStatus } from './timeline';
import { nativeUnsigned } from './native-unsigned';
import { strictSourceRefSchema } from './source-ref';

export const synthesisKinds = [
  'native',
  'wi-original',
  'wi-derived',
  'memory-artifact',
  'note',
] as const;
export const correlationDimensions = [
  'hash',
  'path',
  'account',
  'network',
  'process',
  'time',
] as const;
export const synthesisKind = z.enum(synthesisKinds);
export const correlationDimension = z.enum(correlationDimensions);
export const synthesisRef = z.strictObject({
  ref: strictSourceRefSchema,
  label: z.string(),
  original: z.string(),
  evidenceId: z.uuid().optional(),
  reportId: z.uuid().optional(),
  memoryImageId: z.uuid().optional(),
  reportSha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  artifactSha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  noteId: z.uuid().optional(),
  human: z.literal(true).optional(),
  observations: z.record(z.string(), z.string()).optional(),
  nativeLocator: z
    .strictObject({
      eventId: nativeUnsigned,
      epochSeconds: z.number().int(),
      kind: z.enum(['file', 'usn', 'plugin']),
      stamp: z.string().min(1),
    })
    .optional(),
});
export const synthesisCitation = z.strictObject({
  title: z.string().min(1),
  basis: z.string().min(1),
  sources: z.array(synthesisRef).min(1),
  flags: z.array(z.string()),
});
export type SynthesisCitation = z.infer<typeof synthesisCitation>;
export type SynthesisRef = z.infer<typeof synthesisRef>;
export type SynthesisKind = z.infer<typeof synthesisKind>;
export type CorrelationDimension = z.infer<typeof correlationDimension>;
export type SynthesisNativeEvent = Omit<TimelineEvent, 'kind'> & {
  kind: TimelineEvent['kind'] | 'plugin';
  runId?: string;
  recordId?: string;
  recordType?: string;
  field?: string;
};
export type SynthesisNativeTimeline = {
  status: TimelineStatus;
  events: SynthesisNativeEvent[];
  stamp?: string;
};
export type SynthesisLink = SynthesisRef & {
  target?: Exclude<InvestigationSource, { kind: 'synthesis' }>;
};
export type SynthesisEvent = SynthesisLink & {
  id: string;
  sourceKey: string;
  sourceKind: SynthesisKind;
  eventType: string;
  rawTimestamp: string | number | boolean | object | null;
  timeRole: string;
  timezoneBasis:
    | 'explicit-utc'
    | 'explicit-offset'
    | 'native-unix'
    | 'unknown-local'
    | 'unconvertible';
  precision: 'second' | `fraction-${number}` | 'unknown';
  convertible: boolean;
  sortEpochNs: string | null;
};
export type CorrelationResult = {
  id: string;
  dimension: CorrelationDimension;
  key: string;
  basis: string;
  confidence: 'strong' | 'moderate' | 'weak';
  ambiguous: boolean;
  conflict: boolean;
  flags: string[];
  nodeKind: 'file' | 'hash' | 'account' | 'ip' | 'domain' | 'port' | 'process' | 'event';
  sources: SynthesisLink[];
};
export type SynthesisSource = {
  key: string;
  label: string;
  kind: SynthesisKind;
  count: number | null;
  detail?: string;
};
export type SynthesisSnapshot = {
  snapshotId: string;
  caseId: string;
  capturedAt: string;
  sources: SynthesisSource[];
  eventTypes: string[];
  objectCount: number;
  warnings: string[];
};
export type CorrelationRun = {
  runId: string;
  windowSeconds: number;
  counts: Record<CorrelationDimension, number>;
};
export type SynthesisPage<T> = { items: T[]; total: number };
export type SynthesisTimelinePage = SynthesisPage<SynthesisEvent> & { unmerged: number };
export type SynthesisReceipt = {
  directory: string;
  files: { name: string; bytes: string; sha256: string }[];
  manifest: { name: string; bytes: string; sha256: string };
};
const caseId = z.uuid();
const snapshotId = z.uuid();
const runId = z.uuid();
const itemId = z.string().min(1).max(100);
const date = z.iso.date();
export const synthesisFilter = z
  .strictObject({
    sources: z.array(z.string().max(160)).max(10000),
    types: z.array(z.string().max(512)).max(10000).default([]),
    start: date.optional(),
    end: date.optional(),
    keyword: z.string().max(512).default(''),
    group: z.enum(['merged', 'unmerged']).default('merged'),
  })
  .refine((f) => !f.start || !f.end || f.start <= f.end, '起始日期不得晚于结束日期');
export type SynthesisFilter = z.infer<typeof synthesisFilter>;
const pagination = {
  page: z.number().int().min(0).max(1000000),
  pageSize: z.number().int().min(100).max(500),
};
const destination = z.string().min(1).max(4096);
const refIndex = z.number().int().min(0).max(1000000).default(0);
const selection = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('event'), itemId }),
  z.strictObject({ kind: z.literal('result'), runId, itemId }),
]);
export const synthesisRequests = [
  z.strictObject({ operation: z.literal('synthesis.capture'), caseId }),
  z.strictObject({
    operation: z.literal('synthesis.timeline'),
    caseId,
    snapshotId,
    filter: synthesisFilter,
    ...pagination,
  }),
  z.strictObject({
    operation: z.literal('synthesis.export'),
    caseId,
    snapshotId,
    filter: synthesisFilter,
    format: z.enum(['csv', 'json']),
    destination,
  }),
  z.strictObject({
    operation: z.literal('synthesis.correlate'),
    caseId,
    snapshotId,
    includeNotes: z.boolean(),
    windowSeconds: z.number().int().min(1).max(86400),
  }),
  z.strictObject({
    operation: z.literal('synthesis.results'),
    caseId,
    snapshotId,
    runId,
    dimension: correlationDimension.optional(),
    ...pagination,
  }),
  z.strictObject({
    operation: z.literal('synthesis.save'),
    caseId,
    snapshotId,
    runId,
    destination,
  }),
  z.strictObject({ operation: z.literal('synthesis.add'), caseId, snapshotId, selection }),
  z.strictObject({
    operation: z.literal('synthesis.locate'),
    caseId,
    snapshotId,
    selection,
    refIndex,
  }),
  z.strictObject({
    operation: z.literal('synthesis.locateCitation'),
    caseId,
    itemId: z.uuid(),
    refIndex,
  }),
] as const;
export type SynthesisRequest = z.infer<(typeof synthesisRequests)[number]>;
