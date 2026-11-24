import type { RecoveryHistoryRow, RecoveryScan } from '@contracts';

export type ScanView = Pick<RecoveryScan, 'scanId' | 'mode' | 'partition' | 'warnings'>;

export function historyScanView(row: RecoveryHistoryRow, cached?: ScanView): ScanView {
  return cached?.scanId === row.scanId
    ? cached
    : {
        scanId: row.scanId,
        mode: row.signatures ? 'signature' : 'ntfs',
        warnings: row.truncated ? ['扫描结果达到引擎上限，列表不完整'] : [],
      };
}

export function recoveryPreviewTooLarge(scan: ScanView, size: string) {
  return scan.mode === 'ntfs' && BigInt(size) > 1048576n;
}
