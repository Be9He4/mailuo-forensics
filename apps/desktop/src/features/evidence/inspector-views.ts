import type { StructuredFormat } from '@contracts';

export const inspectorViews = [
  { id: 'preview', label: '预览' },
  { id: 'bytes', label: '字节与字符串' },
  { id: 'structure', label: '结构化' },
  { id: 'proof', label: '属性与固证' },
] as const;
export type InspectorView = (typeof inspectorViews)[number]['id'];
const modes = {
  preview: [
    { id: 'text', label: '文本' },
    { id: 'textPreview', label: '智能文本' },
    { id: 'rich', label: '原类型' },
    { id: 'mediaTools', label: '媒体与识别' },
  ],
  bytes: [
    { id: 'hex', label: '十六进制' },
    { id: 'contentStat', label: '内容探针' },
    { id: 'strings', label: '字符串' },
    { id: 'rangeRead', label: '范围读取' },
  ],
  structure: [
    { id: 'sqlite', label: 'SQLite' },
    { id: 'realm', label: 'Realm' },
    { id: 'csv', label: 'CSV／TSV' },
    { id: 'structured', label: '二进制与归档', title: '二进制·GGUF·ZIP·Vim Swap' },
    { id: 'streams', label: '数据流' },
  ],
  proof: [
    { id: 'props', label: '属性与时间', title: '属性与时间溯源' },
    { id: 'multiHash', label: '多算法哈希' },
    { id: 'tags', label: '原生标签' },
    { id: 'identify', label: '类型识别', title: '类型识别（Magika）' },
  ],
} as const;
export type InspectorMode = (typeof modes)[InspectorView][number]['id'];

export function inspectorViewFor(mode: string): InspectorView {
  return (
    inspectorViews.find(({ id }) => modes[id].some((item) => item.id === mode))?.id ?? 'preview'
  );
}

export function inspectorModes(view: InspectorView, native: boolean, readable: boolean) {
  return [...modes[view]].filter(({ id }) => {
    if (id === 'text' || id === 'hex' || id === 'props') return true;
    if (!native) return false;
    return ['rich', 'sqlite', 'realm', 'csv'].includes(id) || readable;
  });
}

export function structuredMode(name: string): InspectorMode | undefined {
  if (/\.(db|sqlite3?|db3)$/i.test(name)) return 'sqlite';
  if (/\.realm$/i.test(name)) return 'realm';
  if (/\.(csv|tsv)$/i.test(name)) return 'csv';
  if (/\.(exe|dll|elf|so(?:\.\d+)*|dylib|macho|gguf|zip|sw[a-p])$/i.test(name)) return 'structured';
}

export function binaryFormat(name: string): StructuredFormat {
  if (/\.gguf$/i.test(name)) return 'files.gguf';
  if (/\.zip$/i.test(name)) return 'files.zip';
  if (/\.sw[a-p]$/i.test(name)) return 'files.vimSwap';
  return 'files.binary';
}
