import { describe, expect, it } from 'vitest';
import {
  readSplitSize,
  saveSplitSize,
  splitPresentation,
  splitSizeForKey,
} from '../apps/desktop/src/lib/split-pane';
import { timelineSummary } from '../apps/desktop/src/lib/timeline-summary';

const options = {
  minSize: 160,
  initialSize: 250,
  maxSize: 400,
  direction: 'horizontal',
  secondSide: false,
} as const;
const key = (key: string, shiftKey = false) => ({ key, shiftKey });

describe('workbench splitter', () => {
  it('moves the separator along its axis and ignores other keys', () => {
    expect(splitSizeForKey(key('ArrowLeft'), 250, options)).toBe(240);
    expect(splitSizeForKey(key('ArrowRight'), 250, { ...options, secondSide: true })).toBe(240);
    expect(
      splitSizeForKey(key('ArrowUp'), 250, { ...options, direction: 'vertical', secondSide: true }),
    ).toBe(260);
    expect(splitSizeForKey(key('ArrowDown'), 250, { ...options, direction: 'vertical' })).toBe(260);
    expect(splitSizeForKey(key('ArrowDown'), 250, options)).toBeUndefined();
    expect(splitSizeForKey(key('Tab'), 250, options)).toBeUndefined();
  });

  it('uses Shift for a larger step, clamps both ends and resets with Home', () => {
    expect(splitSizeForKey(key('ArrowLeft', true), 250, options)).toBe(210);
    expect(splitSizeForKey(key('ArrowLeft', true), 170, options)).toBe(160);
    expect(splitSizeForKey(key('ArrowRight', true), 390, options)).toBe(400);
    expect(splitSizeForKey(key('Home', true), 400, options)).toBe(250);
  });

  it('round-trips keyboard dimensions via the localStorage contract', () => {
    const values = new Map<string, string>();
    const localStorage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };
    const storageKey = 'mailuo:evidence-inspector-width';
    expect(readSplitSize(localStorage, storageKey, options)).toBe(250);
    saveSplitSize(
      localStorage,
      storageKey,
      splitSizeForKey(key('ArrowRight', true), 250, options)!,
    );
    expect(readSplitSize(localStorage, storageKey, options)).toBe(290);
    for (const invalid of ['NaN', '', '0', '9999']) {
      localStorage.setItem(storageKey, invalid);
      expect(readSplitSize(localStorage, storageKey, options)).toBe(250);
    }
    expect(readSplitSize(localStorage, 'other-splitter', options)).toBe(250);
  });

  it('turns the narrow fixed pane into a toggleable drawer without a resize handle', () => {
    expect(splitPresentation(false, false, false)).toEqual({ showHandle: true, showFixed: true });
    expect(splitPresentation(false, true, false)).toEqual({ showHandle: false, showFixed: false });
    expect(splitPresentation(false, true, true)).toEqual({ showHandle: false, showFixed: true });
    expect(splitPresentation(true, true, true)).toEqual({ showHandle: false, showFixed: false });
  });
});

it('totals native timeline counts without converting u64 strings to Number', () => {
  expect(timelineSummary([])).toEqual({ eventCount: '0', typeCount: 0 });
  expect(
    timelineSummary([
      {
        fromApp: 'ntfs',
        types: [{ dataType: 1, dataTypeName: 'file', count: '9007199254740993' }],
      },
      { fromApp: 'usn', types: [{ dataType: 2, dataTypeName: 'change', count: '8' }] },
    ]),
  ).toEqual({ eventCount: '9007199254741001', typeCount: 2 });
});
