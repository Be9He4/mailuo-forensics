import { z } from 'zod';
import { identification } from './browse-tools';
import { badRegionsSchema } from './native-exports';
import { nativeUnsigned } from './native-unsigned';

export const digestAlgorithms = ['md5', 'sha1', 'sha256', 'sm3'] as const;
export const derivedNodeLimit = 5_000;
const nodeId = z
  .string()
  .min(1)
  .max(4096)
  .refine((id) => !id.includes('\0'));
const nodeIds = z.array(nodeId).min(1).max(derivedNodeLimit);
const tag = z.string();
const hex = (digits: number) => z.string().regex(new RegExp(`^[0-9a-fA-F]{${digits}}$`));
const digestValues = { md5: hex(32), sha1: hex(40), sha256: hex(64), sm3: hex(64) };
export const storedDigest = z.object(digestValues).partial().passthrough();
export const fileMultiDigest = badRegionsSchema.extend({
  md5: digestValues.md5.nullable(),
  sha1: digestValues.sha1.nullable(),
  sha256: digestValues.sha256.nullable(),
  sm3: digestValues.sm3.nullable(),
  bytesHashed: nativeUnsigned,
  truncated: z.boolean(),
});
export const storedDigests = z.record(nodeId, storedDigest);
export const storedFileTypes = z.record(nodeId, identification);
export const nativeFileTags = z.record(nodeId, tag);
export const nativeOption = z
  .object({
    key: z
      .string()
      .min(1)
      .max(4096)
      .refine((key) => !key.includes('\0')),
    value: z.string(),
  })
  .passthrough();
export const nativeOptions = z.array(nativeOption);
export const caseFactsWriteAck = z.literal(true);
export const nativeOptionsWriteAck = z.null();

export const caseFactsWrites = [
  'evidence.digestsSave',
  'evidence.fileTypesSave',
  'evidence.tagsEdit',
  'evidence.tagsReplace',
  'cases.nativeOptionsSave',
] as const;

function request<T extends string, S extends z.ZodRawShape>(operation: T, shape: S) {
  return z
    .object({ ...shape, operation: z.literal(operation), evidenceId: z.string().uuid() })
    .strict();
}
function boundedMap<T extends Record<string, unknown>>(schema: z.ZodType<T>, min: number) {
  return schema.refine((map) => {
    const count = Object.keys(map).length;
    return count >= min && count <= derivedNodeLimit;
  }, `节点数须在 ${min}—${derivedNodeLimit} 之间`);
}
export const caseFactsRequests = [
  request('files.multiHash', {
    nodeId,
    algos: z
      .array(z.enum(digestAlgorithms))
      .min(1)
      .max(4)
      .refine((values) => values.length === new Set(values).size, '算法不能重复'),
  }),
  request('evidence.digestsList', {}),
  request('evidence.digestsGet', { nodeIds }),
  request('evidence.digestsSave', {
    entries: boundedMap(
      z.record(
        nodeId,
        storedDigest.refine(
          (row) => digestAlgorithms.some((algo) => row[algo] !== undefined),
          '至少提供一种哈希值',
        ),
      ),
      1,
    ),
  }),
  request('evidence.fileTypesList', {}),
  request('evidence.fileTypesGet', { nodeIds }),
  request('evidence.fileTypesSave', { entries: boundedMap(storedFileTypes, 1) }),
  request('evidence.tagsList', {}),
  request('evidence.tagsGet', { nodeIds }),
  request('evidence.tagsEdit', {
    upserts: boundedMap(nativeFileTags, 0),
    deleteNodeIds: z.array(nodeId).max(derivedNodeLimit),
  }).refine(({ upserts, deleteNodeIds }) => {
    const count = Object.keys(upserts).length + deleteNodeIds.length;
    return count > 0 && count <= derivedNodeLimit;
  }, `标签变更数须在 1—${derivedNodeLimit} 之间`),
  request('evidence.tagsReplace', {
    entries: boundedMap(nativeFileTags, 0),
    confirmed: z.literal(true),
  }),
  request('cases.nativeOptionsList', { prefix: z.string().max(4096).optional() }),
  request('cases.nativeOptionsSave', { entries: nativeOptions.min(1).max(derivedNodeLimit) }),
] as const;

export type CaseFactsRequest = z.infer<(typeof caseFactsRequests)[number]>;
export type FileMultiDigest = z.infer<typeof fileMultiDigest>;
export type StoredDigest = z.infer<typeof storedDigest>;
export type NativeOption = z.infer<typeof nativeOption>;
