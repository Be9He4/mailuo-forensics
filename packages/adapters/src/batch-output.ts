import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EvidenceRecord } from '@contracts';
import type { BatchOutputPort } from '@domain/ports';
import { checkedOutputPath } from './output-path';

export class BatchOutputAdapter implements BatchOutputPort {
  async prepare(parent: string, batchId: string, sources: EvidenceRecord[]) {
    const path = await checkedOutputPath(join(parent, `mailuo-export-${batchId}`), sources);
    await mkdir(path);
    return path;
  }
  destination(root: string, index: number, name: string) {
    const safe =
      Array.from(name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_'))
        .slice(0, 100)
        .join('')
        .replace(/[. ]+$/g, '') || 'file';
    return join(root, `${String(index + 1).padStart(6, '0')}_${safe}`);
  }
  async manifest(root: string, value: unknown, sources: EvidenceRecord[]) {
    const path = await checkedOutputPath(join(root, 'manifest.json'), sources);
    await writeFile(path, JSON.stringify(value, null, 2), { encoding: 'utf8', flag: 'wx' });
    return path;
  }
}
