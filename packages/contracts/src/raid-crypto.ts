import { z } from 'zod';
import { nativeUnsigned } from './native-unsigned';
import { sourceU64 } from './source-ref';

const id = z.string().min(1).max(1024);
const evidence = { evidenceId: id };
const part = z.number().int().min(0).max(255);
const index = z.number().int().nonnegative();
const uint32 = index.max(0xffff_ffff);
const signedTime = z
  .union([z.number().int().refine(Number.isSafeInteger), z.string().regex(/^-?\d+$/)])
  .transform(String)
  .refine((value) => BigInt(value) >= -(1n << 63n) && BigInt(value) < 1n << 63n);
const scheme = z.enum(['luks', 'veracrypt', 'filevault']);
const vmk = z
  .string()
  .max(256)
  .transform((value) => value.replace(/\s/g, ''))
  .pipe(z.string().regex(/^(?:[a-f\d]{32}|[a-f\d]{64})$/i, 'VMK 必须为 16 或 32 字节的十六进制'));
const range = {
  partitionId: part.optional(),
  offset: sourceU64.optional(),
  length: sourceU64.refine((n) => BigInt(n) > 0n).optional(),
  plistEvidenceId: id.optional(),
};
const validateRange = (value: { partitionId?: number; offset?: string; length?: string }) =>
  value.partitionId === undefined || (value.offset === undefined && value.length === undefined);
const unlock = z
  .strictObject({
    ...range,
    scheme,
    target: z.enum(['newImage', 'sourcePartition']).default('newImage'),
    password: z.string().max(4096).optional(),
    masterKeyHex: z
      .string()
      .max(512)
      .regex(/^(?:[a-f\d]{2})+$/i)
      .optional(),
    hidden: z.boolean().optional(),
    pim: uint32.max(1000).optional(),
    logicalVolumeIndex: index.optional(),
  })
  .refine(validateRange, '分区号与字节范围不能同时指定')
  .refine((o) => Boolean(o.password) !== Boolean(o.masterKeyHex), '请提供口令或主密钥，二选一')
  .refine((o) => !o.masterKeyHex || o.scheme !== 'veracrypt', '固定引擎的 VeraCrypt 解锁使用口令')
  .refine(
    (o) => !o.masterKeyHex || o.scheme !== 'filevault' || [32, 64].includes(o.masterKeyHex.length),
    'FileVault 主密钥必须为 16 或 32 字节',
  )
  .refine(
    (o) => o.scheme === 'veracrypt' || (!o.hidden && o.pim === undefined),
    '隐藏卷与 PIM 只适用于 VeraCrypt',
  )
  .refine(
    (o) => o.scheme === 'filevault' || (o.logicalVolumeIndex === undefined && !o.plistEvidenceId),
    '逻辑卷序号和外部上下文只适用于 FileVault',
  );

const unique = (ids: string[]) => new Set(ids).size === ids.length;
export const raidGeometry = z
  .strictObject({
    memberEvidenceIds: z.array(id.nullable()).min(1).max(64),
    level: z.literal([-1, 0, 1, 4, 5, 6, 10]),
    layout: uint32,
    chunkSectors: uint32,
    dataOffsetSectors: sourceU64,
    missingSlots: z.array(index.max(63)).max(64).default([]),
  })
  .superRefine((o, ctx) => {
    const ids = o.memberEvidenceIds.filter((entry) => entry !== null);
    const slots = o.memberEvidenceIds.length;
    const missing = new Set([
      ...o.missingSlots,
      ...o.memberEvidenceIds.flatMap((entry, i) => (entry === null ? [i] : [])),
    ]);
    const copies = (o.layout & 255) * ((o.layout >>> 8) & 255);
    const minimum =
      o.level === 6 ? 4 : o.level === 10 ? Math.max(2, copies) : [4, 5].includes(o.level) ? 2 : 1;
    const maxMissing =
      o.level === 1 || o.level === 10
        ? slots - 1
        : o.level === 6
          ? 2
          : o.level === 4 || o.level === 5
            ? 1
            : 0;
    const layoutOK =
      o.level === 5
        ? o.layout <= 5
        : o.level === 6
          ? [0, 1, 2, 3, 4, 5, 8, 9, 10, 16, 17, 18, 19, 20].includes(o.layout)
          : o.level === 10
            ? o.layout >>> 17 <= 2 && (o.layout & 255) > 0 && ((o.layout >> 8) & 255) > 0
            : true;
    if (
      !layoutOK ||
      !unique(ids) ||
      !ids.length ||
      slots < minimum ||
      missing.size > maxMissing ||
      new Set(o.missingSlots).size !== o.missingSlots.length ||
      o.missingSlots.some((i) => i >= slots) ||
      (o.level !== -1 && o.level !== 1 && o.chunkSectors === 0)
    )
      ctx.addIssue({ code: 'custom', message: '成员顺序、条带或缺盘参数不符合所选 RAID 级别' });
  });
