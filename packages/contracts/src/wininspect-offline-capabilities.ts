import { z } from 'zod';

export const wiOfflineVersion = '1.0.0';
export const wiOfflineCapabilities = z
  .object({
    version: z.literal(wiOfflineVersion),
    analyze: z.literal(true),
    export: z.literal(true),
    caseMarks: z.literal(true).optional(),
  })
  .strict();
