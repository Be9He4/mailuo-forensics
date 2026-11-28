import { z } from 'zod';
import { nativeUnsigned } from './native-unsigned';

const text = z
  .string()
  .min(1)
  .max(32767)
  .refine((s) => !s.includes('\0'));
const evidence = { evidenceId: z.string().uuid() };
const mount = { ...evidence, mountId: text };
const confirmed = { confirmed: z.literal(true) };
export const nativeMountDiskRequests = [
  z.strictObject({ operation: z.literal('disks.list'), ...confirmed }),
  z.strictObject({
    operation: z.literal('mounts.create'),
    ...evidence,
    nodeId: text,
    mountPoint: text,
    ...confirmed,
  }),
  z.strictObject({ operation: z.literal('mounts.delete'), ...mount, ...confirmed }),
  z.strictObject({ operation: z.literal('mounts.list'), ...evidence }),
  z.strictObject({
    operation: z.literal('mounts.share'),
    ...mount,
    shareName: text.max(80).optional(),
    ...confirmed,
  }),
  z.strictObject({ operation: z.literal('mounts.unshare'), ...mount, ...confirmed }),
  z.strictObject({ operation: z.literal('mounts.pointsGet'), ...evidence }),
  z.strictObject({ operation: z.literal('mounts.pointsList'), ...evidence }),
  z.strictObject({
    operation: z.literal('mounts.pointsCreate'),
    ...evidence,
    root: text,
    name: text.max(100),
    ...confirmed,
  }),
] as const;

export type NativeMountDiskRequest = z.infer<(typeof nativeMountDiskRequests)[number]>;
export type NativeMountRequest = Exclude<NativeMountDiskRequest, { operation: 'disks.list' }>;

export const physicalDisk = z.object({
  path: text,
  display: text,
  size_bytes: nativeUnsigned,
  sector_size: nativeUnsigned.refine((value) => BigInt(value) <= 0xffffffffn),
  model: z.string().nullable(),
  is_removable: z.boolean(),
});
export const physicalDisks = z.array(physicalDisk);
export const nativeMountShare = z.object({
  mount_id: text,
  share_name: text,
  local_path: text,
  unc_path: text,
  running: z.boolean(),
});
export const nativeMount = z.object({
  id: text,
  image_id: text,
  root_node_id: text,
  mount_point: text,
  running: z.boolean(),
  share: nativeMountShare.nullable(),
});

// CLI v3 serializes struct fields in camelCase. Normalize at the transport
// boundary without changing the application port or coercing integers to Number.
const wireDisk = physicalDisk
  .pick({ path: true, display: true, model: true })
  .extend({
    sizeBytes: physicalDisk.shape.size_bytes,
    sectorSize: physicalDisk.shape.sector_size,
    isRemovable: physicalDisk.shape.is_removable,
  })
  .transform(({ sizeBytes, sectorSize, isRemovable, ...disk }) => ({
    ...disk,
    size_bytes: sizeBytes,
    sector_size: sectorSize,
    is_removable: isRemovable,
  }));
const wireShare = nativeMountShare
  .pick({ running: true })
  .extend({
    mountId: nativeMountShare.shape.mount_id,
    shareName: nativeMountShare.shape.share_name,
    localPath: nativeMountShare.shape.local_path,
    uncPath: nativeMountShare.shape.unc_path,
  })
  .transform(({ mountId, shareName, localPath, uncPath, running }) => ({
    mount_id: mountId,
    share_name: shareName,
    local_path: localPath,
    unc_path: uncPath,
    running,
  }));
const wireMount = nativeMount
  .pick({ id: true, running: true })
  .extend({
    imageId: nativeMount.shape.image_id,
    rootNodeId: nativeMount.shape.root_node_id,
    mountPoint: nativeMount.shape.mount_point,
    share: wireShare.nullable(),
  })
  .transform(({ imageId, rootNodeId, mountPoint, ...mount }) => ({
    ...mount,
    image_id: imageId,
    root_node_id: rootNodeId,
    mount_point: mountPoint,
  }));

export const nativeMountResponses = {
  'disks.list': z.array(wireDisk),
  'mounts.create': wireMount,
  'mounts.delete': z.null(),
  'mounts.list': z.array(wireMount),
  'mounts.share': wireShare,
  'mounts.unshare': z.null(),
  'mounts.pointsGet': text,
  'mounts.pointsList': z.array(text),
  'mounts.pointsCreate': text,
} as const satisfies Record<NativeMountDiskRequest['operation'], z.ZodType>;
export type NativeMountDiskResult<K extends NativeMountDiskRequest['operation']> = z.output<
  (typeof nativeMountResponses)[K]
>;
