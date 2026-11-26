import { describe, expect, it } from 'vitest';
import type { BrowseLocation, FileRecord, Preview, SearchLocation } from '@contracts';
import {
  sameSearchView,
  searchDirectoryTarget,
  searchInspectorTarget,
  searchScopeLabel,
} from '../apps/desktop/src/lib/search-state';

const file = (name: string): FileRecord => ({
  name,
  path: 'node:' + name,
  size: '18446744073709551615',
  kind: 'file',
  modifiedAt: '2024-01-01T00:00:00Z',
  readable: true,
  deleted: false,
});
const preview = (path: string, offset: string): Preview => ({
  path,
  size: '18446744073709551615',
  offset,
  bytesRead: 1,
  hex: '61',
  text: 'a',
  binary: false,
  truncated: true,
});

describe('search workbench scope and hit destinations', () => {
  it('switches only inspector input when viewing a hit, preserving exact size and offset', () => {
    const node = file('hit.txt');
    const hit: SearchLocation = {
      node,
      preview: preview(node.path, '18446744073709551551'),
      displayPath: '/nest/hit.txt',
      volumeKey: 'part:1',
      matchOffset: '18446744073709551599',
      matchLength: '1',
    };
    const selected = file('selected.txt');
    const browse = {
      path: 'directory/deep',
      file: selected,
      preview: preview(selected.path, '0'),
      batch: new Set([selected.path, 'other']),
      zone: '+05:45',
    };
    const snapshot = structuredClone(browse);
    expect(searchInspectorTarget(browse.file, browse.preview, null)).toEqual({
      file: selected,
      preview: browse.preview,
    });
    expect(searchInspectorTarget(browse.file, browse.preview, hit)).toEqual({
      file: node,
      preview: hit.preview,
    });
    expect(browse).toEqual(snapshot);
  });

  it('targets the verified parent while retaining exact native directory frames', () => {
    const node = file('hit.txt');
    const location: BrowseLocation = {
      nodeId: node.path,
      fileId: node.path,
      volumeKey: 'part:1',
      frames: [
        { id: 'root', name: '/', kind: 'dir' },
        { id: 'part:1', name: '分区1', kind: 'dir' },
        { id: 'dir:a', name: 'nested', kind: 'dir' },
        { id: 'dir:b', name: 'deep', kind: 'dir' },
      ],
    };
    expect(searchDirectoryTarget(location, node)).toEqual({
      path: 'dir:b',
      ancestors: [
        { path: '', name: '分区1' },
        { path: 'part:1', name: 'nested' },
        { path: 'dir:a', name: 'deep' },
      ],
    });
    expect(searchDirectoryTarget(location, node, 'part:1').ancestors).toHaveLength(2);
    expect(() => searchDirectoryTarget(location, file('another.txt'))).toThrow('目录不一致');
    expect(() => searchDirectoryTarget(location, node, 'part:0')).toThrow('目录不一致');
  });

  it('discards late replies after selected or browsed volume, evidence, source view, or release changes', () => {
    const scope = {
      evidenceId: 'a',
      volumeKey: 'part:1',
      browseVolume: 'part:1',
      revision: 3,
      released: false,
    };
    expect(sameSearchView(scope, { ...scope })).toBe(true);
    for (const update of [
      { evidenceId: 'b' },
      { volumeKey: 'part:0' },
      { browseVolume: 'part:0' },
      { revision: 4 },
      { released: true },
    ])
      expect(sameSearchView(scope, { ...scope, ...update })).toBe(false);
    expect(searchScopeLabel('合成检材', 'part:1')).toBe('合成检材 · 卷 part:1');
    expect(searchScopeLabel('合成检材')).toBe('合成检材 · 全部可搜索卷');
  });
});
