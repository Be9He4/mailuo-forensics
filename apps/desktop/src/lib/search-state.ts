import type { BrowseLocation, FileRecord, Preview, SearchLocation, SearchRun } from '@contracts';

const labels = {
  running: '运行中',
  succeeded: '已完成',
  failed: '已失败',
  cancelled: '已取消',
} satisfies Record<SearchRun['state'], string>;

export function searchStateLabel({ state, summary }: Pick<SearchRun, 'state' | 'summary'>) {
  if (
    state === 'succeeded' &&
    (summary?.truncated === true || /^\d*[1-9]\d*$/.test(String(summary?.readErrors)))
  ) {
    return '部分完成';
  }
  return labels[state];
}

export type SearchView = {
  evidenceId: string;
  volumeKey?: string;
  browseVolume?: string;
  revision: number;
  released: boolean;
};
export type QuickSearch = {
  caseId: string;
  evidenceId: string;
  volumeKey?: string;
  browseVolume?: string;
  query: string;
};
export type SearchHitAction = 'view' | 'directory' | 'batch';

export function searchScopeLabel(name: string, volumeKey?: string) {
  return `${name} · ${volumeKey ? '卷 ' + volumeKey : '全部可搜索卷'}`;
}

export function sameSearchView(a: SearchView, b: SearchView) {
  return (
    !a.released &&
    !b.released &&
    a.evidenceId === b.evidenceId &&
    a.volumeKey === b.volumeKey &&
    a.browseVolume === b.browseVolume &&
    a.revision === b.revision
  );
}

export function searchDirectoryTarget(
  location: BrowseLocation,
  file: FileRecord,
  selectedVolume?: string,
) {
  if (
    location.fileId !== file.path ||
    location.nodeId !== file.path ||
    (selectedVolume && location.volumeKey !== selectedVolume)
  )
    throw new Error('命中与返回的目录不一致，请重新搜索。');
  const frames = location.frames.filter(
    (frame) => frame.kind === 'dir' && frame.id !== 'root' && frame.id !== selectedVolume,
  );
  return {
    path: frames.at(-1)?.id ?? '',
    ancestors: frames.map((frame, i) => ({ path: frames[i - 1]?.id ?? '', name: frame.name })),
  };
}

// The file table owns the current row; viewing a hit replaces only the inspector input.
export function searchInspectorTarget(
  file: FileRecord | null,
  preview: Preview | null,
  hit: SearchLocation | null,
) {
  return { file: hit?.node ?? file, preview: hit?.preview ?? preview };
}
