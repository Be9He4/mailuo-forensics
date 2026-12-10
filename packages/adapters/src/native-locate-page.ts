import type { FilePage, FileRecord } from '@contracts';
import { invariant } from '@domain/errors';

const hex = (s: string) => Buffer.from(s).toString('hex');
const keyset = (name: string, id: string) => hex(name) + ':' + hex(id);

/** Fixed CLI indexes and live directories order by (name,id). Confirm their
 * cursor format before seeking; remote-volume plugins can own opaque cursors. */
export async function locateFilePage(
  file: Pick<FileRecord, 'path' | 'name'>,
  read: (page: number, cursor: string | null) => Promise<FilePage>,
) {
  let cursor: string | null = null;
  const cursors: (string | null)[] = [null];
  const seen = new Set<string>();
  for (;;) {
    const page = await read(cursors.length - 1, cursor);
    if (page.items.some((x) => x.path === file.path)) return { page, cursors };
    const next = page.nextCursor;
    invariant(
      next && !seen.has(next),
      'HIT_CHANGED',
      next ? '目录游标重复，无法定位命中' : '当前目录中找不到命中文件',
    );
    seen.add(next);
    const last = page.items.at(-1);
    if (cursor === null && last && next === keyset(last.name, last.path)) {
      // A strict prefix sorts before the target ID even among equal names.
      cursor = keyset(file.name, Array.from(file.path).slice(0, -1).join(''));
      cursors[0] = cursor;
    } else {
      cursor = next;
      cursors.push(next);
    }
  }
}
