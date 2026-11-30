import { z } from 'zod';

const U64_MAX = 18446744073709551615n;
export const sourceU64 = z
  .string()
  .refine(
    (value) => /^[0-9]{1,20}(?![\s\S])/.test(value) && BigInt(value) <= U64_MAX,
    '定位值必须是 u64 十进制字符串',
  );
export const sourceI64 = z.string().refine((value) => {
  if (!/^-?[0-9]{1,19}(?![\s\S])/.test(value)) return false;
  const n = BigInt(value);
  return n >= -9223372036854775808n && n <= 9223372036854775807n;
}, 'rowid 必须是 i64 十进制字符串');

const recordBasis = z.enum(['sqlite-record', 'sqlite-recovery', 'realm-record']);
const range = z.object({
  offset: sourceU64,
  length: sourceU64,
  unit: z.enum(['bytes', 'clusters']),
  allocated: z.boolean().optional(),
});

export const sourceRefSchema = z
  .object({
    basis: z.enum([
      'logical-only',
      'physical-ranges',
      'carved-offset',
      'sqlite-record',
      'sqlite-recovery',
      'realm-record',
    ]),
    // Record method is independent of whether a byte/cluster mapping exists.
    recordBasis: recordBasis.optional(),
    evidenceId: z.string().optional(),
    volumeIndex: sourceU64.optional(),
    partitionId: sourceU64.optional(),
    nodeId: z.string().optional(),
    displayPath: z.string().optional(),
    // Relative to the archive identified by nodeId, not a filesystem path.
    memberPath: z.string().min(1).optional(),
    streamName: z.string().min(1).optional(),
    database: z.string().optional(),
    table: z.string().optional(),
    recordKeys: z.record(z.string().min(1).max(128), z.string()).optional(),
    volumeKey: z.string().optional(),
    viewId: z.string().optional(),
    tableNumber: sourceU64.optional(),
    rowId: sourceI64.optional(),
    rowIndex: sourceU64.optional(),
    column: z.string().optional(),
    columnIndex: sourceU64.optional(),
    page: sourceU64.optional(),
    pageOffset: sourceU64.optional(),
    walFrame: sourceU64.optional(),
    overflowPages: z.array(sourceU64).optional(),
    origin: z.string().optional(),
    link: z.string().optional(),
    ranges: z.array(range).optional(),
    rangesTruncated: z.boolean().optional(),
    limitation: z.string().trim().min(1).optional(),
  })
  .superRefine((ref, ctx) => {
    const issue = (field: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [field], message });
    if (ref.basis === 'logical-only' && (!ref.limitation || ref.ranges !== undefined))
      issue('basis', '逻辑定位必须说明限制，不能包含物理区间');
    if (
      ref.memberPath !== undefined &&
      (ref.basis !== 'logical-only' || !ref.evidenceId || !ref.nodeId)
    )
      issue('memberPath', '归档成员必须以检材及归档节点作为逻辑定位');
    if (
      ref.streamName !== undefined &&
      (ref.basis !== 'logical-only' ||
        !ref.evidenceId ||
        !ref.nodeId ||
        ref.memberPath !== undefined)
    )
      issue('streamName', '命名数据流必须以检材及宿主文件节点作为逻辑定位');
    if ((ref.basis === 'physical-ranges' || ref.basis === 'carved-offset') && !ref.ranges?.length)
      issue('ranges', '物理或雕刻定位必须包含已知区间');
    if (ref.basis === 'carved-offset' && ref.ranges?.some((item) => item.unit !== 'bytes'))
      issue('ranges', '雕刻偏移使用字节单位');
    if (
      ref.ranges?.some(({ offset, length }) => {
        const start = sourceU64.safeParse(offset);
        const size = sourceU64.safeParse(length);
        return (
          start.success &&
          size.success &&
          (BigInt(size.data) === 0n || BigInt(start.data) + BigInt(size.data) - 1n > U64_MAX)
        );
      })
    )
      issue('ranges', '区间不能为空或超出 u64 地址范围');
  });

// Independent EX03 storage rejects extra keys without changing existing projections.
export const strictSourceRefSchema = sourceRefSchema.strict().safeExtend({
  ranges: z.array(range.strict()).optional(),
});

export type SourceRef = z.infer<typeof sourceRefSchema>;
