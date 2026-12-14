import { z } from 'zod';
import { nativeUnsigned } from './native-unsigned';
import { sourceU64 } from './source-ref';
import { wiLiveCapabilities } from './wininspect-live-inspect';
import { wiOfflineCapabilities } from './wininspect-offline-capabilities';

export const wiWorkerProtocol = 'wininspect-worker-jsonl';
export const wiWorkerProtocolVersion = '1.0.0';
export const wiWorkerDescribeArg = '--describe';
export const wiWorkerStageLabels = {
  host: '主机信息',
  registry: '注册表痕迹',
  process: '进程信息',
  network: '网络连接',
  persistence: '持久化项',
  account: '账户信息',
  event_log: '系统日志',
  file: '文件痕迹',
  baseline: '基线核查',
  analysis: '研判还原',
} as const;

export const wiWorkerStageSchema = z.enum(
  Object.keys(wiWorkerStageLabels) as (keyof typeof wiWorkerStageLabels)[],
);
export const wiWorkerRunIdSchema = z.string().uuid();
const protocolVersion = z.literal(wiWorkerProtocolVersion);
const timestamp = z.string().datetime({ offset: true });
const shortText = z.string().min(1).max(1024);
const options = {
  days: z.number().int().min(1).max(0xffffffff),
  attachments: z.boolean(),
  evtx: z.boolean(),
};
const validOptions = (value: { attachments: boolean; evtx: boolean }) =>
  !value.evtx || value.attachments;

export const wiWorkerOptionsSchema = z.object(options).strict().refine(validOptions);
export type WiWorkerOptions = z.infer<typeof wiWorkerOptionsSchema>;

/** runDir must already be an absolute, controlled directory (validated by the adapter). */
export function wiWorkerCollectArgs(runId: string, runDir: string, options: WiWorkerOptions) {
  const { days, attachments, evtx } = wiWorkerOptionsSchema.parse(options);
  return [
    'collect',
    '--run-id',
    wiWorkerRunIdSchema.parse(runId),
    '--run-dir',
    runDir,
    '--days',
    String(days),
    ...(attachments ? ['--attachments'] : []),
    ...(evtx ? ['--evtx'] : []),
  ];
}

const stageDescriptor = z
  .object({ key: wiWorkerStageSchema, label: shortText })
  .strict()
  .refine(({ key, label }) => wiWorkerStageLabels[key] === label);
export const wiWorkerDescriptorSchema = z
  .object({
    protocol: z.literal(wiWorkerProtocol),
    protocolVersion,
    worker: z
      .object({
        name: shortText,
        version: shortText,
        upstreamCommit: z.string().regex(/^[a-f0-9]{40}(?![\s\S])/),
        subsystem: z.literal('console'),
      })
      .strict(),
    platform: shortText,
    capabilities: z
      .object({
        collect: z.boolean(),
        attachments: z.boolean(),
        evtx: z.boolean(),
        structuredProgress: z.boolean(),
        diagnosticsSidecar: z.boolean(),
        responseActions: z.literal(false),
        liveInspect: wiLiveCapabilities.optional(),
        offlineSnapshot: wiOfflineCapabilities.optional(),
      })
      .strict()
      .refine(validOptions),
    stages: z
      .array(stageDescriptor)
      .max(10)
      .refine((stages) => new Set(stages.map(({ key }) => key)).size === stages.length),
  })
  .strict();

export const wiWorkerRelativePathSchema = z
  .string()
  .max(4096)
  .refine(
    (path) =>
      path.split('/').every(
        (part) =>
          part.length > 0 &&
          // oxlint-disable-next-line no-control-regex -- Match the exact forbidden control-byte range.
          !/[<>:"\\|?*\u0000-\u001f]/u.test(part) &&
          !/[. ]$/.test(part) &&
          !/^(?:CON|CONIN\$|CONOUT\$|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?: *\.|$)/i.test(part),
      ),
    '文件引用必须是受控相对路径（仅用 / 分隔）',
  );

export const wiWorkerSha256Schema = z.string().regex(/^[a-f0-9]{64}(?![\s\S])/);
export const wiWorkerFileRefSchema = z
  .object({
    relativePath: wiWorkerRelativePathSchema,
    sizeBytes: sourceU64,
    sha256: wiWorkerSha256Schema,
  })
  .strict();

const envelope = {
  protocolVersion,
  runId: wiWorkerRunIdSchema,
  seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  timestamp,
  elapsedMs: nativeUnsigned,
};
export const wiWorkerEventSchema = z
  .discriminatedUnion('kind', [
    z
      .object({
        ...envelope,
        kind: z.literal('started'),
        ...options,
        elevated: z.boolean().nullable().optional(),
      })
      .strict(),
    z
      .object({
        ...envelope,
        kind: z.literal('stage'),
        stage: wiWorkerStageSchema,
        status: z.enum(['running', 'done', 'partial', 'failed', 'skipped']),
        summary: shortText,
        // Observed counts, not measures of collection coverage.
        counts: z.record(z.string(), nativeUnsigned).optional(),
        sourceIssues: nativeUnsigned.optional(),
      })
      .strict(),
    z
      .object({
        ...envelope,
        kind: z.literal('terminal'),
        // Only complete/partial authorize artifact verification for import.
        // A failed/cancelled receipt may list leftovers, which must not be read or imported.
        outcome: z.enum(['complete', 'partial', 'failed', 'cancelled']),
        report: wiWorkerFileRefSchema.optional(),
        diagnostics: wiWorkerFileRefSchema.optional(),
        bundle: z.object({ relativePath: wiWorkerRelativePathSchema }).strict().optional(),
        summary: shortText.optional(),
        errorCode: shortText.optional(),
        errorMessage: shortText.optional(),
      })
      .strict(),
  ])
  .superRefine((event, ctx) => {
    if (event.kind === 'started' && !validOptions(event))
      ctx.addIssue({ code: 'custom', path: ['evtx'], message: '--evtx 需要 --attachments' });
    if (
      event.kind === 'terminal' &&
      ['complete', 'partial'].includes(event.outcome) &&
      !event.report
    )
      ctx.addIssue({ code: 'custom', path: ['report'], message: '终态缺少报告引用' });
  });

export const wiWorkerSourceStatusSchema = z.enum([
  'ok',
  'empty',
  'access-denied',
  'channel-missing',
  'truncated',
  'parse-failed',
  'unsupported',
  'error',
]);

export const wiWorkerDiagnosticsSchema = z
  .object({
    protocolVersion,
    runId: wiWorkerRunIdSchema,
    generatedAt: timestamp,
    sources: z.array(
      z
        .object({
          stage: wiWorkerStageSchema,
          sourceId: shortText,
          label: shortText,
          status: wiWorkerSourceStatusSchema,
          recordCount: nativeUnsigned.optional(),
          truncated: z.boolean().optional(),
          code: shortText.optional(),
          detail: z.string().optional(),
        })
        .strict(),
    ),
  })
  .strict();

export type WiWorkerDescriptor = z.infer<typeof wiWorkerDescriptorSchema>;
export type WiWorkerEvent = z.infer<typeof wiWorkerEventSchema>;
export type WiWorkerFileRef = z.infer<typeof wiWorkerFileRefSchema>;
export type WiWorkerDiagnostics = z.infer<typeof wiWorkerDiagnosticsSchema>;
export type WiWorkerTerminal = Extract<WiWorkerEvent, { kind: 'terminal' }>;

export function wiWorkerSourceHasIssue(source: WiWorkerDiagnostics['sources'][number]) {
  return source.truncated === true || (source.status !== 'ok' && source.status !== 'empty');
}
