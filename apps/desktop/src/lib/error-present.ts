const reasons = {
  CASE_NOT_OPEN: ['案件尚未打开', '如果工作区案件已打开，请为当前检材打开原生派生案件。'],
  CASE_LOCKED: ['案件已锁定', '请在案件概览中解锁对应的案件后重试。'],
  CASE_BUSY: ['案件正在处理其他任务', '请等待当前任务结束后重试。'],
  SOURCE_CHANGED: ['检材来源已变化', '请核对登记的检材路径及来源，确认后再重新打开。'],
} as const;

export function presentError(cause: unknown) {
  const raw = cause instanceof Error ? cause.message : String(cause);
  const code =
    /^(?:Error:\s*)?([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)(?=\s*[·:]|\s*$)/.exec(raw)?.[1] ?? null;
  const reason =
    code && Object.hasOwn(reasons, code) ? reasons[code as keyof typeof reasons] : null;
  return {
    code,
    title: reason?.[0] ?? '操作失败',
    detail: reason?.[1] ?? '',
    raw,
  };
}
