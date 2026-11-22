import { z } from 'zod';
import { sourceI64, sourceU64 } from './source-ref';

const text = z.string();
const token = text
  .min(1)
  .max(4096)
  .refine((s) => !s.includes('\0'));
const id = { evidenceId: z.string().uuid() };
const safeNumber = z.number().int().refine(Number.isSafeInteger).transform(String);
const i64 = z
  .union([text, safeNumber])
  .pipe(sourceI64)
  .transform((s) => BigInt(s).toString());
const u64 = z.union([text, safeNumber]).pipe(sourceU64);
function hasExactNumbers(value: unknown): boolean {
  if (typeof value === 'number')
    return Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value));
  return !value || typeof value !== 'object' || Object.values(value).every(hasExactNumbers);
}
const jsonObject = z
  .record(z.string(), z.unknown())
  .refine(
    (options) => z.json().safeParse(options).success && hasExactNumbers(options),
    '选项必须是 JSON 对象；超出安全整数范围请用十进制字符串',
  );
const taskId = i64.refine((s) => BigInt(s) > 0n);
const actionsJson = text.max(65536).refine((value) => {
  try {
    return z
      .array(z.object({ action: token, params: z.json().optional() }).passthrough())
      .safeParse(JSON.parse(value)).success;
  } catch {
    return false;
  }
}, '后置动作必须是 JSON 动作数组');

export const pluginAnalysisRequests = [
  z.object({ operation: z.literal('evidence.detectOs'), ...id }),
  z.object({ operation: z.literal('evidence.detectPlatform'), ...id }),
  z.object({ operation: z.literal('plugins.list'), ...id }),
  z.object({ operation: z.literal('plugins.install'), ...id, archive: token.max(32768) }),
  z.object({
    operation: z.literal('plugins.uninstall'),
    ...id,
    pluginId: token,
    confirmed: z.literal(true),
  }),
  z.object({ operation: z.literal('plugins.restart'), ...id, pluginId: token }),
  z.object({ operation: z.literal('plugins.functions'), ...id }),
  z.object({ operation: z.literal('plugins.systems'), ...id }),
  z.object({ operation: z.literal('plugins.tasksList'), ...id }),
  z.object({ operation: z.literal('plugins.taskGet'), ...id, taskId }),
  z.object({
    operation: z.literal('plugins.taskCreate'),
    ...id,
    function: token,
    nodeId: token.optional(),
    fileName: token.optional(),
    systemId: token.optional(),
    options: jsonObject.optional(),
  }),
  z.object({ operation: z.literal('plugins.taskStart'), ...id, taskId }),
  z.object({ operation: z.literal('plugins.taskCancel'), ...id, taskId }),
  z.object({ operation: z.literal('plugins.taskRestart'), ...id, taskId }),
  z.object({
    operation: z.literal('plugins.taskDelete'),
    ...id,
    taskId,
    confirmed: z.literal(true),
  }),
  z.object({
    operation: z.literal('plugins.setPostActions'),
    ...id,
    actionsJson: actionsJson.optional(),
  }),
  z.object({ operation: z.literal('analysis.tree'), ...id }),
  z.object({
    operation: z.literal('analysis.records'),
    ...id,
    runId: token,
    recordType: token,
    legacy: z.boolean().optional(),
    keyword: text.max(4096).optional(),
    sort: token.optional(),
    descending: z.boolean().optional(),
    skip: i64.refine((s) => BigInt(s) >= 0n).default('0'),
    limit: i64.refine((s) => BigInt(s) >= 1n && BigInt(s) <= 500n).default('100'),
  }),
  z.object({ operation: z.literal('analysis.recordDetail'), ...id, recordId: token }),
  z.object({ operation: z.literal('analysis.runAudit'), ...id, runId: token }),
] as const;
export type PluginAnalysisRequest = z.output<(typeof pluginAnalysisRequests)[number]>;
export type PluginAnalysisInput = z.input<(typeof pluginAnalysisRequests)[number]>;

export const pluginCaseWrites: ReadonlySet<string> = new Set([
  'plugins.taskCreate',
  'plugins.taskStart',
  'plugins.taskCancel',
  'plugins.taskRestart',
  'plugins.taskDelete',
  'plugins.setPostActions',
  // Platform detection also writes derived metadata when a case is open.
  'evidence.detectPlatform',
]);

const strings = z.array(text);
const object = z.record(text, z.unknown());
const marker = z.object({ path: text, present: z.boolean() }).passthrough();
const label = z.object({ id: text, label: text }).passthrough();
export const pluginListSchema = z
  .object({
    packages: z.array(
      z
        .object({
          id: text,
          name: text,
          version: text,
          directory: text,
          library: text,
          libraryPresent: z.boolean(),
          removable: z.boolean(),
          memoryLimit: u64,
          fingerprint: text,
          state: text,
          error: text.nullable(),
          permissions: strings,
          analyzers: z.array(z.object({ id: text, name: text }).passthrough()),
        })
        .passthrough(),
    ),
    rejected: z.array(z.object({ directory: text, error: text }).passthrough()),
    installDirectory: text.nullable(),
  })
  .passthrough();
export const pluginInstallSchema = z
  .object({ pluginId: text, version: text, replaced: text.nullable() })
  .passthrough();
