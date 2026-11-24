import { z } from 'zod';
import { nativeUnsigned } from './native-unsigned';
import type { StreamExportReceipt } from './filesystem-forensics';

const evidenceId = z.string().uuid();
const searchId = z.string().uuid();
const destination = z.string().min(1).max(4096);
const readFaultPolicy = z.enum(['zeroFillAndReport', 'strict']);
const mode = z.enum(['source', 'unlockedPartitions']);

export const nativeExportRequests = [
  z.object({
    operation: z.literal('searches.nativeHistory'),
    evidenceId,
    limit: z.number().int().min(1).max(500).optional(),
  }),
  z.object({
    operation: z.literal('searches.delete'),
    evidenceId,
    searchId,
    confirmed: z.literal(true),
  }),
  z.object({
    operation: z.literal('searches.export'),
    evidenceId,
    searchId,
    destination,
    keyword: z.string().max(4096).optional(),
    distinct: z.enum(['none', 'file', 'sha256']).optional(),
  }),
  z.object({ operation: z.literal('evidence.badRegions'), evidenceId }),
  z.object({
    operation: z.literal('evidence.exportRaw'),
    evidenceId,
    destination,
    readFaultPolicy: readFaultPolicy.optional(),
    mode: mode.optional(),
  }),
] as const;

export type NativeExportRequest = z.infer<(typeof nativeExportRequests)[number]>;
export type NativeExportWrite = Extract<NativeExportRequest, { destination: string }>;

export const nativeSearchHistoryRow = z
  .object({
    searchId,
    imageId: z.string(),
    keywords: z.array(z.string()),
    regexes: z.array(z.string()),
    status: z.string(),
    filesTotal: nativeUnsigned,
    filesScanned: nativeUnsigned,
    matchedFileCount: nativeUnsigned,
    totalMatches: nativeUnsigned,
    recordCount: nativeUnsigned,
    readErrors: nativeUnsigned,
  })
  .passthrough();
export type NativeSearchHistoryRow = z.infer<typeof nativeSearchHistoryRow>;

export const badRegionsSchema = z
  .object({
    badRegions: z.array(z.object({ offset: nativeUnsigned, len: nativeUnsigned }).passthrough()),
    syntheticBytes: nativeUnsigned,
    readFaultsDetected: z.boolean(),
  })
  .passthrough();
export type BadRegions = z.infer<typeof badRegionsSchema>;
export const nativeCsvResult = z
  .object({
    outputPath: z.string(),
    recordCount: nativeUnsigned,
  })
  .passthrough();
export const nativeRawResult = badRegionsSchema.extend({ bytesWritten: nativeUnsigned });
export type NativeExportReceipt = StreamExportReceipt &
  (
    | { recordCount: string }
    | (BadRegions & {
        mode: z.infer<typeof mode>;
        readFaultPolicy: z.infer<typeof readFaultPolicy>;
      })
  );
