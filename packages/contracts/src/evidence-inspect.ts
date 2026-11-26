import { z } from 'zod';
import { digestAlgorithms } from './case-facts';
import { flatNode } from './browse-tools';
import { badRegionsSchema } from './native-exports';
import { mediaExtension } from './native-media';
import { nativeUnsigned } from './native-unsigned';

const nodeId = z
  .string()
  .min(1)
  .max(4096)
  .refine((id) => !id.includes('\0'));
export const imageRelativePath = z
  .string()
  .max(4096)
  .refine(
    (path) =>
      !path.startsWith('/') &&
      !/^[a-z]:/i.test(path) &&
      !/[\\\0]/.test(path) &&
      path.split('/').length <= 128 &&
      !path.split('/').includes('..'),
    '请输入检材内部相对路径，不能使用 .. 或宿主绝对路径',
  );
export const nativeSignedAddress = z
  .union([
    z.number().int().refine(Number.isSafeInteger),
    z.string().regex(/^-?(?:0|[1-9]\d{0,18})$/),
  ])
  .transform(String)
  .refine((v) => {
    const n = BigInt(v);
    return n >= -(2n ** 63n) && n < 2n ** 63n;
  }, '超出原生 i64 范围');
const volId = nativeSignedAddress.refine((n) => BigInt(n) >= 0n);
const metaQuery = z
  .object({
    volId,
    metaAddr: nativeSignedAddress,
    metaAddrHigh: nativeSignedAddress,
    fullPath: z
      .string()
      .min(1)
      .max(4096)
      .refine((path) => !path.includes('\0'))
      .optional(),
  })
  .strict()
  .refine(
    ({ metaAddr, fullPath }) => BigInt(metaAddr) !== 0n || fullPath !== undefined,
    '路径寻址（MetaAddr 为 0）需要索引中的 full_path',
  );
export const imageHashPolicy = z.enum(['zeroFillAndReport', 'strict']);
function scope<T extends string, S extends z.ZodRawShape>(operation: T, shape: S) {
  return z
    .object({ ...shape, operation: z.literal(operation), evidenceId: z.string().uuid() })
    .strict();
}
export const evidenceInspectRequests = [
  scope('evidence.info', {}),
  scope('evidence.multiHash', {
    algorithms: z
      .array(z.enum(digestAlgorithms))
      .min(1)
      .max(4)
      .refine((a) => new Set(a).size === a.length),
    readFaultPolicy: imageHashPolicy.default('zeroFillAndReport'),
  }),
  scope('evidence.driveLetters', {}),
  z.object({ operation: z.literal('engines.modules') }).strict(),
  scope('files.textPreview', {
    nodeId,
    maxBytes: z.number().int().min(1).max(2097152).default(262144),
  }),
  scope('files.contentStat', { nodeId }),
  scope('files.nativeMediaCreate', { nodeId, ext: mediaExtension.optional() }),
  scope('files.nativeMediaRelease', { leaseId: z.uuid() }),
  scope('files.recognitionBuild', {}),
  scope('files.qrScan', { nodeId, expectedCount: z.number().int().min(1).max(0xffffffff) }),
  scope('files.ocrScan', { nodeId }),
  scope('files.tree', {
    parentId: nodeId.optional(),
    path: imageRelativePath.optional(),
    depth: z.number().int().min(1).max(16).default(2),
    name: z.string().max(1024).optional(),
    limit: z.number().int().min(1).max(5000).default(500),
  }),
  scope('indexes.lookupMeta', { query: metaQuery }),
  scope('indexes.delete', { volumeKey: nodeId, confirmed: z.literal(true) }),
  scope('ios.audit', {}),
  scope('evidence.dockerStatus', { rootId: nodeId }),
  scope('evidence.dockerBuild', { rootId: nodeId }),
] as const;
export type EvidenceInspectRequest = Exclude<
  z.output<(typeof evidenceInspectRequests)[number]>,
  { operation: 'engines.modules' }
>;

const partitionInfo = z
  .object({
    id: z.number().int().min(0).max(255),
    kind: z.string(),
    startLba: nativeUnsigned,
    lengthLba: nativeUnsigned,
    label: z.string().nullish(),
    uniqueGuid: z.array(z.number().int().min(0).max(255)).length(16).nullish(),
  })
  .passthrough();
