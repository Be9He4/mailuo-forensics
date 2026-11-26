export function utcDateFilter(start: string, end: string) {
  function parse(value: string, label: string) {
    if (!value) return undefined;
    const ms = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value + 'T00:00:00Z') : NaN;
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value)
      throw new Error(`${label}不是有效日期，请使用 YYYY-MM-DD。`);
    return ms / 1000;
  }
  const first = parse(start, '开始日期');
  const last = parse(end, '结束日期');
  if (first !== undefined && last !== undefined && first > last)
    throw new Error('开始日期不能晚于结束日期。');
  return {
    ...(first === undefined ? {} : { start: first }),
    ...(last === undefined ? {} : { end: last + 86399 }),
  };
}
