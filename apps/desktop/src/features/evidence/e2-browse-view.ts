import type { TaskRecord } from '@contracts';

export const flatNonFileLabels = {
  symlink: '符号链接',
  unallocated: '未分配',
  dir: '目录',
} as const;

export function showInitialPreviewRange(mode: string) {
  return ![
    'structured',
    'streams',
    'identify',
    'strings',
    'multiHash',
    'tags',
    'textPreview',
    'contentStat',
    'rangeRead',
    'mediaTools',
  ].includes(mode);
}

export function mactimeReceiptTask(tasks: readonly TaskRecord[] | undefined, startedId?: string) {
  return startedId === undefined ? undefined : tasks?.find((task) => task.id === startedId);
}
