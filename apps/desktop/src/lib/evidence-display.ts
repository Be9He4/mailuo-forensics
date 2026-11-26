import type { EvidenceInfo, FileRecord } from '@contracts';

/** A native FileRecord's path is its node ID, not a display path. */
export function knownNodeNames(files: readonly FileRecord[], selected?: FileRecord | null) {
  const names = new Map<string, string>();
  for (const file of files) {
    if (file.native && file.name) names.set(file.path, file.name);
  }
  if (selected?.native && selected.name) names.set(selected.path, selected.name);
  return names;
}

export function findVolumePartition(info: EvidenceInfo, volumeKey: string) {
  return info.partitions.find(({ id }) => volumeKey === `part:${id}`);
}

/** The browsing node exposes an inode where available, not the index's volId or MetaAddr pair. */
export function nodeInode(file?: FileRecord | null) {
  const raw = file?.native ? file.raw : null;
  if (!raw || typeof raw !== 'object' || !('inode' in raw)) return undefined;
  const { inode } = raw;
  if (typeof inode === 'string' && /^\d+$/.test(inode)) return inode;
  if (typeof inode === 'number' && Number.isSafeInteger(inode) && inode >= 0) return String(inode);
}
