import { z } from 'zod';
import { sourceU64, strictSourceRefSchema } from './source-ref';

const id = z.uuid();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const path = z
  .string()
  .min(1)
  .max(4096)
  .refine((v) => !v.includes('\0'));
const warnings = z.array(z.string().min(1).max(4096)).max(32);
const fields = z.record(z.string(), z.json());
export const memoryFormats = [
  'raw',
  'lime',
  'elf-core',
  'windows-dmp',
  'hiberfil',
  'unknown',
] as const;
export const volatilityPlugins = [
  'pslist',
  'psscan',
  'pstree',
  'netscan',
  'cmdline',
  'dlllist',
  'malfind',
  'hivelist',
] as const;
export const memoryPlugins = ['ioc-scan', 'vmk-scan', ...volatilityPlugins] as const;
export const memoryPlugin = z.enum(memoryPlugins);
export type MemoryPlugin = z.infer<typeof memoryPlugin>;
export const memoryMaxRows = 10_000;
export const memoryMaxScanBytes = 256 * 1024 * 1024;
const engine = z.enum(['builtin', 'volatility3', 'lovelycarve-lc107']);
export const memoryImageSummary = z.strictObject({
  id,
  caseId: id,
  path,
  name: z.string().min(1).max(4096),
  format: z.enum(memoryFormats),
  size: sourceU64,
  sha256,
  registeredAt: z.iso.datetime(),
  source: z.strictObject({
    access: z.literal('read-only'),
    device: sourceU64,
    inode: sourceU64,
    mtimeNs: z.string().regex(/^-?[0-9]+$/),
    ctimeNs: z.string().regex(/^-?[0-9]+$/),
  }),
  header: fields,
  segments: z
    .array(
      z.strictObject({
        fileOffset: sourceU64,
        fileSize: sourceU64,
        memorySize: sourceU64,
        physicalAddress: sourceU64.optional(),
        virtualAddress: sourceU64.optional(),
      }),
    )
    .max(4096),
  warnings,
});
export const memoryEngineDescriptor = z.strictObject({
  id: engine,
  state: z.enum(['available', 'unavailable']),
  version: z.string().min(1).nullable(),
  detail: z.string().min(1),
  plugins: z.array(memoryPlugin),
  symbols: z.enum(['not-required', 'image-dependent', 'unavailable']),
});
export const memoryTarget = z.strictObject({
  kind: z.literal('memory-artifact'),
  imageId: id,
  runId: id,
  rowIndex: sourceU64,
});
const scanOptions = z.strictObject({
  maxBytes: z
    .number()
    .int()
    .min(1)
    .max(memoryMaxScanBytes)
    .default(16 * 1024 * 1024),
  terms: z
    .array(
      z
        .string()
        .min(1)
        .max(128)
        .regex(/^[ \p{L}\p{N}\p{M}\p{P}\p{S}]+$/u),
    )
    .max(32)
    .default([]),
});
const vmkTarget = z.strictObject({
  diskEvidenceId: id,
  partitionId: z.number().int().min(0).max(255),
});
export const memoryRunInput = z.discriminatedUnion('plugin', [
  z.strictObject({ plugin: z.literal('ioc-scan'), scan: scanOptions }),
  z.strictObject({ plugin: z.literal('vmk-scan'), target: vmkTarget }),
  ...volatilityPlugins.map((plugin) => z.strictObject({ plugin: z.literal(plugin) })),
]);
export const memoryRunRecord = z
  .strictObject({
    id,
    caseId: id,
    imageId: id,
    input: memoryRunInput,
    engine: engine,
    pluginName: z.string().min(1).nullable(),
    engineVersion: z.string().min(1).nullable(),
    pluginVersion: z.string().min(1).nullable(),
    state: z.enum(['queued', 'running', 'succeeded', 'partial', 'failed', 'cancelled']),
    availability: z.enum(['available', 'unavailable']).nullable(),
    queuedAt: z.iso.datetime(),
    startedAt: z.iso.datetime().nullable(),
    finishedAt: z.iso.datetime().nullable(),
    count: z.number().int().min(0).max(memoryMaxRows),
    warnings,
    error: z
      .strictObject({ code: z.string().min(1), message: z.string().min(1).max(4096) })
      .nullable(),
  })
  .superRefine((run, ctx) => {
    const hasRows = run.state === 'succeeded' || run.state === 'partial';
    const active = run.state === 'queued' || run.state === 'running';
    const expected =
      run.input.plugin === 'ioc-scan'
        ? 'builtin'
        : run.input.plugin === 'vmk-scan'
          ? 'lovelycarve-lc107'
          : 'volatility3';
    if (
      run.engine !== expected ||
      active !== (run.finishedAt === null) ||
      (run.state === 'queued' && run.startedAt !== null) ||
      ((run.state === 'running' || hasRows) && run.startedAt === null) ||
      (!hasRows && run.count !== 0) ||
      (run.state === 'failed') !== (run.error !== null) ||
      (run.state === 'partial' && !run.warnings.length) ||
      (hasRows && (run.availability !== 'available' || !run.engineVersion || !run.pluginName))
    )
      ctx.addIssue({ code: 'custom', message: '内存分析运行状态不一致' });
  });
