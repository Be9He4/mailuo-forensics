import { describe, expect, it } from 'vitest';
import type { EvidenceRecord, FileRecord } from '@contracts';
import {
  buildDetachedEvidenceMenuItems,
  buildEvidenceMenuItems,
  buildFileRowMenuItems,
} from '../apps/desktop/src/features/evidence/context-menu';

function makeEvidence(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    id: 'ev-1',
    caseId: 'case-1',
    name: 'disk.raw',
    sourcePath: 'C:\\evidence\\disk.raw',
    kind: 'native',
    createdAt: '2026-11-19T00:00:00.000Z',
    sourceFingerprint: {
      path: 'C:\\evidence\\disk.raw',
      kind: 'file',
      device: '1',
      fileId: '2',
      capturedAt: '2026-11-19T00:00:00.000Z',
      origin: 'registered',
    },
    ...overrides,
  };
}

function makeFile(overrides: Partial<FileRecord> = {}): FileRecord {
  return {
    name: 'notes.txt',
    path: 'node:10',
    kind: 'file',
    size: '128',
    modifiedAt: '2026-11-19T00:00:00.000Z',
    readable: true,
    deleted: false,
    native: {
      engine: 'lovelycarve',
      evidenceId: 'ev-1',
      imageId: 'img-1',
      nodeId: 'node:10',
      sourcePath: 'C:\\evidence\\disk.raw',
      view: { kind: 'original', id: 'v1', parentImageId: 'img-1', imageId: 'img-1' },
    },
    ...overrides,
  };
}

describe('evidence sidebar context menu', () => {
  it('exposes native image actions with full hash and recovery enabled for active image file', () => {
    const items = buildEvidenceMenuItems(makeEvidence(), {
      selectedEvidence: 'ev-1',
      released: false,
      busy: false,
      nativeBusy: false,
      loading: false,
    });
    expect(items.map((i) => i.id)).toEqual([
      'reopen',
      'close',
      'hash-source',
      'hash-logical',
      'open-timeline',
      'open-recovery',
      'copy-path',
      'detach',
    ]);
    expect(items[0].dividerBefore).toBe(false);
    expect(items.every((i) => !i.disabled)).toBe(true);
    expect(items.at(-1)?.danger).toBe(true);
  });

  it('includes select action for unselected evidence and disables file-only actions for native directories', () => {
    const dirEvidence = makeEvidence({
      id: 'ev-2',
      name: 'folder-native',
      sourceFingerprint: {
        path: 'C:\\evidence\\folder-native',
        kind: 'directory',
        device: '1',
        fileId: '3',
        capturedAt: '2026-11-19T00:00:00.000Z',
        origin: 'registered',
      },
    });
    const items = buildEvidenceMenuItems(dirEvidence, {
      selectedEvidence: 'ev-1',
      released: true,
      busy: false,
      nativeBusy: false,
      loading: false,
    });
    expect(items[0]).toMatchObject({ id: 'select', label: '浏览此检材' });
    const byId = new Map(items.map((i) => [i.id, i]));
    expect(byId.get('hash-source')?.disabled).toBe(true);
    expect(byId.get('hash-logical')?.disabled).toBe(true);
    expect(byId.get('open-recovery')?.disabled).toBe(true);
    // Released flag of ev-1 must not disable session actions on unselected ev-2.
    expect(byId.get('close')?.disabled).toBe(false);
    expect(byId.get('open-timeline')?.disabled).toBe(true);
  });

  it('omits native actions for logical directory evidence and disables release when active session is released', () => {
    const logical = makeEvidence({ kind: 'directory', sourceFingerprint: null });
    const logicalItems = buildEvidenceMenuItems(logical, {
      selectedEvidence: 'ev-1',
      released: false,
      busy: false,
      nativeBusy: false,
      loading: false,
    });
    expect(logicalItems.map((i) => i.id)).toEqual(['copy-path', 'detach']);
    expect(logicalItems[0].dividerBefore).toBe(false);

    const releasedItems = buildEvidenceMenuItems(makeEvidence(), {
      selectedEvidence: 'ev-1',
      released: true,
      busy: false,
      nativeBusy: false,
      loading: false,
    });
    const byId = new Map(releasedItems.map((i) => [i.id, i]));
    expect(byId.get('close')?.disabled).toBe(true);
    expect(byId.get('open-timeline')?.disabled).toBe(true);
    expect(byId.get('open-recovery')?.disabled).toBe(true);
    expect(byId.get('reopen')?.disabled).toBe(false);
  });

  it('builds detached evidence menu items', () => {
    const items = buildDetachedEvidenceMenuItems({ loading: true });
    expect(items).toEqual([
      { id: 'restore', label: '恢复原登记', disabled: true },
      { id: 'copy-path', label: '复制源路径', dividerBefore: true },
    ]);
  });
});

