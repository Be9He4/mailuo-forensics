import type { FilePage } from './index';
import { z } from 'zod';
import { badRegionsSchema } from './native-exports';
import { nativeUnsigned } from './native-unsigned';
import { sourceU64 } from './source-ref';
import type { StreamExportReceipt } from './filesystem-forensics';

const evidenceId = z.string().uuid();
const nodeId = z
  .string()
  .min(1)
  .max(4096)
  .refine((id) => !id.includes('\0'));
const parentId = z.union([nodeId, z.literal('')]);
const parentIds = z.array(nodeId).min(1).max(500);
const text = z.string().max(1024);
const extensions = z.array(z.string().max(128)).max(128);
const timeRange = z.object({ from: text.optional(), to: text.optional() }).strict();
const flatFilter = z
  .object({
    keyword: text.optional(),
    nameQuery: text.optional(),
    pathQuery: text.optional(),
    extQuery: text.optional(),
    kindQuery: text.optional(),
    linkQuery: text.optional(),
    inodeQuery: text.optional(),
    deleted: z.boolean().optional(),
    sizeGe: sourceU64.optional(),
    sizeLe: sourceU64.optional(),
    sizeMod: z.object({ divisor: sourceU64, remainder: sourceU64 }).strict().optional(),
    timeCreated: timeRange.optional(),
    timeAccessed: timeRange.optional(),
    timeModified: timeRange.optional(),
    extensions: extensions.optional(),
    otherCategoryExts: extensions.optional(),
  })
  .strict();
const encoding = z.enum(['ascii', 'utf-8', 'utf-16le', 'utf-16be']);
export const stringsWindowBytes = '1048576';
export const browseToolsRequests = [
  z.object({
    operation: z.literal('files.flatList'),
    evidenceId,
    parentId,
    allowAllFiles: z.literal(true),
    keyword: text.optional(),
    sort: z
      .enum([
        'kind',
        'name',
        'ext',
        'size',
        'created',
        'accessed',
        'modified',
        'link',
        'inode',
        'path',
        'deleted',
      ])
      .optional(),
    sortdesc: z.boolean().optional(),
    skip: z.number().int().min(0).max(5_000_000).optional(),
    limit: z.number().int().min(1).max(500).optional(),
    filter: flatFilter.optional(),
    refresh: z.boolean().optional(),
  }),
  z.object({ operation: z.literal('files.extCounts'), evidenceId, parentId }),
  z.object({ operation: z.literal('files.emptyDirs'), evidenceId, parentIds }),
  z.object({ operation: z.literal('files.childCounts'), evidenceId, parentIds }),
  z.object({
    operation: z.literal('files.ancestors'),
    evidenceId,
    nodeId,
    withPage: z.literal(true).optional(),
  }),
  z.object({
    operation: z.literal('files.lookup'),
    evidenceId,
    rootId: nodeId,
    path: z
      .string()
      .min(1)
      .max(8192)
      .refine(
        (p) =>
          !p.startsWith('/') &&
          !/[\\\0]/.test(p) &&
          !/^[a-z]:/i.test(p) &&
          p.split('/').length <= 256 &&
          !p.split('/').includes('..'),
        '请输入所选根目录下以 / 分隔的相对路径',
      ),
  }),
  z.object({ operation: z.literal('files.identify'), evidenceId, nodeId }),
  z.object({
    operation: z.literal('files.strings'),
    evidenceId,
    nodeId,
    encoding,
    minLength: z.number().int().min(1).max(4096).default(4),
    offset: sourceU64.default('0'),
    length: sourceU64
      .refine((n) => BigInt(n) > 0n && BigInt(n) <= BigInt(stringsWindowBytes))
      .default(stringsWindowBytes),
    limit: z.number().int().min(1).max(10_000).default(200),
  }),
  z.object({
    operation: z.literal('files.mactimeExport'),
    evidenceId,
    nodeId: parentId,
    destination: z.string().min(1).max(4096),
  }),
] as const;
export type BrowseToolsRequest = z.infer<(typeof browseToolsRequests)[number]>;

export const flatNode = z
  .object({
    id: nodeId,
    name: z.string(),
    kind: z.enum(['dir', 'file', 'symlink', 'unallocated']),
    size: nativeUnsigned,
    inode: nativeUnsigned.nullish(),
    deleted: z.boolean(),
  })
  .passthrough();
export const flatPage = z
  .object({
    items: z.array(z.object({ node: flatNode, path: z.string() }).passthrough()).max(500),
    total: nativeUnsigned,
    truncated: z.boolean(),
  })
  .passthrough();
export const extensionCounts = z
  .object({
    counts: z.record(z.string(), nativeUnsigned),
    total: nativeUnsigned,
  })
  .passthrough();
export const locateResult = z
  .object({
    nodeId,
    volumeKey: z.string(),
    frames: z.array(z.object({ id: nodeId, name: z.string(), kind: z.string() }).passthrough()),
    fileId: nodeId.nullable(),
  })
  .passthrough();
export const identification = z
  .object({
    label: z.string(),
    mimeType: z.string(),
    group: z.string(),
    description: z.string(),
    extensions: z.array(z.string()),
    isText: z.boolean(),
    score: z.number().min(0).max(1),
    inferred: z.boolean(),
    fileLen: nativeUnsigned,
  })
  .passthrough();
export const extractedStrings = z
  .object({
    strings: z
      .array(
        z
          .object({ offset: nativeUnsigned, text: z.string(), truncated: z.boolean() })
          .passthrough(),
      )
      .max(10_000),
    encoding,
    offset: nativeUnsigned,
    size: nativeUnsigned,
    bytesRead: nativeUnsigned,
    truncated: z.boolean(),
    taskId: z.string(),
    readFaults: badRegionsSchema,
  })
  .passthrough();
export const mactimeSummary = z
  .object({
    linesWritten: nativeUnsigned,
    bytesWritten: nativeUnsigned,
    cancelled: z.boolean(),
  })
  .passthrough();

export type FlatPage = z.infer<typeof flatPage>;
export type ExtensionCounts = z.infer<typeof extensionCounts>;
export type BrowseLocation = z.infer<typeof locateResult>;
export type BrowseFileLocation = BrowseLocation & { page: FilePage; cursors: (string | null)[] };
export type FileIdentification = z.infer<typeof identification>;
export type FileStrings = z.infer<typeof extractedStrings>;
export type MactimeReceipt = z.infer<typeof mactimeSummary> & StreamExportReceipt;