export const memoryArtifact = z
  .strictObject({
    target: memoryTarget,
    title: z.string().min(1).max(1024),
    fields,
    rawTreePath: z.array(z.number().int().nonnegative()).max(256).optional(),
    fileOffset: sourceU64.optional(),
    byteLength: sourceU64.optional(),
    virtualAddress: sourceU64.optional(),
    physicalAddress: sourceU64.optional(),
    engineOffset: sourceU64.optional(),
    ref: strictSourceRefSchema,
  })
  .superRefine((row, ctx) => {
    const { target, ref } = row;
    const range = ref.ranges?.[0];
    if (
      ref.origin !== target.runId ||
      ref.nodeId !== target.imageId ||
      ref.rowIndex !== target.rowIndex ||
      ref.evidenceId !== undefined ||
      ref.recordKeys?.virtualAddress !== row.virtualAddress ||
      ref.recordKeys?.physicalAddress !== row.physicalAddress ||
      ref.recordKeys?.engineOffset !== row.engineOffset ||
      ref.recordKeys?.rendererTreePath !== row.rawTreePath?.join('.') ||
      (row.fileOffset === undefined) !== (row.byteLength === undefined) ||
      (row.fileOffset === undefined
        ? ref.basis !== 'logical-only'
        : ref.basis !== 'physical-ranges' ||
          ref.ranges?.length !== 1 ||
          range?.unit !== 'bytes' ||
          range.offset !== row.fileOffset ||
          range.length !== row.byteLength)
    )
      ctx.addIssue({ code: 'custom', message: '内存结果与来源定位不一致' });
  });
export const memoryIndex = z
  .strictObject({
    version: z.literal(1),
    caseId: id,
    images: z.array(memoryImageSummary).max(128),
    runs: z.array(memoryRunRecord).max(1000),
  })
  .superRefine((doc, ctx) => {
    const images = new Set(doc.images.map((i) => i.id));
    if (
      images.size !== doc.images.length ||
      new Set(doc.runs.map((r) => r.id)).size !== doc.runs.length ||
      doc.images.some((i) => i.caseId !== doc.caseId) ||
      doc.runs.some((r) => r.caseId !== doc.caseId || !images.has(r.imageId))
    )
      ctx.addIssue({ code: 'custom', message: '内存工作区包含失效或跨案件引用' });
  });
export const memoryResult = z
  .strictObject({
    version: z.literal(1),
    run: memoryRunRecord,
    rows: z.array(memoryArtifact).max(memoryMaxRows),
  })
  .superRefine(({ run, rows }, ctx) => {
    if (
      !['succeeded', 'partial'].includes(run.state) ||
      run.count !== rows.length ||
      rows.some(
        ({ target, ref }, i) =>
          target.imageId !== run.imageId ||
          target.runId !== run.id ||
          target.rowIndex !== String(i) ||
          ref.table !== run.input.plugin ||
          ref.recordKeys?.pluginName !== run.pluginName ||
          ref.recordKeys?.engineVersion !== run.engineVersion ||
          (ref.recordKeys?.pluginVersion ?? null) !== run.pluginVersion,
      )
    )
      ctx.addIssue({ code: 'custom', message: '内存工作区产物与运行记录不一致' });
  });
export const memoryRequests = [
  z.strictObject({ operation: z.literal('memory.engines') }),
  z.strictObject({ operation: z.literal('memory.list'), caseId: id }),
  z.strictObject({
    operation: z.literal('memory.register'),
    caseId: id,
    path,
    raw: z.boolean().default(false),
  }),
  z.strictObject({
    operation: z.literal('memory.start'),
    caseId: id,
    imageId: id,
    input: memoryRunInput,
  }),
  z.strictObject({ operation: z.literal('memory.cancel'), caseId: id, runId: id }),
  z.strictObject({
    operation: z.literal('memory.page'),
    caseId: id,
    runId: id,
    page: z.number().int().min(0).max(memoryMaxRows),
    pageSize: z.number().int().min(1).max(100),
  }),
  z.strictObject({
    operation: z.literal('memory.export'),
    caseId: id,
    runId: id,
    destination: path,
    format: z.enum(['json', 'csv']),
  }),
] as const;

export type MemoryImageSummary = z.infer<typeof memoryImageSummary>;
export type MemoryEngineDescriptor = z.infer<typeof memoryEngineDescriptor>;
export type MemoryRunInput = z.infer<typeof memoryRunInput>;
export type MemoryRunRecord = z.infer<typeof memoryRunRecord>;
export type MemoryArtifact = z.infer<typeof memoryArtifact>;
export type MemoryIndex = z.infer<typeof memoryIndex>;
export type MemoryResult = z.infer<typeof memoryResult>;
export type MemoryTarget = z.infer<typeof memoryTarget>;
export type MemoryPage = { run: MemoryRunRecord; items: MemoryArtifact[]; total: number };