export const pluginFunctionsSchema = z.array(
  z
    .object({
      function: text,
      pluginId: text,
      displayName: text,
      scope: z.enum(['system', 'evidence', 'files']),
      platforms: strings,
      internal: z.boolean(),
      trigger: text,
      options: z.array(label.extend({ kind: text, choices: z.array(label), default: z.json() })),
    })
    .passthrough(),
);
export const pluginSystemsSchema = z.array(
  z
    .object({
      id: text,
      family: text,
      product: text,
      version: text.nullable(),
      label: text,
      root: text,
      mounts: z.array(
        z.object({ path: text, root: text, source: text, nodePath: text }).passthrough(),
      ),
    })
    .passthrough(),
);
export const detectedOsSchema = z
  .object({
    imageId: text,
    partitions: z.array(
      z
        .object({
          partitionId: z.number().int().min(0).max(255),
          partitionLabel: text,
          error: text.nullable(),
          detections: z.array(
            z.object({ family: text, productName: text, version: text.nullable() }).passthrough(),
          ),
        })
        .passthrough(),
    ),
  })
  .passthrough();
export const detectedPlatformSchema = z
  .object({
    imageId: text,
    displayPlatformName: text,
    platform: text.nullable(),
    platforms: strings,
    warnings: strings,
    partitions: z.array(
      z
        .object({
          label: text,
          nativeMarkers: z.array(marker),
          goMarkers: z.array(marker),
          ftype: u64.nullable(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

const status = z.enum([
  'created',
  'queued',
  'running',
  'success',
  'failed',
  'cancel',
  'pause',
  'offline',
]);
export const pluginTaskSchema = z
  .object({
    id: taskId,
    name: text,
    displayName: text,
    evidenceId: i64,
    progress: i64,
    status,
    params: object,
    result: z
      .object({
        summary: text.nullable(),
        runId: text.nullable(),
        recordCount: u64,
        warningCount: u64,
        timelineCount: u64,
        syntheticBytes: u64,
      })
      .passthrough()
      .nullable(),
    info: object,
  })
  .passthrough();
export const pluginTaskCreateSchema = z
  .object({ task: pluginTaskSchema, created: z.boolean() })
  .passthrough();
export const nativePluginTaskSchema = z
  .object({
    id: text,
    imageId: text,
    source: z.literal('plugin'),
    status,
    cancelling: z.boolean(),
    automatic: z.boolean(),
    error: text.nullable(),
    job: pluginTaskSchema,
    progress: z.object({ unit: text, done: u64, total: u64.nullable() }).passthrough().nullable(),
    actions: z.array(z.enum(['cancel', 'pause', 'resume', 'start', 'restart', 'remove'])),
  })
  .passthrough();

const analysisNodeSchema = z
  .object({
    nodeId: text,
    kind: z.enum(['evidence', 'class', 'function', 'result']),
    label: text,
    imageId: text,
    runId: text,
    artifactType: text,
    targetLabel: text,
    legacy: z.boolean(),
    childCount: u64,
    warningCount: u64,
    get children(): z.ZodArray<typeof analysisNodeSchema> {
      return z.array(analysisNodeSchema);
    },
  })
  .passthrough();
export const analysisTreeSchema = z.array(analysisNodeSchema);
const column = label.extend({
  kind: text,
  hidden: z.boolean(),
  key: z.boolean(),
  choices: z.array(label),
});
const record = z
  .object({
    recordId: text,
    runId: text,
    imageId: text,
    recordType: text,
    title: text,
    legacy: z.boolean(),
    values: object,
    sources: z.array(
      z
        .object({
          root: text.optional(),
          path: text.optional(),
          nodeId: text.optional(),
          offset: u64.optional(),
          length: u64.optional(),
          note: text.optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();
export const analysisPageSchema = z
  .object({
    total: u64,
    columns: z.array(column),
    items: z.array(record).max(500),
  })
  .passthrough();
export const analysisDetailSchema = z.object({ record, columns: z.array(column) }).passthrough();
export const analysisAuditSchema = z
  .object({
    runId: text,
    state: text,
    pluginId: text,
    pluginVersion: text,
    analyzerName: text,
    target: z.object({ kind: text, id: text, label: text }).passthrough(),
    options: object,
    profile: object,
    inputs: z.array(z.object({ path: text, size: u64 }).passthrough()),
    inputCount: u64,
    recordCount: u64,
    warningCount: u64,
    warnings: z.array(object),
    recordTypes: z.array(z.object({ recordType: text, count: u64 }).passthrough()),
    badRegions: z.array(z.object({ offset: u64, len: u64 }).passthrough()),
    syntheticBytes: u64,
  })
  .passthrough();

export type PluginList = z.output<typeof pluginListSchema>;
export type PluginFunctions = z.output<typeof pluginFunctionsSchema>;
export type PluginSystems = z.output<typeof pluginSystemsSchema>;
export type NativePluginTask = z.output<typeof nativePluginTaskSchema>;
export type PluginTaskCreate = z.output<typeof pluginTaskCreateSchema>;
export type DetectedOs = z.output<typeof detectedOsSchema>;
export type DetectedPlatform = z.output<typeof detectedPlatformSchema>;
export type AnalysisTree = z.output<typeof analysisTreeSchema>;
export type AnalysisNode = AnalysisTree[number];
export type AnalysisPage = z.output<typeof analysisPageSchema>;
export type AnalysisDetail = z.output<typeof analysisDetailSchema>;
export type AnalysisAudit = z.output<typeof analysisAuditSchema>;
