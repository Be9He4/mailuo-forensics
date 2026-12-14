import { AppError, invariant, errorMessage } from '@domain/errors';
export function bundlePath(value: string): string {
  invariant(
    value.length > 0 &&
      // oxlint-disable-next-line no-control-regex -- Match the exact forbidden control-byte range.
      !/[\x00-\x1f:]/.test(value) &&
      !value.startsWith('/') &&
      !value.startsWith('\\'),
    'BUNDLE_PATH',
    '需要包内普通相对路径',
  );
  const parts = value.split(/[\\/]/);
  invariant(
    parts.every(
      (p) =>
        p !== '' &&
        p !== '.' &&
        p !== '..' &&
        !/[ .]$/.test(p) &&
        !/[<>"|?*]/.test(p) &&
        !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p),
    ),
    'BUNDLE_PATH',
    '包内路径包含越界、设备名或不支持的名称',
  );
  return parts.join('/');
}
export type ManifestEntry = {
  path: string;
  key?: string;
  size: string | null;
  sha256: string | null;
  error?: string;
  ambiguous?: boolean;
};
export function parseBundleManifest(raw: string): { entries: ManifestEntry[]; issues: string[] } {
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/),
    header = lines.findIndex((l) => l === '文件\t大小\tSHA256');
  if (header < 0) throw new AppError('BUNDLE_MANIFEST', '缺少原生清单表头');
  const entries: ManifestEntry[] = [],
    issues: string[] = [];
  for (let i = header + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const columns = line.split('\t');
    const item: ManifestEntry = {
      path: columns[0],
      size: columns[1] ?? null,
      sha256: columns[2]?.toLowerCase() ?? null,
    };
    try {
      item.key = bundlePath(item.path).toLowerCase();
      invariant(
        columns.length === 3 &&
          /^\d+$/.test(item.size ?? '') &&
          /^[a-f0-9]{64}$/.test(item.sha256 ?? ''),
        'BUNDLE_MANIFEST',
        '清单大小或 SHA-256 无效',
      );
    } catch (e) {
      item.error = `第 ${i + 1} 行：${errorMessage(e)}`;
      issues.push(item.error);
    }
    entries.push(item);
  }
  const counts = new Map<string, number>();
  for (const entry of entries)
    if (entry.key) counts.set(entry.key, (counts.get(entry.key) ?? 0) + 1);
  for (const entry of entries)
    if (entry.key && counts.get(entry.key)! > 1) {
      entry.ambiguous = true;
      entry.error = '清单目标重复（按 Windows 路径比较）';
      issues.push(entry.error);
    }
  return { entries, issues };
}
