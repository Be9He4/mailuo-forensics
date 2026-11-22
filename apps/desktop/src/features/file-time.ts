import type { FileRecord, TimezoneSelection } from '../../../../packages/contracts/src/index';

const labels: Record<string, string> = {
  evidence: '检材识别',
  evidenceTzif: '检材 TZif',
  evidenceLocaltimeLink: '检材 localtime 链接',
  evidenceConfiguration: '检材时区配置',
  session: '会话设置',
  imageSetting: '检材设置',
  caseSetting: '原生案件设置',
  fallback: '回退',
  command: '本次命令指定',
};

export function timezoneLabel(selection: TimezoneSelection, showTzifDigest = false): string {
  const source = labels[selection.source] ?? selection.source;
  if (selection.zone.startsWith('TZif:') && !showTzifDigest) return '原始 TZif';
  return `${selection.zone} · ${source}`;
}

export function nativeFileTime(file: FileRecord) {
  const zone = file.timestampDisplay?.timeZone;
  const unconverted = (
    file.timestampUnconvertedFields ?? file.timestampDisplay?.unconvertedFields
  )?.includes('modified');
  const display = unconverted ? file.modifiedAt : (file.displayModifiedAt ?? file.modifiedAt);
  return {
    display: display || '未知',
    basis: unconverted
      ? '不适用（未转换）'
      : zone
        ? [timezoneLabel(zone), zone.configuration].filter(Boolean).join(' · ')
        : '未提供显示时区',
    reason: unconverted
      ? (file.timestampDisplay?.unconvertedReason ?? '无已知 UTC 偏移；保留原值')
      : '',
    unconverted,
  };
}

export function modifiedSourceLabel(file: FileRecord): string {
  if (file.modifiedAtSource === 'ntfs-directory-index') return 'NTFS 目录索引（$FILE_NAME）';
  if (file.modifiedAtSource === 'ntfs-mft-file-name') return 'NTFS MFT 记录（$FILE_NAME）';
  return '—';
}
