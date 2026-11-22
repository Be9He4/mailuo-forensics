import { z } from 'zod';
import { sourceRefSchema, sourceU64 } from './source-ref';

export const streamPreviewLimit = 1_048_576;
export const directoryStatsLimit = 20_000;
export const ext4JournalReadLimit = 64 * 1024 * 1024;
export const streamMaxBytes = z.number().int().min(1).max(streamPreviewLimit);
const node = { evidenceId: z.string().uuid(), path: z.string().max(4096) };
const file = { ...node, path: node.path.min(1) };
const stream = {
  ...file,
  streamName: z
    .string()
    .min(1)
    .max(4096)
    .refine((s) => !s.includes('\0')),
};

export const filesystemForensicsRequests = [
  z.object({ operation: z.literal('files.streams'), ...file }),
  z.object({
    operation: z.literal('files.streamPreview'),
    ...stream,
    maxBytes: streamMaxBytes.default(streamPreviewLimit),
  }),
  z.object({
    operation: z.literal('files.streamExport'),
    ...stream,
    destination: z.string().min(1).max(4096),
  }),
  z.object({ operation: z.literal('files.dirStats'), ...node }),
  z.object({ operation: z.literal('files.ext4Journal'), ...node }),
  z.object({
    operation: z.literal('files.ext4JournalBlocks'),
    ...node,
    cursor: z.string().min(1).max(512).optional(),
    pageSize: z.number().int().min(1).max(500).default(100),
  }),
] as const;
export type FilesystemForensicsRequest = z.output<(typeof filesystemForensicsRequests)[number]>;
export const streamsSchema = z.array(
  z.object({ name: z.string(), size: sourceU64, resident: z.boolean() }).passthrough(),
);
export const streamWireSchema = z
  .object({
    encoding: z.literal('hex'),
    data: z
      .string()
      .max(streamPreviewLimit * 2)
      .refine((data) => data.length % 2 === 0 && !/[^a-f0-9]/i.test(data), '无效十六进制数据'),
  })
  .passthrough();

export const streamPreviewSchema = streamWireSchema.extend({
  text: z.string(),
  utf8Replaced: z.boolean(),
  bytesRead: sourceU64,
  maxBytes: streamMaxBytes,
  reachedLimit: z.boolean(),
  sourceRef: sourceRefSchema,
});
export const streamExportReceiptSchema = z.object({
  destination: z.string(),
  bytes: sourceU64,
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  verifiedAt: z.string(),
});
export const dirStatsSchema = z
  .object({
    nodeId: z.string(),
    path: z.string(),
    fileCount: sourceU64,
    dirCount: sourceU64,
    totalBytes: sourceU64,
    largestFiles: z.array(
      z
        .object({
          path: z.string(),
          node: z.object({ size: sourceU64, inode: sourceU64.nullish() }).passthrough(),
        })
        .passthrough(),
    ),
    extensions: z.array(
      z
        .object({
          extension: z.string(),
          count: sourceU64,
          bytes: sourceU64,
        })
        .passthrough(),
    ),
    earliestTimestamp: z.string().nullable(),
    latestTimestamp: z.string().nullable(),
    truncated: z.boolean(),
  })
  .passthrough();

const journalBlock = z
  .object({
    sequence: sourceU64,
    fsBlock: sourceU64,
    journalOffset: sourceU64,
  })
  .passthrough();
const diagnostics = { truncated: z.boolean().optional(), warnings: z.array(z.string()).optional() };
export const ext4JournalSchema = z
  .object({
    blockSize: sourceU64,
    transactions: sourceU64,
    blocks: z.array(journalBlock),
    revoked: z.array(sourceU64),
    ...diagnostics,
  })
  .passthrough();
export const ext4JournalBlocksSchema = z
  .object({
    blockSize: sourceU64,
    transactions: sourceU64,
    items: z.array(journalBlock),
    revokedTotal: sourceU64,
    nextCursor: z.string().nullable(),
    total: sourceU64.optional(),
    ...diagnostics,
    truncated: z.boolean(),
  })
  .passthrough();
export type Streams = z.infer<typeof streamsSchema>;
export type StreamPreview = z.infer<typeof streamPreviewSchema>;
export type StreamExportReceipt = z.infer<typeof streamExportReceiptSchema>;
export type DirStats = z.infer<typeof dirStatsSchema>;
export type Ext4Journal = z.infer<typeof ext4JournalSchema>;
export type Ext4JournalBlocks = z.infer<typeof ext4JournalBlocksSchema>;
