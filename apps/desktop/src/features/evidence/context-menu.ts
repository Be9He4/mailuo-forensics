import type { EvidenceRecord, FileRecord } from '@contracts';
import type { UiMenuItem } from '../../ui/UiMenu.vue';

export type EvidenceMenuAction =
  | 'select'
  | 'reopen'
  | 'close'
  | 'hash-source'
  | 'hash-logical'
  | 'open-timeline'
  | 'open-recovery'
  | 'copy-path'
  | 'detach';

export type DetachedEvidenceMenuAction = 'restore' | 'copy-path';

export type FileRowMenuAction =
  | 'open'
  | 'export-dir'
  | 'preview'
  | 'hex'
  | 'props'
  | 'toggle-batch'
  | 'hash-file'
  | 'export-file'
  | 'bookmark'
  | 'copy-name'
  | 'copy-path';

export interface EvidenceMenuState {
  selectedEvidence: string;
  released: boolean;
  busy: boolean;
  nativeBusy: boolean;
  loading: boolean;
}

export interface FileRowMenuState {
  isNative: boolean;
  released: boolean;
  browseBusy: boolean;
  nativeFileBusy: boolean;
  loading: boolean;
  inBatch: boolean;
}

export function buildEvidenceMenuItems(
  item: EvidenceRecord,
  state: EvidenceMenuState,
): UiMenuItem[] {
  const items: UiMenuItem[] = [];
  const isSelected = item.id === state.selectedEvidence;
  const isReleased = isSelected && state.released;
  const isFileSource = item.sourceFingerprint?.kind === 'file';
  const isDirSource = item.sourceFingerprint?.kind === 'directory';

  if (!isSelected) {
    items.push({ id: 'select', label: '浏览此检材' });
  }

  if (item.kind === 'native') {
    items.push(
      {
        id: 'reopen',
        label: '重新打开会话',
        disabled: state.busy,
        dividerBefore: items.length > 0,
      },
      {
        id: 'close',
        label: '释放原生会话',
        disabled: state.busy || isReleased,
      },
      {
        id: 'hash-source',
        label: '计算源文件 SHA-256',
        disabled: state.busy || state.nativeBusy || state.loading || !isFileSource,
        dividerBefore: true,
      },
      {
        id: 'hash-logical',
        label: '计算逻辑磁盘 SHA-256',
        disabled: state.busy || state.nativeBusy || state.loading || !isFileSource,
      },
      {
        id: 'open-timeline',
        label: '打开 NTFS 时间线',
        disabled: isDirSource || isReleased,
        dividerBefore: true,
      },
      {
        id: 'open-recovery',
        label: '打开文件恢复',
        disabled: isDirSource || isReleased,
      },
    );
  }

  items.push(
    {
      id: 'copy-path',
      label: '复制源路径',
      dividerBefore: items.length > 0,
    },
    {
      id: 'detach',
      label: '移除检材登记',
      danger: true,
      disabled: state.loading,
      dividerBefore: true,
    },
  );

  return items;
}

export function buildDetachedEvidenceMenuItems(state: { loading: boolean }): UiMenuItem[] {
  return [
    { id: 'restore', label: '恢复原登记', disabled: state.loading },
    { id: 'copy-path', label: '复制源路径', dividerBefore: true },
  ];
}

export function buildFileRowMenuItems(item: FileRecord, state: FileRowMenuState): UiMenuItem[] {
  const items: UiMenuItem[] = [];

  if (item.kind === 'directory') {
    items.push({
      id: 'open',
      label: '打开目录',
      disabled: !item.readable || state.browseBusy,
    });
    if (state.isNative) {
      items.push({
        id: 'export-dir',
        label: '递归导出此目录',
        disabled:
          !item.readable ||
          state.browseBusy ||
          state.nativeFileBusy ||
          state.loading ||
          state.released,
        dividerBefore: true,
      });
    }
  } else if (item.kind === 'file') {
    items.push(
      {
        id: 'preview',
        label: '预览文件',
        disabled: !item.readable || state.browseBusy,
      },
      {
        id: 'hex',
        label: '十六进制查看',
        disabled: !item.readable || state.browseBusy,
      },
      {
        id: 'props',
        label: '查看文件属性',
        disabled: !item.readable || state.browseBusy,
      },
    );

    if (state.isNative) {
      items.push(
        {
          id: 'toggle-batch',
          label: state.inBatch ? '移出批量清单' : '加入批量清单',
          disabled:
            !item.readable ||
            state.browseBusy ||
            state.nativeFileBusy ||
            state.loading ||
            state.released,
          dividerBefore: true,
        },
        {
          id: 'hash-file',
          label: '计算 SHA-256',
          disabled: !item.readable || state.nativeFileBusy || state.loading || state.released,
        },
        {
          id: 'export-file',
          label: '导出文件',
          disabled: !item.readable || state.nativeFileBusy || state.loading || state.released,
        },
      );
      if (item.native?.view?.kind === 'original') {
        items.push({
          id: 'bookmark',
          label: '添加到案件书签',
          disabled: !item.readable || state.browseBusy || state.nativeFileBusy || state.released,
        });
      }
    } else {
      items.push({
        id: 'hash-file',
        label: '计算 SHA-256',
        disabled: !item.readable || state.loading,
        dividerBefore: true,
      });
    }
  }

  items.push(
    {
      id: 'copy-name',
      label: '复制名称',
      dividerBefore: items.length > 0,
    },
    {
      id: 'copy-path',
      label: '复制节点 / 路径',
    },
  );

  return items;
}
