import { z } from 'zod';

const id = z.uuid();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const model = z.string().trim().min(1).max(180);
export const assistantProvider = z.enum([
  'offline-deterministic',
  'local-loopback-openai',
  'remote-openai-optin',
]);
export const assistantConfig = z.discriminatedUnion('provider', [
  z.strictObject({ provider: z.literal('offline-deterministic') }),
  z.strictObject({
    provider: z.literal('local-loopback-openai'),
    endpoint: z.string().max(2048),
    model,
  }),
  z.strictObject({
    provider: z.literal('remote-openai-optin'),
    endpoint: z.string().max(2048),
    model,
    remoteEnabled: z.literal(true),
  }),
]);
export const assistantKinds = ['candidates', 'tasks', 'report'] as const;
export const assistantLabels = {
  candidates: '候选线索提取',
  tasks: '下一步调查任务',
  report: '调查报告草稿',
};
export const providerLabels = {
  'offline-deterministic': '完全离线 · 本地规则',
  'local-loopback-openai': '本机回环模型',
  'remote-openai-optin': '外部模型 · 逐次确认',
};
const kind = z.enum(assistantKinds);
const key = z.string().min(1).max(100);
const refs = z.array(key).max(24);
const citations = { evidenceItemIds: z.array(key).max(48), sourceRefs: refs };
export const assistantFocus = {
  candidates: ['observation', 'indicator', 'correlation'],
  tasks: ['verify-source', 'compare-sources', 'check-coverage'],
  report: ['observations', 'limitations'],
} as const;
const units = <T extends readonly [string, ...string[]]>(choices: T) =>
  z
    .array(z.strictObject({ focus: z.enum(choices), ...citations }))
    .min(1)
    .max(24);
export const candidateExtractionResult = z.strictObject({
  kind: z.literal('candidates'),
  items: units(assistantFocus.candidates),
});
export const taskSuggestionResult = z.strictObject({
  kind: z.literal('tasks'),
  items: units(assistantFocus.tasks),
});
export const reportDraftResult = z.strictObject({
  kind: z.literal('report'),
  items: units(assistantFocus.report),
});
export const assistantResult = z.discriminatedUnion('kind', [
  candidateExtractionResult,
  taskSuggestionResult,
  reportDraftResult,
]);
export type CandidateExtractionResult = z.infer<typeof candidateExtractionResult>;
export type TaskSuggestionResult = z.infer<typeof taskSuggestionResult>;
export type ReportDraftResult = z.infer<typeof reportDraftResult>;
export const assistantRow = z.strictObject({
  key,
  category: z.enum(['basket', 'correlation', 'note', 'report']),
  label: z.string().max(200),
  snippet: z.string().max(700),
  itemIds: z.array(id).max(48),
  caveat: z.string().max(240),
});
export const assistantPreview = z.strictObject({
  id,
  caseId: id,
  kind,
  provider: assistantProvider,
  endpoint: z.string(),
  rows: z.array(assistantRow).min(1).max(24),
  payload: z.string(),
  bytes: z.number().int().nonnegative(),
  sha256: digest,
  expiresAt: z.iso.datetime(),
});
export const assistantConfirmation = z.strictObject({ token: id });
export const reviewStatus = z.enum(['draft', 'accepted', 'rejected']);
export const assistantProvenance = z.strictObject({
  provider: assistantProvider,
  model,
  providerVersion: z.string(),
  snapshotDigest: digest,
  reviewedAt: z.iso.datetime(),
  draftId: id,
});
const entry = z
  .strictObject({
    id,
    ...citations,
    title: z.string().max(200),
    text: z.string().min(1).max(8192),
    grounding: z.enum(['grounded', 'ungrounded']),
    reviewedText: z.string().max(8192).optional(),
    status: reviewStatus,
    reviewedAt: z.iso.datetime().optional(),
  })
  .refine(
    (r) =>
      (r.status === 'draft') === (r.reviewedAt === undefined) &&
      (r.status === 'draft') === (r.reviewedText === undefined) &&
      (r.status !== 'accepted' || r.grounding === 'grounded'),
    '草稿复核状态不一致',
  );
export const assistantBatch = z.strictObject({
  id,
  kind,
  provider: assistantProvider,
  model,
  providerVersion: z.string(),
  snapshotDigest: digest,
  payloadDigest: digest,
  stamps: z.array(z.tuple([id, digest])).max(24 * 48),
  createdAt: z.iso.datetime(),
  rows: z.array(assistantRow).min(1).max(24),
  items: z.array(entry).min(1).max(24),
});
const transmission = z.strictObject({
  id,
  provider: z.enum(['local-loopback-openai', 'remote-openai-optin']),
  origin: z.string(),
  sha256: digest,
  bytes: z.number().int().nonnegative(),
  at: z.iso.datetime(),
  state: z.enum(['authorized', 'completed', 'failed', 'cancelled']),
});
export const assistantDocument = z.strictObject({
  version: z.literal(1),
  caseId: id,
  batches: z.array(assistantBatch).max(250),
  transmissions: z.array(transmission).max(2000),
});

export const assistantErrorCodes = [
  'ASSISTANT_TIMEOUT',
  'ASSISTANT_CONNECTION',
  'ASSISTANT_CANCELLED',
  'ASSISTANT_JSON',
  'ASSISTANT_SCHEMA',
  'ASSISTANT_UNGROUNDED',
  'ASSISTANT_CONFIRMATION',
  'ASSISTANT_ENDPOINT',
  'ASSISTANT_SIZE',
  'ASSISTANT_CORRUPT',
] as const;
export const assistantRequests = [
  z.strictObject({ operation: z.literal('assistant.settings') }),
  z.strictObject({
    operation: z.literal('assistant.configure'),
    config: assistantConfig,
    apiKey: z
      .string()
      .trim()
      .max(4096)
      .regex(/^[\x21-\x7e]*$/)
      .optional(),
  }),
  z.strictObject({ operation: z.literal('assistant.get'), caseId: id }),
  z.strictObject({
    operation: z.literal('assistant.preview'),
    caseId: id,
    kind,
    keys: z.array(key).min(1).max(24),
    redact: z.boolean(),
  }),
  z.strictObject({
    operation: z.literal('assistant.confirm'),
    caseId: id,
    previewId: id,
    sha256: digest,
  }),
  z.strictObject({
    operation: z.literal('assistant.generate'),
    caseId: id,
    previewId: id,
    token: id.optional(),
  }),
  z.strictObject({ operation: z.literal('assistant.cancel'), caseId: id, previewId: id }),
  z.strictObject({
    operation: z.literal('assistant.review'),
    caseId: id,
    draftId: id,
    decision: z.enum(['accepted', 'rejected']),
    text: z.string().trim().min(1).max(8192),
  }),
] as const;
export type AssistantRequest = z.infer<(typeof assistantRequests)[number]>;
export type AssistantResult = z.infer<typeof assistantResult>;
export type AssistantRow = z.infer<typeof assistantRow>;
export type AssistantConfig = z.infer<typeof assistantConfig>;
export type AssistantPreview = z.infer<typeof assistantPreview>;
export type AssistantDocument = z.infer<typeof assistantDocument>;
export type AssistantBatch = z.infer<typeof assistantBatch>;
export type AssistantProvenance = z.infer<typeof assistantProvenance>;
export type AssistantKind = (typeof assistantKinds)[number];
