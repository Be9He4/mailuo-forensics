import type { SearchRun } from '@contracts';

const labels = {
  running: '运行中',
  succeeded: '已完成',
  failed: '已失败',
  cancelled: '已取消',
} satisfies Record<SearchRun['state'], string>;

export function searchStateLabel({ state, summary }: Pick<SearchRun, 'state' | 'summary'>) {
  if (
    state === 'succeeded' &&
    (summary?.truncated === true || /^\d*[1-9]\d*$/.test(String(summary?.readErrors)))
  ) {
    return '部分完成';
  }
  return labels[state];
}
