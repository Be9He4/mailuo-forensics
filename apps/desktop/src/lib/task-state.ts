import type { TaskRecord } from '../../../../packages/contracts/src/index';
export function taskStateText(task: TaskRecord) {
  if (task.batch && task.state === 'failed' && task.batch.succeeded) return '部分失败';
  const labels: Record<TaskRecord['state'], string> = {
    running: '运行中',
    cancelling: '正在取消',
    succeeded: '成功',
    partial: '部分成功',
    interrupted: '中断',
    unknown: '未知',
    failed: '失败',
    cancelled: '已取消',
  };
  return labels[task.state] ?? '未知';
}