export const raidCryptoRequests = [
  z.strictObject({
    operation: z.literal('filevault.inspect'),
    ...evidence,
    options: z
      .strictObject(range)
      .refine(validateRange, '分区号与字节范围不能同时指定')
      .default({}),
  }),
  z.strictObject({ operation: z.literal('encryptedVolumes.unlock'), ...evidence, options: unlock }),
  z.strictObject({ operation: z.literal('shadowCopies.list'), ...evidence }),
  z.strictObject({
    operation: z.literal('shadowCopies.open'),
    ...evidence,
    partitionId: part,
    index,
  }),
  z.strictObject({
    operation: z.literal('bitlocker.scanVmks'),
    ...evidence,
    partitionId: part,
    memoryEvidenceId: id,
  }),
  z.strictObject({
    operation: z.literal('bitlocker.unlockVmk'),
    ...evidence,
    partitionId: part,
    vmkHex: vmk,
  }),
  z.strictObject({
    operation: z.literal('bitlocker.exportDecrypted'),
    ...evidence,
    partitionId: part,
    destination: id,
  }),
  z.strictObject({
    operation: z.literal('raid.detect'),
    ...evidence,
    memberEvidenceIds: z.array(id).min(1).max(64).refine(unique),
    degradedSets: z.array(id).max(64).refine(unique).optional(),
  }),
  z.strictObject({ operation: z.literal('raid.assemble'), ...evidence, geometry: raidGeometry }),
  z.strictObject({ operation: z.literal('evidence.derivedViews'), ...evidence }),
  z.strictObject({ operation: z.literal('evidence.selectDerivedView'), ...evidence, viewId: id }),
] as const;
const request = z.discriminatedUnion('operation', raidCryptoRequests);
export type RaidCryptoRequest = z.output<typeof request>;
export type RaidGeometry = z.output<typeof raidGeometry>;

const time = signedTime.nullable();
const finding = z
  .object({ code: z.string(), severity: z.string(), note: z.string() })
  .passthrough();
export const filevaultInventory = z
  .object({
    volumes: z.array(
      z.object({ index, size: nativeUnsigned, findings: z.array(finding) }).passthrough(),
    ),
    headerOffset: nativeUnsigned,
    sourceOffset: nativeUnsigned,
    sourceLength: nativeUnsigned,
    metadataPointerOffset: nativeUnsigned,
    encryptedMetadataOffset: nativeUnsigned,
  })
  .passthrough();
export const shadowOrigin = z.object({
  parentImageId: id,
  partitionId: part,
  index,
  storeId: id,
  shadowCopyId: id.nullable(),
  createdUnixMs: time,
});
export const shadowCopies = z.array(
  z
    .object({
      partitionId: part,
      volumeSize: nativeUnsigned,
      error: z.string().nullable(),
      shadowCopies: z.array(
        z
          .object({
            index,
            storeId: id,
            creationFiletime: nativeUnsigned,
            createdUnixMs: time,
            volumeSize: nativeUnsigned,
            openImageId: id.nullable(),
            unavailableReason: z.string().nullable(),
          })
          .passthrough(),
      ),
    })
    .passthrough(),
);
export const derivedImage = z
  .object({
    id,
    sizeBytes: nativeUnsigned,
    sourceFormat: z.string(),
    sectorSize: nativeUnsigned,
    onDiskBytes: nativeUnsigned.nullish(),
    partitions: z.array(
      z
        .object({ id: part, kind: z.string(), startLba: nativeUnsigned, lengthLba: nativeUnsigned })
        .passthrough(),
    ),
    modifiedUnixMs: time.optional(),
    createdUnixMs: time.optional(),
    shadowCopy: shadowOrigin.nullable().optional(),
  })
  .passthrough();
