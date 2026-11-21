import type { NativeSource } from './index';
export type RichPreviewInfo = {
  id: string;
  caseId: string;
  evidenceId: string;
  name: string;
  size: string;
  source: NativeSource;
  sourceModifiedAt: string;
  sha256: string;
  readBasis: 'verified-preview-copy';
};
