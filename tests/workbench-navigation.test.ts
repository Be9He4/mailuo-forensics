import { describe, expect, it } from 'vitest';
import {
  binaryFormat,
  inspectorModes,
  inspectorViewFor,
  structuredMode,
} from '../apps/desktop/src/features/evidence/inspector-views';
import {
  dockTabs,
  dockUnavailable,
  dockViewFor,
  dockViews,
} from '../apps/desktop/src/features/evidence/dock-views';
import { nextFileRow } from '../apps/desktop/src/features/evidence/file-table-keyboard';
import { utcDateFilter } from '../apps/desktop/src/features/timeline-date';

describe('file inspector', () => {
  it('routes file modes without admitting native-only reads on non-native files', () => {
    expect(inspectorViewFor('textPreview')).toBe('preview');
    expect(inspectorViewFor('contentStat')).toBe('bytes');
    expect(inspectorViewFor('csv')).toBe('structure');
    expect(inspectorViewFor('tags')).toBe('proof');
    expect(inspectorModes('preview', false, true).map(({ id }) => id)).toEqual(['text']);
    expect(inspectorModes('bytes', true, false).map(({ id }) => id)).toEqual(['hex']);
    expect(inspectorModes('structure', true, true)).toHaveLength(5);
  });
  it('keeps concise inspector labels and full descriptions on the same routed modes', () => {
    expect(inspectorModes('proof', true, true)).toEqual(
      expect.arrayContaining([
        { id: 'props', label: '属性与时间', title: '属性与时间溯源' },
        { id: 'identify', label: '类型识别', title: '类型识别（Magika）' },
      ]),
    );
    expect(inspectorModes('structure', true, true)).toContainEqual({
      id: 'structured',
      label: '二进制与归档',
      title: '二进制·GGUF·ZIP·Vim Swap',
    });
  });
  it.each([
    ['history.SQLITE3', 'sqlite', 'files.binary'],
    ['store.realm', 'realm', 'files.binary'],
    ['evidence.tsv', 'csv', 'files.binary'],
    ['lib.so.1.9', 'structured', 'files.binary'],
    ['fixture.ELF', 'structured', 'files.binary'],
    ['model.gguf', 'structured', 'files.gguf'],
    ['bundle.ZIP', 'structured', 'files.zip'],
    ['.note.swo', 'structured', 'files.vimSwap'],
    ['notes.txt', undefined, 'files.binary'],
  ])('recommends the format for %s', (name, mode, format) => {
    expect(structuredMode(name)).toBe(mode);
    expect(binaryFormat(name)).toBe(format);
  });
});

describe('evidence dock', () => {
  it('routes every page to exactly one of five domains and BCP to search', () => {
    expect(dockViews).toHaveLength(5);
    const pages = dockViews.flatMap(({ tabs }) => tabs.map(({ id }) => id));
    expect(new Set(pages).size).toBe(12);
    for (const page of pages)
      expect(dockViewFor(page).tabs.some(({ id }) => id === page)).toBe(true);
    expect(dockViewFor('bcp').id).toBe('find');
  });
  it('explains disabled operations on logical directories and released sessions', () => {
    const directory = { directory: true, released: false };
    for (const tab of [...dockTabs('logs', directory), ...dockTabs('restore', directory)])
      expect(tab).toMatchObject({ disabled: true, reason: expect.stringContaining('逻辑目录') });
    expect(dockUnavailable('file-history', { directory: true, released: true })).toBeUndefined();
    expect(dockUnavailable('inspect', { directory: false, released: true })).toContain('释放');
  });
  it('only blocks an incompatible, positively identified single volume', () => {
    const context = { directory: false, released: false };
    for (const partitions of [
      undefined,
      [],
      [{ kind: 'Unknown' }],
      [{ kind: 'BitLocker' }],
      [{ kind: 'NTFS' }, { kind: 'ext4' }],
    ]) {
      for (const tab of dockTabs('logs', { ...context, opened: { partitions } }))
        expect(tab.disabled).toBe(false);
    }
    expect(
      dockUnavailable('timeline', { ...context, opened: { partitions: [{ kind: 'EXT4' }] } }),
    ).toContain('需要 NTFS');
    expect(
      dockUnavailable('ext4-journal', { ...context, opened: { partitions: [{ kind: 'NTFS' }] } }),
    ).toContain('需要 EXT4');
  });
});

describe('keyboard and UTC dates', () => {
  it('moves to neighboring visible rows and clamps at the page edges', () => {
    expect(nextFileRow(-1, 3, 'ArrowDown')).toBe(0);
    expect(nextFileRow(-1, 3, 'ArrowUp')).toBe(2);
    expect(nextFileRow(1, 3, 'ArrowDown')).toBe(2);
    expect(nextFileRow(1, 3, 'ArrowUp')).toBe(0);
    expect(nextFileRow(0, 3, 'ArrowUp')).toBe(0);
    expect(nextFileRow(2, 3, 'ArrowDown')).toBe(2);
    expect(nextFileRow(0, 0, 'ArrowDown')).toBe(-1);
  });
  it('keeps inclusive UTC bounds and rejects impossible or reversed dates', () => {
    expect(utcDateFilter('2024-02-29', '2024-02-29')).toEqual({
      start: 1709164800,
      end: 1709251199,
    });
    expect(utcDateFilter('', '').start).toBeUndefined();
    expect(() => utcDateFilter('2026-02-29', '')).toThrow('YYYY-MM-DD');
    expect(() => utcDateFilter('11/24/2026', '')).toThrow('YYYY-MM-DD');
    expect(() => utcDateFilter('2026-11-25', '2026-11-24')).toThrow('晚于');
  });
});
