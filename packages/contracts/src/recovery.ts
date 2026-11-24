import { z } from 'zod';
import type { SourceRef } from './source-ref';
import { nativeUnsigned } from './native-unsigned';

const evidenceId = z.string().uuid();
const scanId = z.string().uuid();
const candidateId = z.string().min(1).max(128);
export const recoveryMode = z.enum(['ntfs', 'signature']);
export type RecoveryMode = z.infer<typeof recoveryMode>;

export const recoveryStatus = z.enum([
  'queued',
  'running',
  'paused',
  'completed',
  'cancelled',
  'failed',
]);
export const recoveryHistoryRow = z
  .object({
    scanId,
    taskId: z.string(),
    imageId: z.string(),
    status: recoveryStatus,
    signatures: z.boolean(),
    scopeLabel: z.string(),
    truncated: z.boolean(),
    bytesScanned: nativeUnsigned,
    bytesTotal: nativeUnsigned,
    currentOffset: nativeUnsigned,
    signaturesFound: nativeUnsigned,
    artifactsFound: nativeUnsigned,
    filesystem: z
      .object({
        done: nativeUnsigned,
        total: nativeUnsigned.nullable(),
        files: nativeUnsigned,
        directories: nativeUnsigned,
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();
export type RecoveryProgress = { scanId: string; status: z.infer<typeof recoveryStatus> };
export type RecoveryHistoryRow = z.infer<typeof recoveryHistoryRow>;

export const recoveryRequests = [
  z.object({ operation: z.literal('recovery.history'), evidenceId }),
  z.object({ operation: z.literal('recovery.pause'), evidenceId, scanId }),
  z.object({ operation: z.literal('recovery.resume'), evidenceId, scanId }),
  z.object({
    operation: z.literal('recovery.delete'),
    evidenceId,
    scanId,
    confirmed: z.literal(true),
  }),
  z.object({ operation: z.literal('recovery.options'), evidenceId }),
  z.object({
    operation: z.literal('recovery.scan'),
    evidenceId,
    mode: recoveryMode,
    partition: z.number().int().min(0).max(255).optional(),
    formats: z
      .array(z.string().regex(/^[a-z0-9_-]{1,32}$/))
      .max(32)
      .default([]),
  }),
  z.object({
    operation: z.literal('recovery.page'),
    evidenceId,
    scanId,
    cursor: z
      .string()
      .regex(/^\d{1,20}$/)
      .optional(),
  }),
  z.object({ operation: z.literal('recovery.preview'), evidenceId, scanId, candidateId }),
  z.object({
    operation: z.literal('recovery.export'),
    evidenceId,
    scanId,
    candidateId,
    destination: z.string().min(1).max(4096),
  }),
] as const;

export type RecoveryRequest = z.infer<(typeof recoveryRequests)[number]>;
export type RecoveryScan = {
  scanId: string;
  mode: RecoveryMode;
  partition?: number;
  total: number;
  warnings: string[];
};
export type RecoveryOptions = {
  volumes: { id: number; label?: string; kind: string }[];
  formats: { id: string; name: string }[];
  latest: Partial<Record<RecoveryMode, RecoveryScan>>;
};
export type RecoveryItem = {
  id: string;
  name: string;
  source: string;
  sourceRef?: SourceRef;
  size: string;
  readable: boolean;
  warning?: string;
};
export type RecoveryPage = { items: RecoveryItem[]; total: number; nextCursor: string | null };
export type RecoveryPreview = { hex: string; warning?: string };
export type RecoveryExport = {
  recovered: number;
  failed: number;
  bytesWritten: string;
  reportPath: string | null;
  warnings: string[];
};
