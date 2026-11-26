import { z } from 'zod';
import { evidenceInfo } from './evidence-inspect';
import { nativeUnsigned } from './native-unsigned';

const imageId = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[a-zA-Z0-9_.:-]+$/);
function scoped<T extends string, S extends z.ZodRawShape>(operation: T, fields: S) {
  return z
    .object({ operation: z.literal(operation), evidenceId: z.string().uuid(), ...fields })
    .strict();
}

export const caseSystemRequests = [
  scoped('evidence.nativeImages', {}),
  z.object({ operation: z.literal('cases.nativeList') }).strict(),
  scoped('cases.nativeRemove', { confirmed: z.literal(true) }),
  scoped('cases.nativeRename', {
    name: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .refine((value) => !value.includes('\0')),
  }),
  scoped('cases.nativeEvidenceList', {}),
  scoped('cases.nativeEvidenceRemove', { imageId, confirmed: z.literal(true) }),
  z.object({ operation: z.literal('system.pathsGet'), path: z.string().max(4096) }).strict(),
  z.object({ operation: z.literal('system.pathsReveal'), target: z.literal('workspace') }).strict(),
] as const;

export const nativeCaseSystemWrites = [
  'cases.nativeRemove',
  'cases.nativeRename',
  'cases.nativeEvidenceRemove',
] as const;

export type NativeCaseSystemRequest = z.output<(typeof caseSystemRequests)[number]>;
export type NativeScopedCaseRequest = Extract<NativeCaseSystemRequest, { evidenceId: string }>;
export type NativeSystemRequest = Exclude<NativeCaseSystemRequest, NativeScopedCaseRequest>;

export const sessionImages = z.array(evidenceInfo);
export const nativeCaseRegistryItem = z
  .object({
    dir: z.string(),
    id: z.string(),
    caseNumber: z.string(),
    name: z.string(),
    examiner: z.string(),
    locked: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
    openedAt: z.string(),
    missing: z.boolean(),
  })
  .passthrough();
export const nativeCaseRegistry = z.array(nativeCaseRegistryItem);

export const nativeLedgerEntry = z
  .object({
    imageId,
    path: z.string(),
    sourceFormat: z.string(),
    sizeBytes: nativeUnsigned,
    addedAt: z.string(),
    platform: z.string().nullish(),
    evidenceType: z.string().nullish(),
  })
  .passthrough();
export const nativeLedger = z.array(nativeLedgerEntry);
export const nativeLedgerSource = nativeLedgerEntry.extend({
  sourceState: z.enum(['present', 'missing', 'unverified']),
});
export const nativeCaseProfile = z
  .object({
    id: z.string().min(1),
    dir: z.string().min(1),
    caseNumber: z.string(),
    name: z.string(),
    examiner: z.string(),
    description: z.string(),
    locked: z.boolean(),
    schemaVersion: z.number().int(),
    createdAt: z.string(),
    updatedAt: z.string(),
    evidence: nativeLedger,
    snapshots: z.array(
      z
        .object({
          imageId,
          volumeKey: z.string(),
          entryCount: nativeUnsigned,
          truncated: z.boolean(),
          builtAt: z.string(),
          sourceVolumeSize: nativeUnsigned,
          indexed: z.boolean(),
        })
        .passthrough(),
    ),
  })
  .passthrough();
export const nativeCaseRemoval = z.object({ dir: z.string(), removed: z.literal(true) });
export const controlledPathInfo = z.object({
  exists: z.boolean(),
  isFile: z.boolean(),
  isDirectory: z.boolean(),
  isSymlink: z.boolean(),
});
export const controlledPathResult = controlledPathInfo.extend({ path: z.string() });
export const controlledRevealResult = z.object({
  target: z.literal('workspace'),
  submitted: z.literal(true),
});

export type SessionImage = z.output<typeof evidenceInfo>;
export type NativeCaseRegistryItem = z.output<typeof nativeCaseRegistryItem>;
export type NativeLedgerSource = z.output<typeof nativeLedgerSource>;
export type NativeCaseProfile = z.output<typeof nativeCaseProfile>;
export type ControlledPathResult = z.output<typeof controlledPathResult>;