const opticalIndex = z.object({ fileSector: nativeUnsigned }).passthrough();
export const evidenceInfo = z
  .object({
    id: z.string(),
    path: z.string(),
    sourceFormat: z.string(),
    sizeBytes: nativeUnsigned,
    sectorSize: nativeUnsigned,
    partitions: z.array(partitionInfo),
    tableScheme: z.string().nullish(),
    diskId: z.string().nullish(),
    onDiskBytes: nativeUnsigned.nullish(),
    modifiedUnixMs: nativeSignedAddress.nullish(),
    createdUnixMs: nativeSignedAddress.nullish(),
    opticalDisc: z
      .object({
        files: z.array(z.string()),
        tracks: z.array(
          z
            .object({
              fileIndex: nativeUnsigned,
              sectorBytes: nativeUnsigned,
              indexes: z.array(opticalIndex),
              pregapSectors: nativeUnsigned,
              postgapSectors: nativeUnsigned,
              runOutSector: nativeUnsigned.nullish(),
              sourceOffset: nativeUnsigned,
              sourceLength: nativeUnsigned,
            })
            .passthrough(),
        ),
        leadOuts: z.array(opticalIndex.extend({ fileIndex: nativeUnsigned })),
      })
      .passthrough()
      .nullish(),
    shadowCopy: z
      .object({ index: nativeUnsigned, createdUnixMs: nativeSignedAddress.nullish() })
      .passthrough()
      .nullish(),
    iosBackup: z
      .object({
        locked: z.boolean(),
        declaredEncrypted: z.boolean(),
        observedEncrypted: z.boolean().nullish(),
        fileCount: nativeUnsigned.nullish(),
        unreadableRows: nativeUnsigned.nullish(),
        unresolvedSizes: nativeUnsigned,
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();
const hex = (n: number) =>
  z
    .string()
    .regex(new RegExp(`^[a-f0-9]{${n}}$`, 'i'))
    .nullable();
export const imageMultiDigest = badRegionsSchema.extend({
  md5: hex(32),
  sha1: hex(40),
  sha256: hex(64),
  sm3: hex(64),
});
export const driveLetterReport = z
  .object({
    assignments: z.array(
      z
        .object({ partitionId: z.number().int().min(0).max(255), driveLetter: z.string() })
        .passthrough(),
    ),
    ambiguous: z.boolean(),
  })
  .passthrough();
export const engineModules = z.array(
  z
    .object({
      key: z.string(),
      label: z.string(),
      status: z.enum(['ready', 'planned']),
      frontend: z.boolean(),
      backend: z.boolean(),
      detail: z.string(),
    })
    .passthrough(),
);
export const decodedText = z
  .object({
    text: z.string(),
    encoding: z.string(),
    fromBom: z.boolean(),
    hadErrors: z.boolean(),
  })
  .passthrough();
export const smartText = decodedText.extend({
  truncated: z.boolean(),
});
export const contentStat = z
  .object({
    nodeId,
    size: nativeUnsigned,
    inode: nativeUnsigned.nullable(),
    mode: z.number().int().min(0).max(65535).nullable(),
    mime: z.string(),
    magicHex: z.string().nullable(),
    entropy: z.number().nullable(),
    dataRuns: z.array(
      z
        .object({
          logicalOffset: nativeUnsigned,
          physicalOffset: nativeUnsigned,
          length: nativeUnsigned,
        })
        .passthrough(),
    ),
  })
  .passthrough();
export const evidenceTree = z
  .object({
    items: z
      .array(
        z
          .object({
            node: flatNode.extend({ parentId: nodeId.nullish() }),
            path: z.string(),
          })
          .passthrough(),
      )
      .max(5000),
    truncated: z.boolean(),
  })
  .passthrough();
export const indexMetaMatch = nodeId.nullable();
export const indexDeleteAck = z.null();
export const nativeVolumeSnapshots = z.array(
  z
    .object({
      imageId: z.string(),
      volumeKey: nodeId,
      entryCount: nativeUnsigned,
      sourceVolumeSize: nativeUnsigned,
      builtAt: z.string(),
      indexed: z.boolean(),
      truncated: z.boolean(),
      stale: z.boolean().optional(),
    })
    .passthrough(),
);
export const iosAuditReport = z.array(
  z
    .object({
      code: z.string(),
      severity: z.string().nullable(),
      note: z.string(),
      source: z
        .object({ analyzer: z.string(), scope: z.string(), version: z.string().nullish() })
        .passthrough(),
      evidence: z.array(z.unknown()),
      context: z.object({ occurrences: nativeUnsigned.nullish() }).passthrough().optional(),
    })
    .passthrough(),
);
export const dockerIndexStatus = z
  .object({
    ready: z.boolean(),
    persisted: z.boolean(),
    entryCount: nativeUnsigned,
  })
  .passthrough();

export type EvidenceInfo = z.infer<typeof evidenceInfo>;
export type ImageMultiDigest = z.infer<typeof imageMultiDigest>;
export type DriveLetterReport = z.infer<typeof driveLetterReport>;
export type EngineModules = z.infer<typeof engineModules>;
export type SmartText = z.infer<typeof smartText>;
export type ContentStat = z.infer<typeof contentStat>;
export type EvidenceTree = z.infer<typeof evidenceTree>;
export type NativeVolumeSnapshots = z.infer<typeof nativeVolumeSnapshots>;
export type IosAuditReport = z.infer<typeof iosAuditReport>;
export type DockerIndexStatus = z.infer<typeof dockerIndexStatus>;
