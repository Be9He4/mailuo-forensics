import { describe, expect, it } from 'vitest';
import { directoryTrail, fileKindLabel } from '../apps/desktop/src/lib/evidence-display';
import { searchStateLabel } from '../apps/desktop/src/lib/search-state';
import { timelineSpan } from '../apps/desktop/src/lib/timeline-summary';

describe('工作台显示投影', () => {
  it('用同一词表显示文件类型，保留未知原串', () => {
    expect(['file', 'directory', 'symlink', 'other', '__proto__'].map(fileKindLabel)).toEqual([
      '文件',
      '文件夹',
      '符号链接',
      '其他',
      '__proto__',
    ]);
  });
  it('区分搜索终态与成功但不完整的结果', () => {
    expect(searchStateLabel({ state: 'running' })).toBe('运行中');
    expect(searchStateLabel({ state: 'succeeded', summary: { readErrors: '0' } })).toBe('已完成');
    expect(searchStateLabel({ state: 'succeeded', summary: { truncated: true } })).toBe('部分完成');
    expect(
      searchStateLabel({ state: 'succeeded', summary: { readErrors: '18446744073709551615' } }),
    ).toBe('部分完成');
    expect(searchStateLabel({ state: 'failed', summary: { truncated: true } })).toBe('已失败');
    expect(searchStateLabel({ state: 'cancelled' })).toBe('已取消');
  });
  it('从目录帧生成逐级跳转目标，不拆分不透明的原生 ID 或带反斜杠的名称', () => {
    expect(directoryTrail('', [])).toEqual([{ path: '', label: '根目录' }]);
    const trail = directoryTrail('ext4:part:0:9007199254740993', [
      { path: '', name: '分区0' },
      { path: 'part:0', name: '证据\\副本' },
    ]);
    expect(trail).toEqual([
      { path: '', label: '根目录' },
      { path: 'part:0', label: '分区0' },
      { path: 'ext4:part:0:9007199254740993', label: '证据\\副本' },
    ]);
    expect(directoryTrail('opaque:unknown', []).map((item) => item.path)).toEqual([
      '',
      'opaque:unknown',
    ]);
  });
  it('显示 UTC 并为 Date 范围外的 Unix 秒保留精确原值', () => {
    expect(timelineSpan(-1, '0')).toEqual({
      display: '1969-12-31 23:59:59Z → 1970-01-01 00:00:00Z',
      raw: '-1 → 0',
    });
    expect(timelineSpan('1674501912', '18446744073709551615')).toEqual({
      display: '2023-01-23 19:25:12Z → 超出 UTC 显示范围',
      raw: '1674501912 → 18446744073709551615',
    });
    expect(timelineSpan('-9223372036854775808', '8640000000000')).toEqual({
      display: '超出 UTC 显示范围 → +275760-09-13 00:00:00Z',
      raw: '-9223372036854775808 → 8640000000000',
    });
  });
});