describe('file row context menu', () => {
  it('builds full native file menu including batch toggle label and original-view bookmark', () => {
    const file = makeFile();
    const notInBatch = buildFileRowMenuItems(file, {
      isNative: true,
      released: false,
      browseBusy: false,
      nativeFileBusy: false,
      loading: false,
      inBatch: false,
    });
    expect(notInBatch.map((i) => i.id)).toEqual([
      'preview',
      'hex',
      'props',
      'toggle-batch',
      'hash-file',
      'export-file',
      'bookmark',
      'copy-name',
      'copy-path',
    ]);
    expect(notInBatch.find((i) => i.id === 'toggle-batch')?.label).toBe('加入批量清单');

    const inBatch = buildFileRowMenuItems(file, {
      isNative: true,
      released: false,
      browseBusy: false,
      nativeFileBusy: false,
      loading: false,
      inBatch: true,
    });
    expect(inBatch.find((i) => i.id === 'toggle-batch')?.label).toBe('移出批量清单');
  });

  it('hides bookmark action outside original view and omits native-only items for logical folders', () => {
    const unlockedFile = makeFile({
      native: {
        engine: 'lovelycarve',
        evidenceId: 'ev-1',
        imageId: 'img-2',
        nodeId: 'node:11',
        sourcePath: 'C:\\evidence\\ios',
        view: { kind: 'ios-unlocked', id: 'v2', parentImageId: 'img-1', imageId: 'img-2' },
      },
    });
    const unlockedItems = buildFileRowMenuItems(unlockedFile, {
      isNative: true,
      released: false,
      browseBusy: false,
      nativeFileBusy: false,
      loading: false,
      inBatch: false,
    });
    expect(unlockedItems.some((i) => i.id === 'bookmark')).toBe(false);

    const logicalFile = makeFile({ native: undefined });
    const logicalItems = buildFileRowMenuItems(logicalFile, {
      isNative: false,
      released: false,
      browseBusy: false,
      nativeFileBusy: false,
      loading: false,
      inBatch: false,
    });
    expect(logicalItems.map((i) => i.id)).toEqual([
      'preview',
      'hex',
      'props',
      'hash-file',
      'copy-name',
      'copy-path',
    ]);
  });

  it('builds directory menu with recursive export only for native evidence and copy-only for symlinks', () => {
    const dir = makeFile({ kind: 'directory', name: 'nested', path: 'node:2' });
    const nativeDir = buildFileRowMenuItems(dir, {
      isNative: true,
      released: false,
      browseBusy: false,
      nativeFileBusy: false,
      loading: false,
      inBatch: false,
    });
    expect(nativeDir.map((i) => i.id)).toEqual(['open', 'export-dir', 'copy-name', 'copy-path']);

    const logicalDir = buildFileRowMenuItems(dir, {
      isNative: false,
      released: false,
      browseBusy: false,
      nativeFileBusy: false,
      loading: false,
      inBatch: false,
    });
    expect(logicalDir.map((i) => i.id)).toEqual(['open', 'copy-name', 'copy-path']);

    const symlink = makeFile({ kind: 'symlink', name: 'link', readable: false });
    const symlinkItems = buildFileRowMenuItems(symlink, {
      isNative: true,
      released: false,
      browseBusy: false,
      nativeFileBusy: false,
      loading: false,
      inBatch: false,
    });
    expect(symlinkItems.map((i) => i.id)).toEqual(['copy-name', 'copy-path']);
    expect(symlinkItems[0].dividerBefore).toBe(false);
  });

  it('disables read and action items when file is unreadable or busy', () => {
    const unreadable = makeFile({ readable: false });
    const items = buildFileRowMenuItems(unreadable, {
      isNative: true,
      released: false,
      browseBusy: false,
      nativeFileBusy: false,
      loading: false,
      inBatch: false,
    });
    const byId = new Map(items.map((i) => [i.id, i]));
    for (const id of [
      'preview',
      'hex',
      'props',
      'toggle-batch',
      'hash-file',
      'export-file',
      'bookmark',
    ]) {
      expect(byId.get(id)?.disabled).toBe(true);
    }
    expect(byId.get('copy-name')?.disabled).toBeFalsy();
    expect(byId.get('copy-path')?.disabled).toBeFalsy();
  });
});
