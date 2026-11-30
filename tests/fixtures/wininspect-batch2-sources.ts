import type { WiWorkerDiagnostics } from '../../packages/contracts/src/wininspect-worker.ts';

type Source = WiWorkerDiagnostics['sources'][number];
export const batch2Stages = [
  'host',
  'process',
  'network',
  'persistence',
  'account',
  'file',
  'registry',
  'baseline',
] as const satisfies readonly Source['stage'][];
export const batch2RowsPerStage = 160;
export const batch2WideCount = '18446744073709551615';
export const batch2LongDetail = '读取受限。'.repeat(100) + '完整说明末尾';
const statuses = [
  'ok',
  'empty',
  'access-denied',
  'channel-missing',
  'truncated',
  'parse-failed',
  'unsupported',
  'error',
] as const;

export function batch2Sources(): Source[] {
  return batch2Stages.flatMap((stage) =>
    Array.from({ length: batch2RowsPerStage }, (_, index) => {
      const status = statuses[index % statuses.length];
      return {
        stage,
        sourceId: `synthetic/${stage}/${index}`,
        label: `合成源 ${index}`,
        status,
        ...(status === 'ok' ? { recordCount: batch2WideCount } : {}),
        ...(status === 'empty' ? { recordCount: '0' } : {}),
        ...(status === 'access-denied' ? { code: '5' } : {}),
        ...(status === 'truncated' ? { code: '234', truncated: true } : {}),
        ...(status === 'unsupported'
          ? { code: index % 16 === 6 ? 'CHECK_UNKNOWN' : 'NOT_APPLICABLE' }
          : {}),
        ...(status === 'ok' && index % 16 === 8 ? { truncated: true, code: '1460' } : {}),
        ...(index === batch2RowsPerStage - 1
          ? { code: '0x8004100E', detail: batch2LongDetail }
          : {}),
      };
    }),
  );
}
