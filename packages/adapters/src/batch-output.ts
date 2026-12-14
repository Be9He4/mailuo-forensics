import { createHash } from 'node:crypto';
import { invariant } from '@domain/errors';
import type { ExportSection } from '@contracts';
import { verifiedStreamOutput } from './stream-output';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EvidenceRecord } from '@contracts';
import type { BatchOutputPort } from '@domain/ports';
import { checkedOutputPath } from './output-path';

type Sections = Partial<Record<ExportSection, Iterable<unknown>>>;
// Keep the existing directory (result.items) and selection (items) layouts.
export function* manifestBlocks(value: unknown, sections?: Sections) {
  if (!sections) {
    yield JSON.stringify(value, null, 2);
    return;
  }
  const root = value as Record<string, unknown>;
  const nested = !!root.result;
  if (nested) {
    const { result: _result, ...header } = root;
    yield JSON.stringify(header).slice(0, -1) + ',"result":';
  }
  const {
    items: _items,
    directories: _dirs,
    issues: _issues,
    ...summary
  } = (nested ? root.result : root) as Record<string, unknown>;
  yield JSON.stringify(summary).slice(0, -1);
  for (const [key, rows] of Object.entries(sections)) {
    yield ',' + JSON.stringify(key) + ':[';
    let first = true;
    for (const row of rows) {
      yield (first ? '' : ',') + JSON.stringify(row);
      first = false;
    }
    yield ']';
  }
  yield nested ? '}}' : '}';
}

export class BatchOutputAdapter implements BatchOutputPort {
  async prepare(parent: string, batchId: string, sources: EvidenceRecord[]) {
    const path = await checkedOutputPath(join(parent, `mailuo-export-${batchId}`), sources);
    await mkdir(path);
    return path;
  }
  destination(root: string, index: number, name: string) {
    const safe =
      // oxlint-disable-next-line no-control-regex -- Match the exact forbidden control-byte range.
      Array.from(name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_'))
        .slice(0, 100)
        .join('')
        .replace(/[. ]+$/g, '') || 'file';
    return join(root, `${String(index + 1).padStart(6, '0')}_${safe}`);
  }
  async manifest(root: string, value: unknown, sources: EvidenceRecord[], sections?: Sections) {
    const target = join(root, 'manifest.json');
    const path = await checkedOutputPath(target, sources);
    const expected = createHash('sha256'),
      actual = createHash('sha256');
    let length = 0n;
    function* content() {
      let pending = '';
      for (const block of manifestBlocks(value, sections)) {
        pending += block;
        if (pending.length >= 65536) {
          yield Buffer.from(pending);
          pending = '';
        }
      }
      if (pending) yield Buffer.from(pending);
    }
    function* write() {
      for (const block of content()) {
        expected.update(block);
        length += BigInt(block.length);
        yield block;
      }
    }
    await verifiedStreamOutput(
      path,
      async (staged) => {
        await writeFile(staged, write(), { flag: 'wx' });
        return String(length);
      },
      async () => {
        invariant(
          (await checkedOutputPath(target, sources)) === path,
          'UNSAFE_PATH',
          '清单目标目录已改变',
        );
      },
      () => new Date().toISOString(),
      {
        chunk: (bytes) => actual.update(bytes),
        finish: () =>
          invariant(
            expected.digest('hex') === actual.digest('hex'),
            'OUTPUT_VERIFICATION',
            '清单读回不一致',
          ),
      },
    );
    return path;
  }
}
