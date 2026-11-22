import { z } from 'zod';
import type { NativeSource } from './index';
import { sourceRefSchema } from './source-ref';
export const realmCount = z
  .union([z.number().int().nonnegative().refine(Number.isSafeInteger), z.string().regex(/^\d+$/)])
  .transform(String)
  .refine((v) => BigInt(v) <= 18446744073709551615n);
const signed = z
  .union([z.number().int().refine(Number.isSafeInteger), z.string().regex(/^-?\d+$/)])
  .transform(String)
  .refine((v) => BigInt(v) >= -9223372036854775808n && BigInt(v) <= 9223372036854775807n);
const column = z
  .object({
    index: realmCount,
    name: z.string().nullable(),
    nullable: z.boolean(),
    indexed: z.boolean(),
  })
  .passthrough();
const link = z.object({ targetTableNumber: realmCount, rowNumber: realmCount }).passthrough();
export const realmCell = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('null') }),
  z.object({ kind: z.literal('int'), value: signed }),
  z.object({ kind: z.literal('bool'), value: z.boolean() }),
  z.object({
    kind: z.literal('string'),
    value: z.object({ text: z.string(), truncated: z.boolean() }).passthrough(),
  }),
  z.object({
    kind: z.literal('binary'),
    value: z
      .object({
        size: realmCount,
        hex: z
          .string()
          .regex(/^(?:[a-fA-F0-9]{2})*$/)
          .max(128),
        truncated: z.boolean(),
      })
      .passthrough(),
  }),
  z.object({ kind: z.literal('table'), value: z.object({ rows: realmCount }).passthrough() }),
  z.object({ kind: z.literal('timestamp'), value: z.string() }),
  z.object({ kind: z.literal('float'), value: z.number().finite().nullable() }),
  z.object({ kind: z.literal('double'), value: z.number().finite().nullable() }),
  z.object({ kind: z.literal('link'), value: link }),
  z.object({
    kind: z.literal('linkList'),
    value: z.object({ links: z.array(link).max(24), truncated: z.boolean() }).passthrough(),
  }),
  z.object({
    kind: z.literal('backlink'),
    value: z
      .object({
        originTableNumber: realmCount,
        originColumnNumber: realmCount,
        rowNumbers: z.array(realmCount).max(24),
        truncated: z.boolean(),
      })
      .passthrough(),
  }),
  z.object({ kind: z.literal('unsupported'), value: z.string() }),
  z.object({ kind: z.literal('error'), value: z.string() }),
]);
export const realmDigestSchema = z
  .object({
    tables: z.array(
      z
        .object({
          name: z.string(),
          tableNumber: realmCount,
          columns: z.array(column),
          rowCount: realmCount.nullable(),
          error: z.string().nullable(),
        })
        .passthrough(),
    ),
    bytesRead: realmCount,
    truncatedBytes: z.boolean(),
    notes: z.array(z.string()),
  })
  .passthrough();
export const realmRowsSchema = z
  .object({
    columns: z.array(column),
    rows: z
      .array(
        z
          .object({
            index: realmCount,
            cells: z.array(realmCell),
            sourceRef: sourceRefSchema.optional(),
          })
          .passthrough(),
      )
      .max(500),
    total: realmCount,
    offset: realmCount,
    returned: z.number().int().min(0).max(500),
  })
  .passthrough();
export type RealmCell = z.infer<typeof realmCell>;
export type RealmReadOptions = {
  kind: 'schema' | 'rows';
  tableNumber?: string;
  offset?: string;
  pageSize?: number;
};
export type RealmReadResult = { source: NativeSource; readBasis: 'native-cached-bytes' } & (
  | { kind: 'schema'; data: z.infer<typeof realmDigestSchema> }
  | { kind: 'rows'; requestedOffset: string; data: z.infer<typeof realmRowsSchema> }
);
