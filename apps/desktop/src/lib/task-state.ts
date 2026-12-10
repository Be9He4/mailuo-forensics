import type { TaskRecord } from '@contracts';
import { formatBytesDisplay } from './format';

export type TaskOutcomeDisplay = {
  summary: string;
  rawDetail?: string;
};

export function isTerminalTask(task: TaskRecord): boolean {
  return task.state !== 'queued' && task.state !== 'running' && task.state !== 'cancelling';
}

export function taskStateText(task: TaskRecord) {
  if (task.batch && task.state === 'failed' && task.batch.succeeded) return '部分失败';
  const labels: Record<TaskRecord['state'], string> = {
    queued: '排队中',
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

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function asCountText(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && /^\d+$/.test(value)) return value;
  return undefined;
}

function formatJsonResult(
  task: TaskRecord,
  data: Record<string, unknown>,
  raw: string,
): TaskOutcomeDisplay {
  const rawDetail = JSON.stringify(data, null, 2);
  const filesTotal = asCountText(data.filesTotal);
  const eventsTotal = asCountText(data.eventsTotal ?? data.eventCount);
  if (filesTotal !== undefined || eventsTotal !== undefined) {
    if (filesTotal !== undefined && eventsTotal !== undefined) {
      if (eventsTotal === '0' && filesTotal !== '0') {
        return {
          summary: `已索引 ${filesTotal} 个文件（时间线事件独立记录 0 条，可在时间线面板查看）`,
          rawDetail,
        };
      }
      return {
        summary: `已索引 ${filesTotal} 个文件 · 生成 ${eventsTotal} 条时间线事件`,
        rawDetail,
      };
    }
    if (eventsTotal !== undefined) {
      return { summary: `时间线事件 ${eventsTotal} 条`, rawDetail };
    }
    return { summary: `已索引 ${filesTotal} 个文件`, rawDetail };
  }

  const exportedRows = asCountText(data.exported ?? data.rows ?? data.count);
  const destination =
    typeof data.destination === 'string'
      ? data.destination
      : typeof data.path === 'string'
        ? data.path
        : undefined;
  if (destination) {
    const prefix = exportedRows ? `已导出 ${exportedRows} 条` : '已导出';
    return { summary: `${prefix} · ${destination}`, rawDetail };
  }

  const statusText = task.state === 'succeeded' ? '已完成' : taskStateText(task);
  return {
    summary: raw.length > 120 ? `${statusText}（详见原始结果）` : `${statusText}`,
    rawDetail,
  };
}

export function describeTaskOutcome(task: TaskRecord): TaskOutcomeDisplay {
  if (task.state === 'queued') return { summary: '等待磁盘读取槽位' };
  if (task.batch) {
    const base = `${task.batch.completed} / ${task.batch.total} 已处理 · 成功 ${task.batch.succeeded} · 失败 ${task.batch.failed} · 取消 ${task.batch.cancelled}`;
    const summary =
      !isTerminalTask(task) && task.batch.currentPath
        ? `${base} · ${task.batch.currentPath} (${formatBytesDisplay(task.batch.bytes ?? '0')} / ${formatBytesDisplay(task.batch.bytesTotal)})`
        : base;
    return { summary };
  }

  if (task.result) {
    const parsed = parseJsonObject(task.result);
    if (parsed) return formatJsonResult(task, parsed, task.result);
    return { summary: task.result };
  }

  const terminal = isTerminalTask(task);
  if (task.unlock) {
    if (!terminal) return { summary: task.stage ?? '准备解锁' };
    if (task.state === 'succeeded') return { summary: '解锁已完成' };
    if (task.state === 'cancelled') return { summary: '解锁已取消' };
    return { summary: `解锁${taskStateText(task)}` };
  }

  if (task.searchId) {
    const unit = task.progressUnit === 'entries' ? '条目' : '文件';
    const hasTotal = Boolean(task.total && task.total !== '0');
    const count = hasTotal
      ? `${task.progress} / ${task.total} ${unit}`
      : `${task.progress} ${unit}`;
    if (!terminal) {
      const total = hasTotal ? task.total : '—';
      return { summary: `${task.stage ?? '准备搜索'} · ${task.progress} / ${total} ${unit}` };
    }
    if (task.state === 'succeeded') return { summary: `搜索完成 · 已处理 ${count}` };
    if (task.state === 'partial') return { summary: `搜索部分完成 · 已处理 ${count}` };
    if (task.state === 'cancelled') return { summary: `搜索已取消 · 已处理 ${count}` };
    return { summary: `搜索${taskStateText(task)} · 已处理 ${count}` };
  }

  if (task.journalKind === 'image-multi-hash') {
    if (!terminal) return { summary: task.stage ?? '正在计算整盘哈希' };
    return {
      summary:
        task.state === 'succeeded'
          ? '整盘多算法哈希已完成'
          : `整盘多算法哈希${taskStateText(task)}`,
    };
  }

  if (terminal) {
    if (task.state === 'succeeded') {
      return {
        summary: `已完成 · ${formatBytesDisplay(task.progress)} (${task.progress} bytes)`,
      };
    }
    if (task.state === 'cancelled') {
      return { summary: `已取消 · 已处理 ${formatBytesDisplay(task.progress)}` };
    }
    return { summary: `${taskStateText(task)} · 已处理 ${formatBytesDisplay(task.progress)}` };
  }

  const stage = task.stage === 'verifying' ? '核对输出' : '读取／写入';
  return {
    summary: `${stage} · ${formatBytesDisplay(task.progress)} / ${formatBytesDisplay(task.total)} (${task.progress} / ${task.total ?? '—'} bytes)`,
  };
}
