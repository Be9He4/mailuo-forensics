import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, truncate, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ7sAAAAASUVORK5CYII=',
  'base64',
);
export async function makeE3Fixtures(mode: 'native' | 'desktop') {
  await mkdir('.work', { recursive: true });
  const root = await mkdtemp(resolve('.work', `lc08-lc14-e3-${mode}-`));
  const sources = join(root, 'sources'),
    workspace = join(root, 'workspace');
  const tree = join(root, 'tree'),
    direct = join(root, 'direct');
  await Promise.all([sources, workspace, tree, direct].map((path) => mkdir(path)));
  await writeFile(join(tree, 'pixel.png'), pixel);
  await writeFile(join(tree, 'note.txt'), 'E3 · synthetic file facts\n');
  const image = join(sources, 'facts.ext4');
  await writeFile(image, '');
  await truncate(image, 8 * 1024 * 1024);
  execFileSync('mkfs.ext4', ['-q', '-F', '-b', '1024', '-d', tree, image]);
  const other = join(sources, 'other.ext4');
  if (mode === 'desktop') await copyFile(image, other);
  return { root, workspace, direct, sources, image, other };
}
