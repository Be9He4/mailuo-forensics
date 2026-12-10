import { NativeNodeCache } from './native-node-cache';
import { type DerivedKind, type DerivedSession } from './native-raid-crypto';
import { type SourceView } from '@contracts';
import { isAbsolute, relative, sep, win32 } from 'node:path';
import { z } from 'zod';
import { AppError } from '@domain/errors';
import { LovelyCarveSession } from './lovelycarve';
import { type BcpCache } from './native-bcp';
import { NativeRecovery } from './native-recovery';
import { timestampDisplaySchema } from '@contracts';
import { modifiedTime, nativeNodeTimes } from './native-timezone';

export const u64 = z
  .union([z.string().regex(/^\d+$/), z.number().int().nonnegative().refine(Number.isSafeInteger)])
  .transform(String)
  .refine((value) => BigInt(value) <= 18446744073709551615n);
export const nodeSchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    kind: z.enum(['dir', 'file', 'symlink', 'unallocated']),
    size: u64,
    deleted: z.boolean(),
    parentId: z.string().nullable().optional(),
    ...nativeNodeTimes,
  })
  .passthrough();
export const nodeIdentity = (node: z.infer<typeof nodeSchema>) => {
  const { modifiedAt, modifiedAtSource } = modifiedTime(node);
  return JSON.stringify([
    node.kind,
    node.name,
    node.parentId ?? null,
    node.inode ?? null,
    node.size,
    node.deleted,
    modifiedAt,
    modifiedAtSource ?? null,
  ]);
};
export function matchesNodeReceipt(node: z.infer<typeof nodeSchema>, receipt: string) {
  if (receipt === 'dir') return node.kind === 'dir';
  const expected: unknown[] = JSON.parse(receipt);
  const actual: unknown[] = JSON.parse(nodeIdentity(node));
  // NTFS list/get can expose different time roles for the same file. Do not compare across roles.
  return (
    expected.slice(0, 6).every((value, i) => actual[i] === value) &&
    (expected[7] !== actual[7] || expected[6] === actual[6])
  );
}
export const pageSchema = z
  .object({
    items: z.array(nodeSchema).max(500),
    timestampDisplay: timestampDisplaySchema.optional(),
    nextCursor: z.string().nullable(),
    total: z.number().int().nonnegative().refine(Number.isSafeInteger).nullable().optional(),
    truncated: z.boolean(),
  })
  .passthrough();

export type SessionState = {
  bcp?: BcpCache;
  bcpEpoch?: number;
  selectedVolume?: string;
  viewEpoch?: number;
  bde?: Map<number, { locked: boolean; metadata: unknown }>;
  generation: number;
  session: LovelyCarveSession;
  imageId: string;
  rootImageId: string;
  rootOpened: unknown;
  unlocked?: { id: string; opened: unknown };
  recovery?: { imageId: string; operation: NativeRecovery };
  refreshDirectory: boolean;
  nodes: NativeNodeCache<z.infer<typeof nodeSchema>>;
  identity: string;
  descriptor: unknown;
  opened: unknown;
  caseReady: boolean;
  baseContext?: { session: LovelyCarveSession; caseReady: boolean; bde?: SessionState['bde'] };
  activeDerived?: DerivedKind;
  derivedView?: SourceView;
  derived?: Map<DerivedKind, DerivedSession>;
  refreshing: boolean;
};
export type OutputParent = { path: string; device: string; fileId: string };
export function sourcePathKey(path: string): string {
  if (process.platform !== 'win32') return path;
  if (path.startsWith('\\\\?\\UNC\\')) path = '\\\\' + path.slice(8);
  else if (path.startsWith('\\\\?\\')) path = path.slice(4);
  return win32.normalize(path).toLowerCase();
}
export const openedIdentitySchema = z
  .object({
    path: z.string().min(1),
    device: z.string().regex(/^\d+$/),
    fileId: z.string().regex(/^\d+$/),
  })
  .passthrough();

export function contains(root: string, target: string): boolean {
  const value = relative(root, target);
  return value === '' || (!isAbsolute(value) && value !== '..' && !value.startsWith(`..${sep}`));
}
export function checked<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    throw new AppError('ENGINE_SCHEMA', `原生返回不符合固定版本契约：${parsed.error.message}`);
  return parsed.data;
}
