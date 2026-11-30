import { z } from 'zod';
import {
  wiWorkerFileRefSchema,
  wiWorkerOptionsSchema,
  wiWorkerRunIdSchema,
  wiWorkerSha256Schema,
} from './wininspect-worker';

export const standaloneCollectorManifestTitle = 'Mailuo Standalone Collector evidence manifest v1';
export const standaloneCollectorReceiptName = 'collector-receipt.json';
const version = z
  .string()
  .max(64)
  .regex(/^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?$/);
const time = z.iso.datetime({ offset: true });
export const standaloneCollectorReceiptSchema = z
  .strictObject({
    version: z.literal('1.0.0'),
    collectorVersion: version,
    worker: z.strictObject({
      name: z.literal('LovelyWinInspect'),
      version,
      upstreamCommit: z.string().regex(/^[0-9a-f]{40}$/),
      subsystem: z.literal('console'),
      sha256: wiWorkerSha256Schema,
    }),
    runId: wiWorkerRunIdSchema,
    options: wiWorkerOptionsSchema,
    host: z.strictObject({ hostname: z.string().min(1).max(1024) }),
    startedAt: time,
    finishedAt: time,
    exitCode: z.number().int().min(0).max(0xffffffff).nullable(),
    outcome: z.enum(['succeeded', 'partial', 'failed', 'cancelled']),
    workerOutcome: z.enum(['complete', 'partial', 'failed', 'cancelled']).nullable(),
    issues: z.array(z.string().min(1).max(4096)).max(64),
    artifacts: z.array(wiWorkerFileRefSchema).min(3).max(4096),
  })
  .refine(({ outcome, exitCode, workerOutcome, issues }) =>
    outcome === 'succeeded'
      ? exitCode === 0 && workerOutcome === 'complete' && issues.length === 0
      : outcome !== 'partial' ||
        (exitCode !== null && (workerOutcome === 'complete' || workerOutcome === 'partial')),
  );
export type StandaloneCollectorReceipt = z.infer<typeof standaloneCollectorReceiptSchema>;
