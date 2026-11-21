import { mkdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { syntheticReport } from './report-fixture';
export const digest = (value: Uint8Array | string) =>
  createHash('sha256').update(value).digest('hex');
/** Controlled package, generated without collecting or reading host data. */
export async function makeBundle(
  root: string,
  options: { legacy?: boolean; count?: number; warnings?: string[] } = {},
) {
  const files = new Map<string, Buffer>();
  files.set('report.json', Buffer.from('\uFEFF' + JSON.stringify(syntheticReport(), null, 2)));
  if (!options.legacy)
    files.set(
      'export_warnings.json',
      Buffer.from(JSON.stringify({ warnings: options.warnings ?? [] })),
    );
  files.set('evidence/中文 空格.txt', Buffer.from('SYNTHETIC ATTACHMENT\n中文原始字节'));
  files.set('evidence/empty.bin', Buffer.alloc(0));
  for (let n = 0; n < (options.count ?? 0); n++)
    files.set(`csv/row-${n}.csv`, Buffer.from(`synthetic,${n}\r\n`));
  for (const [name, bytes] of files) {
    const path = join(root, ...name.split('/'));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }
  const manifest =
    '\uFEFFLovelyWinInspect 证据清单\r\n主机: SYNTHETIC-081\r\n导出时间: 2026-10-28 01:00:00\r\n\r\n文件\t大小\tSHA256\r\n' +
    [...files]
      .map(([name, b]) => `${name.replaceAll('/', '\\')}\t${b.length}\t${digest(b)}`)
      .join('\r\n') +
    '\r\n';
  await writeFile(join(root, 'manifest_sha256.txt'), manifest);
  files.set('manifest_sha256.txt', Buffer.from(manifest));
  return files;
}