export const encryptedVolume = z
  .object({
    image: derivedImage,
    scheme,
    cipher: z.string(),
    encryptionSectorSize: index,
    sourceOffset: nativeUnsigned,
    sourceLength: nativeUnsigned,
    hidden: z.boolean(),
    volumeKey: z
      .string()
      .regex(/^part:\d+$/)
      .optional(),
  })
  .passthrough();

export const vmkScan = z.object({
  partitionId: part,
  candidates: z.array(
    z.object({
      offset: nativeUnsigned,
      typeFlag: part,
      keyType: part,
      vmkHex: vmk,
      recoveryKey: z.string().nullable(),
      alreadyTried: z.boolean(),
    }),
  ),
});
export const vmkUnlock = z.object({
  status: z.object({
    locked: z.literal(false),
    sizeBytes: nativeUnsigned.nullable(),
    encryptionMethod: z.string().nullable(),
  }),
  recoveryKey: z.string(),
});

const logicalVolume = z
  .object({
    sizeBytes: nativeUnsigned,
    assembledImageId: id.nullable(),
    name: z.string(),
    segments: z.array(
      z.object({ byteOffset: nativeUnsigned, byteLength: nativeUnsigned }).passthrough(),
    ),
  })
  .passthrough();
export const raidStack = z.object({
  images: z.array(
    z
      .object({ imageId: id, sizeBytes: nativeUnsigned, partitionCount: index, lvmPvCount: index })
      .strip(),
  ),
  volumeGroups: z.array(
    z
      .object({
        vgUuid: id,
        extentSizeSectors: nativeUnsigned,
        logicalVolumes: z.array(logicalVolume),
        members: z.array(
          z
            .object({
              peStartSectors: nativeUnsigned,
              partitionByteOffset: nativeUnsigned,
              partitionByteLength: nativeUnsigned,
            })
            .passthrough(),
        ),
      })
      .passthrough(),
  ),
  arrays: z.array(
    z
      .object({
        setUuid: id,
        setName: z.string(),
        level: z.number().int(),
        layout: uint32,
        chunksizeSectors: uint32,
        dataOffsetSectors: nativeUnsigned,
        assembledBytes: nativeUnsigned,
        assembledImageId: id.nullable(),
        metadataVersion: z.string(),
        heuristic: z.boolean(),
        degraded: z.boolean(),
        degradable: z.boolean(),
        members: z.array(
          z
            .object({
              dataSizeSectors: nativeUnsigned,
              events: nativeUnsigned.nullable(),
              origin: z.discriminatedUnion('kind', [
                z.object({ kind: z.literal('lv'), sizeBytes: nativeUnsigned }).passthrough(),
                z
                  .object({
                    kind: z.literal('whole'),
                    byteOffset: nativeUnsigned,
                    byteLength: nativeUnsigned,
                  })
                  .passthrough(),
              ]),
            })
            .passthrough(),
        ),
      })
      .passthrough(),
  ),
  filesystems: z.array(
    z
      .object({
        totalBytes: nativeUnsigned.nullable(),
        bytesUsed: nativeUnsigned.nullable(),
        numDevices: nativeUnsigned.nullable(),
      })
      .passthrough(),
  ),
  diagnostics: z.array(z.string()),
});
export const manualRaid = z
  .object({
    imageId: id,
    sizeBytes: nativeUnsigned,
    partitions: z.array(
      z.object({ startLba: nativeUnsigned, lengthLba: nativeUnsigned }).passthrough(),
    ),
  })
  .passthrough();

export type FilevaultInventory = z.output<typeof filevaultInventory>;
export type ShadowCopies = z.output<typeof shadowCopies>;
export type VmkScan = z.output<typeof vmkScan>;
export type VmkUnlock = z.output<typeof vmkUnlock>;
export type RaidStack = z.output<typeof raidStack>;
export type RaidArray = RaidStack['arrays'][number];
export type RaidLogicalVolume = z.output<typeof logicalVolume> & { vgUuid: string };
export type DerivedViewState = {
  current: import('./index').SourceView;
  views: import('./index').SourceView[];
  selectedVolume?: string;
};
