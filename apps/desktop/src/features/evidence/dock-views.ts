export const dockViews = [
  {
    id: 'find',
    label: '检索与平铺',
    tabs: [
      { id: 'search', label: '检材搜索' },
      { id: 'flat-files', label: '递归平铺' },
    ],
  },
  {
    id: 'logs',
    label: '时间线与日志',
    tabs: [
      { id: 'timeline', label: 'NTFS 时间线' },
      { id: 'ext4-journal', label: 'ext4 日志' },
    ],
  },
  {
    id: 'restore',
    label: '恢复与派生',
    tabs: [
      { id: 'recovery', label: '文件恢复' },
      { id: 'derived', label: '派生镜像' },
      { id: 'image-export', label: '坏区与镜像导出' },
    ],
  },
  {
    id: 'analysis',
    label: '深度分析',
    tabs: [
      { id: 'inspect', label: '检材与索引' },
      { id: 'case-facts', label: '案件事实与标签' },
      { id: 'plugin-analysis', label: '分析与插件' },
    ],
  },
  {
    id: 'audit',
    label: '操作审计',
    tabs: [
      { id: 'evidence-history', label: '检材记录' },
      { id: 'file-history', label: '文件记录' },
    ],
  },
] as const;

export type DockView = (typeof dockViews)[number]['id'];
export type DockSubpage = (typeof dockViews)[number]['tabs'][number]['id'];
export type DockTab = DockSubpage | 'bcp';

export function dockViewFor(tab: DockTab) {
  return dockViews.find(({ tabs }) => tabs.some(({ id }) => id === tab)) ?? dockViews[0];
}

// CLI images.open supplies partitions in FilePage.engine.opened. Never infer a
// filesystem from a filename, a selected row, or a subset of the volume list.
const knownFileSystems = new Set([
  'ntfs',
  'ext2',
  'ext3',
  'ext4',
  'fat12',
  'fat16',
  'fat32',
  'exfat',
  'apfs',
  'hfs+',
  'hfsplus',
  'xfs',
  'btrfs',
  'refs',
]);

export function singleKnownFileSystem(opened: unknown) {
  if (!opened || typeof opened !== 'object' || !('partitions' in opened)) return;
  const parts = opened.partitions;
  if (!Array.isArray(parts) || parts.length !== 1) return;
  const kind: unknown = parts[0]?.kind;
  if (typeof kind !== 'string') return;
  const fs = kind.toLowerCase();
  return knownFileSystems.has(fs) ? fs : undefined;
}

const diskOnly: readonly DockSubpage[] = [
  'timeline',
  'ext4-journal',
  'recovery',
  'derived',
  'image-export',
];

export function dockUnavailable(
  tab: DockSubpage,
  context: { directory: boolean; released: boolean; opened?: unknown },
) {
  if (context.directory && diskOnly.includes(tab)) return '逻辑目录没有磁盘卷，不能使用此工具。';
  if (context.released && !['search', 'evidence-history', 'file-history'].includes(tab))
    return '原生会话已释放，请先重新打开。';
  if (tab !== 'timeline' && tab !== 'ext4-journal') return;
  const fs = singleKnownFileSystem(context.opened);
  const required = tab === 'timeline' ? 'ntfs' : 'ext4';
  if (fs && fs !== required)
    return `此检材只有 ${fs.toUpperCase()} 卷；此工具需要 ${required.toUpperCase()} 卷。`;
}

export function dockTabs(view: DockView, context: Parameters<typeof dockUnavailable>[1]) {
  const domain = dockViews.find(({ id }) => id === view)!;
  return domain.tabs.map((tab) => {
    const reason = dockUnavailable(tab.id, context);
    return { ...tab, disabled: !!reason, reason };
  });
}
