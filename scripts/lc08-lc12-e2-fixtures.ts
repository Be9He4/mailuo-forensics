import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, truncate, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fixturePython } from './fixture-python';

export const asciiMarker = 'E2 printable marker';
export const utf16Marker = '鑑識時間線';
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ7sAAAAASUVORK5CYII=';

export async function makeE2Fixtures(label: string) {
  await mkdir('.work', { recursive: true });
  const root = await mkdtemp(resolve('.work', `lc08-lc12-e2-${label}-`));
  const sources = join(root, 'sources');
  const output = join(root, 'output');
  const direct = join(root, 'direct');
  const workspace = join(root, 'workspace');
  const tree = join(root, 'tree');
  await Promise.all(
    [
      sources,
      output,
      workspace,
      direct,
      join(tree, 'sample/inner/deep'),
      join(tree, 'sample/empty'),
    ].map((path) => mkdir(path, { recursive: true })),
  );
  await writeFile(
    join(tree, 'sample/a.txt'),
    Buffer.concat([Buffer.alloc(6, 10), Buffer.from(asciiMarker), Buffer.alloc(4, 10)]),
  );
  await writeFile(
    join(tree, 'sample/inner/data.json'),
    JSON.stringify({ evidence: 'synthetic', values: [1, 2, 3] }),
  );
  await writeFile(join(tree, 'sample/inner/deep/pixel.png'), Buffer.from(png, 'base64'));
  await writeFile(
    join(tree, 'sample/inner/wide.bin'),
    Buffer.concat([Buffer.alloc(8), Buffer.from(utf16Marker, 'utf16le'), Buffer.alloc(4)]),
  );
  const ext4 = join(sources, 'browse.ext4');
  const ntfs = join(sources, 'timeline.ntfs');
  await writeFile(ext4, '');
  await truncate(ext4, 16 * 1024 * 1024);
  execFileSync(process.platform === 'win32' ? 'mkfs.ext4' : '/usr/sbin/mkfs.ext4', [
    '-q',
    '-F',
    '-b',
    '1024',
    '-d',
    tree,
    ext4,
  ]);
  execFileSync(fixturePython(), [resolve('scripts/make-lc08-lc12-e2-ntfs.py'), ntfs], {
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
  const ntfsFile = 'file-with-12345';
  const ntfsOrigin = 'synthetic testfs1 derivative with resident E2LOG payload';
  return { root, sources, output, workspace, direct, ext4, ntfs, ntfsOrigin, ntfsFile };
}
