import { describe, expect, it } from 'vitest';
import { presentError } from '../apps/desktop/src/lib/error-present';

describe('desktop error presentation', () => {
  it.each([
    ['CASE_NOT_OPEN', '案件尚未打开'],
    ['CASE_LOCKED', '案件已锁定'],
    ['CASE_BUSY', '案件正在处理其他任务'],
    ['SOURCE_CHANGED', '检材来源已变化'],
  ])('explains %s without losing the bridge message', (code, title) => {
    const raw = `${code} · 原生消息\n第二行`;
    expect(presentError(new Error(raw))).toEqual({
      code,
      title,
      detail: expect.any(String),
      raw,
    });
    expect(presentError(raw).detail).not.toBe('');
  });
  it('preserves unrecognized codes and uncoded messages without assuming a cause', () => {
    expect(presentError('Error: NATIVE_FAILURE: details')).toEqual({
      code: 'NATIVE_FAILURE',
      title: '操作失败',
      detail: '',
      raw: 'Error: NATIVE_FAILURE: details',
    });
    expect(presentError('原生消息包含 CASE_NOT_OPEN')).toMatchObject({
      code: null,
      raw: '原生消息包含 CASE_NOT_OPEN',
    });
  });
});
