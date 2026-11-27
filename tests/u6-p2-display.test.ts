import { describe, expect, it } from 'vitest';
import type { TaskRecord } from '@contracts';
import { describeTaskOutcome, taskStateText } from '../apps/desktop/src/lib/task-state';

function task(overrides: Partial<TaskRecord>): TaskRecord {
  return {
    id: 'task-1',
    title: '测试任务',
    state: 'succeeded',
    startedAt: '2026-11-27T00:00:00Z',
    progress: '0',
    ...overrides,
  };
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function composite(
  fg: [number, number, number],
  alpha: number,
  bg: [number, number, number],
): [number, number, number] {
  return [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
  ];
}

function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('U6-03 task terminal summaries and contrast tokens', () => {
  it('hides running stage text and / 0 totals on succeeded searches', () => {
    const out = describeTaskOutcome(
      task({
        title: '搜索内容',
        state: 'succeeded',
        searchId: 's-1',
        stage: '等待自动索引',
        progress: '39',
        total: '0',
        progressUnit: 'entries',
      }),
    );
    expect(out.summary).toBe('搜索完成 · 已处理 39 条目');
    expect(out.summary).not.toContain('等待自动索引');
    expect(out.summary).not.toContain('/ 0');
    expect(out.rawDetail).toBeUndefined();
  });

  it('keeps running stage text while search is running', () => {
    const out = describeTaskOutcome(
      task({
        title: '搜索内容',
        state: 'running',
        searchId: 's-2',
        stage: '等待自动索引',
        progress: '12',
        total: '0',
        progressUnit: 'entries',
      }),
    );
    expect(out.summary).toBe('等待自动索引 · 12 / — 条目');
  });

  it('distinguishes indexed files from timeline events and keeps raw JSON in disclosure', () => {
    const raw = JSON.stringify({ filesTotal: 534, eventsTotal: 0, volumeKey: 'ntfs-0' });
    const out = describeTaskOutcome(
      task({
        title: '建立 NTFS 时间线',
        state: 'succeeded',
        result: raw,
      }),
    );
    expect(out.summary).toContain('已索引 534 个文件');
    expect(out.summary).toContain('时间线事件独立记录 0 条');
    expect(out.rawDetail).toContain('"filesTotal": 534');
    expect(out.rawDetail).toContain('"eventsTotal": 0');
  });

  it('summarizes timeline build with positive events and timeline export destinations', () => {
    const built = describeTaskOutcome(
      task({
        title: '建立 NTFS 时间线',
        state: 'succeeded',
        result: JSON.stringify({ filesTotal: 40, eventsTotal: 120 }),
      }),
    );
    expect(built.summary).toBe('已索引 40 个文件 · 生成 120 条时间线事件');

    const exported = describeTaskOutcome(
      task({
        title: '导出 NTFS 时间线',
        state: 'succeeded',
        result: JSON.stringify({ exported: 120, path: 'C:\\out\\timeline.csv' }),
      }),
    );
    expect(exported.summary).toBe('已导出 120 条 · C:\\out\\timeline.csv');
    expect(exported.rawDetail).toContain('timeline.csv');
  });

  it('summarizes cancelled and failed terminal states cleanly', () => {
    expect(
      describeTaskOutcome(
        task({ state: 'cancelled', searchId: 's-3', progress: '7', progressUnit: 'files' }),
      ).summary,
    ).toBe('搜索已取消 · 已处理 7 文件');
    expect(taskStateText(task({ state: 'cancelled' }))).toBe('已取消');
  });

  it('meets WCAG AA 4.5:1 contrast for light success badge and dark danger confirm button', () => {
    const lightOkText: [number, number, number] = [0x11, 0x69, 0x3b];
    const lightOkBg = composite(lightOkText, 0.1, [0xff, 0xff, 0xff]);
    expect(contrastRatio(lightOkText, lightOkBg)).toBeGreaterThanOrEqual(4.5);

    const darkDangerText: [number, number, number] = [0xff, 0x94, 0x8e];
    const darkDangerBg = composite([0xff, 0x77, 0x70], 0.12, [0x1f, 0x21, 0x25]);
    expect(contrastRatio(darkDangerText, darkDangerBg)).toBeGreaterThanOrEqual(4.5);
  });
});
