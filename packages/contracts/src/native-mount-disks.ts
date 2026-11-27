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
export const nativeMountResponses = {
  'disks.list': physicalDisks,
  'mounts.create': nativeMount,
  'mounts.delete': z.null(),
  'mounts.list': z.array(nativeMount),
  'mounts.share': nativeMountShare,
  'mounts.unshare': z.null(),
  'mounts.pointsGet': text,
  'mounts.pointsList': z.array(text),
  'mounts.pointsCreate': text,
} as const satisfies Record<NativeMountDiskRequest['operation'], z.ZodType>;
export type NativeMountDiskResult<K extends NativeMountDiskRequest['operation']> = z.output<
  (typeof nativeMountResponses)[K]
>;
