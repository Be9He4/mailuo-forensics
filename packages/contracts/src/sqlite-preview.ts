import { z } from 'zod';
import type { NativeSource } from './index';
import { sourceRefSchema, sourceU64, type SourceRef } from './source-ref';
const integer = z
  .union([z.number().int().refine(Number.isSafeInteger), z.string().regex(/^-?\d+$/)])
  .transform(String)
  .refine((v) => BigInt(v) >= -9223372036854775808n && BigInt(v) <= 9223372036854775807n);
const count = z
  .union([z.number().int().nonnegative().refine(Number.isSafeInteger), z.string()])
  .transform(String)
  .pipe(sourceU64);
const column = z
  .object({
    name: z.string(),
    typeName: z.string(),
    notnull: z.boolean(),
    defaultValue: z.string().nullable(),
    pk: integer,
  })
  .passthrough();
const cell = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('null') }),
  z.object({ kind: z.literal('integer'), value: integer }),
  z.object({ kind: z.literal('real'), value: z.number().finite() }),
  z.object({ kind: z.literal('text'), value: z.string() }),
  z.object({ kind: z.literal('blob'), value: z.object({ size: count }) }),
]);
export const sqliteDigestSchema = z
  .object({
    header: z
      .object({
        pageSize: z.number().int().positive(),
        userVersion: integer,
        applicationId: integer,
        schemaVersion: integer,
        encoding: z.string(),
        journalMode: z.string().nullable(),
      })
      .passthrough(),
    tables: z.array(
      z
        .object({
          name: z.string(),
          kind: z.string(),
          columns: z.array(column),
          rowCount: count.nullable(),
          sampleRows: z.array(z.array(cell)),
          error: z.string().nullable(),
          createSql: z.string().nullable(),
        })
        .passthrough(),
    ),
    indexes: z.array(
      z.object({ name: z.string(), table: z.string(), unique: z.boolean() }).passthrough(),
    ),
    encrypted: z.boolean(),
    sidecars: z.array(z.string()),
    bytesCopied: count,
    truncated: z.boolean(),
  })
  .passthrough();
export const sqliteRowsSchema = z
  .object({
    columns: z.array(column),
    rows: z.array(z.array(cell)).max(1000),
    total: count,
    offset: count,
    returned: z.number().int().min(0).max(1000),
  })
  .passthrough();
export const sqliteRecoverySchema = z
  .object({
    pageSize: count,
    pageCount: count,
    freelistPages: count,
    cipher: z.string().nullable(),
    sidecars: z.array(z.string()),
    notes: z.array(z.string()),
    omitted: count,
    records: z
      .array(
        z
          .object({
            table: z.string().nullable(),
            sourceRef: sourceRefSchema.optional(),
            link: z.enum(['known', 'inferred', 'ambiguous', 'unattributed']),
            origin: z.enum([
              'freelist_page',
              'in_page',
              'freeblock',
              'prior_version',
              'dropped_table',
              'wal_frame',
              'wal_commit',
              'journal_deleted',
              'journal_prior',
            ]),
            page: count.nullable(),
            offset: count.nullable(),
            rowid: integer.nullable(),
            confidence: z.number().finite().min(0).max(1).nullable(),
            walFrame: count.nullable(),
            overflowPages: z.array(count),
            values: z.array(cell),
            currentValues: z.array(cell).nullable(),
          })
          .passthrough(),
      )
      .max(20000),
    schemas: z.array(
      z
        .object({
          objectType: z.string(),
          name: z.string(),
          tableName: z.string(),
          rootPage: integer.nullable(),
          sql: z.string(),
        })
        .passthrough(),
    ),
  })
  .passthrough();
export const sqliteKeySchema = z
  .object({
    passphrase: z.string().max(4096).optional(),
    rawHexKey: z
      .string()
      .transform((v) => v.trim().replace(/^0x/, '').replace(/\s/g, ''))
      .pipe(z.string().regex(/^(?:[a-fA-F0-9]{64}|[a-fA-F0-9]{96})$/))
      .optional(),
    compatibility: z.number().int().min(1).max(4).optional(),
    pageSize: z
      .number()
      .int()
      .min(256)
      .max(65536)
      .refine((v) => (v & (v - 1)) === 0)
      .optional(),
    kdfIter: z.number().int().min(1).max(4294967295).optional(),
  })
  .refine((v) => !(v.passphrase && v.rawHexKey), '口令与原始密钥只能选一种');
export const sqliteFailureSchema = z.enum(['key-required', 'format-unrecognized', 'read-failed']);
export type SqliteFailure = z.infer<typeof sqliteFailureSchema>;
export const sqliteFormatHintSchema = z.literal('sqlcipher');
export type SqliteReadOptions = {
  formatHint?: z.infer<typeof sqliteFormatHintSchema>;
  kind: 'schema' | 'rows' | 'recovery';
  table?: string;
  offset?: string;
  pageSize?: number;
  orderBy?: string;
  descending?: boolean;
  key?: z.infer<typeof sqliteKeySchema>;
};
export type SqliteReadResult = { source: NativeSource } & (
  | { kind: 'schema'; readBasis: 'native-cached-import'; data: z.infer<typeof sqliteDigestSchema> }
  | {
      kind: 'rows';
      readBasis: 'native-cached-import';
      data: z.infer<typeof sqliteRowsSchema>;
      rowSources?: SourceRef[];
    }
  | {
      kind: 'recovery';
      readBasis: 'native-recovery-read';
      data: z.infer<typeof sqliteRecoverySchema>;
    }
);
