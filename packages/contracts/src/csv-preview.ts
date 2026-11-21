import { z } from 'zod';
import type { NativeSource } from './index';
export const csvDelimiterSchema = z
  .string()
  .refine(
    (v) => v === 'auto' || (Array.from(v).length === 1 && !/[\uD800-\uDFFF]/u.test(v)),
    '分隔符必须为auto或单个Unicode字符',
  );
const count = z
  .union([z.number().int().nonnegative().refine(Number.isSafeInteger), z.string().regex(/^\d+$/)])
  .transform(String)
  .refine((v) => BigInt(v) <= 18446744073709551615n);
export const csvTableSchema = z
  .object({
    delimiter: z.string().refine((v) => Array.from(v).length === 1),
    sniffed: z.boolean(),
    rows: z.array(z.array(z.string()).max(65536)).max(50000),
    colCount: count,
    totalRows: count,
    truncatedRows: z.boolean(),
    truncatedBytes: z.boolean(),
  })
  .passthrough()
  .superRefine((v, ctx) => {
    const width = v.rows.reduce((n, r) => Math.max(n, r.length), 0);
    if (
      BigInt(v.colCount) !== BigInt(width) ||
      BigInt(v.totalRows) < BigInt(v.rows.length) ||
      v.truncatedRows !== BigInt(v.totalRows) > 50000n ||
      v.rows.length !== Number(BigInt(v.totalRows) > 50000n ? 50000n : BigInt(v.totalRows))
    )
      ctx.addIssue({ code: 'custom', message: 'CSV计数、截断状态与返回行列不一致' });
  });
export type CsvReadResult = {
  source: NativeSource;
  node: {
    id: string;
    name: string;
    size: string;
    timestamps: Record<string, unknown>;
    [key: string]: unknown;
  };
  readBasis: 'native-file-prefix';
  observedAt: string;
  requestedDelimiter: string;
  data: z.infer<typeof csvTableSchema>;
  notes: string[];
};
