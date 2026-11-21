import type { SourceFingerprint } from '@contracts';

export function fingerprintKey(value: SourceFingerprint): string {
  return JSON.stringify([
    value.path,
    value.kind,
    value.device,
    value.fileId,
    value.size,
    value.mtimeNs,
  ]);
}
