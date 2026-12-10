import { z } from 'zod';
export const bcpInteger = z
  .union([z.string().regex(/^\d+$/), z.number().int().nonnegative().refine(Number.isSafeInteger)])
  .transform(String)
  .refine((s) => BigInt(s) <= 18446744073709551615n);
export const bcpCursor = z
  .object({ fileIndex: bcpInteger, byteOffset: bcpInteger, rowIndex: bcpInteger })
  .passthrough();
const field = z.object({ key: z.string(), name: z.string(), label: z.string() }).passthrough();
const file = z.object({ name: z.string(), rows: bcpInteger }).passthrough();
export const bcpDataset = z
  .object({
    code: z.string().min(1).max(256),
    encoding: z.string(),
    fields: z.array(field).max(4096),
    files: z.array(file).max(10000),
    rows: bcpInteger,
  })
  .passthrough();
export const bcpCatalogSchema = z
  .object({
    path: z.string(),
    datasets: z.array(bcpDataset).min(1).max(1000),
    totalRows: bcpInteger,
    totalFiles: bcpInteger,
  })
  .passthrough();
export const bcpPageSchema = z
  .object({
    rows: z
      .array(
        z
          .object({
            number: bcpInteger,
            fileName: z.string(),
            values: z.array(z.string()).max(4096),
          })
          .passthrough(),
      )
      .max(100),
    nextCursor: bcpCursor.nullable(),
  })
  .passthrough();
export type BcpCatalogData = z.infer<typeof bcpCatalogSchema>;
export type BcpPageData = z.infer<typeof bcpPageSchema>;
export type BcpSource = {
  caseId: string;
  evidenceId: string;
  path: string;
  view: 'original-directory';
  generation: number;
  readBasis: 'native-live-folder';
  observedAt: string;
  indexPresent: boolean;
  metadataSha256: string;
  files: { name: string; device: string; fileId: string; size: string; mtimeNs: string }[];
};
export type BcpCatalogResult = {
  snapshotId: string;
  source: BcpSource;
  data: BcpCatalogData;
  notes: string[];
};
export type BcpPageResult = {
  snapshotId: string;
  code: string;
  source: BcpSource;
  data: BcpPageData;
  nextCursor: string | null;
  notes: string[];
};

export type BcpReadRequest =
  | { kind: 'catalog' }
  | { kind: 'rows'; snapshotId: string; code: string; cursor?: string | null };
export type BcpReadResult<R extends BcpReadRequest> = R extends { kind: 'catalog' }
  ? BcpCatalogResult
  : BcpPageResult;
