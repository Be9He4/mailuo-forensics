import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { EvidenceRecord } from '@contracts';
import type { DirectoryOutputPort } from '@domain/ports';
import { BatchOutputAdapter } from './batch-output';
import { checkedOutputPath } from './output-path';

export class DirectoryOutputAdapter extends BatchOutputAdapter implements DirectoryOutputPort {
  child(root: string, name: string, used: Set<string>) {
    let safe =
      Array.from(name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_'))
        .slice(0, 100)
        .join('')
        .replace(/[. ]+$/g, '') || 'item';
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(safe)) safe = '_' + safe;
    let candidate = safe;
    for (let index = 2; used.has(candidate.toLowerCase()); index++) candidate = `${safe}~${index}`;
    used.add(candidate.toLowerCase());
    return join(root, candidate);
  }
  async directory(path: string, sources: EvidenceRecord[]) {
    await mkdir(await checkedOutputPath(path, sources));
  }
}
