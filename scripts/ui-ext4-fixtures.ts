import { execFileSync } from 'node:child_process';
import { mkdir, truncate, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { copyPrebuiltExt4 } from './prebuilt-ext4';

async function makeImage(image: string, tree: string) {
  await writeFile(image, '');
  await truncate(image, 8 * 1024 * 1024);
  execFileSync('mkfs.ext4', ['-q', '-F', '-d', tree, image]);
}

export async function makeU1Image(image: string, tree: string) {
  // This tree is also registered as directory evidence by the UI smoke.
  await mkdir(tree, { recursive: true });
  await writeFile(join(tree, 'sample.txt'), 'U1 · 合成检材\n');
  if (await copyPrebuiltExt4('ui-u1', image)) return;
  await makeImage(image, tree);
}

export async function makeU2Image(image: string, tree: string) {
  if (await copyPrebuiltExt4('ui-u2', image)) return;
  await mkdir(tree, { recursive: true });
  await writeFile(join(tree, 'sample.txt'), 'Synthetic U2 evidence\n');
  await mkdir(join(tree, 'nested'));
  await makeImage(image, tree);
}

export async function makeU3Image(image: string, tree: string) {
  if (await copyPrebuiltExt4('ui-u3', image)) return;
  await mkdir(tree, { recursive: true });
  for (let index = 0; index < 32; index++) {
    await writeFile(
      join(tree, `entry-${String(index).padStart(2, '0')}.txt`),
      'Synthetic U3 evidence\n',
    );
  }
  await makeImage(image, tree);
}

export async function makeU4Image(image: string, tree: string) {
  // This tree is also registered as directory evidence by the UI smoke.
  await mkdir(tree, { recursive: true });
  for (let index = 0; index < 32; index++) {
    await writeFile(
      join(tree, `entry-${String(index).padStart(2, '0')}.txt`),
      `Synthetic U4 evidence ${index}\n`,
    );
  }
  const fixtureMtime = new Date('2024-01-01T00:00:00Z');
  await utimes(join(tree, 'entry-00.txt'), fixtureMtime, fixtureMtime);
  await writeFile(join(tree, 'sample.sqlite'), 'fixture; schema not read');
  await writeFile(join(tree, 'sample.tsv'), 'U4\ttsv\n');
  await mkdir(join(tree, 'nested', 'deep'), { recursive: true });
  await writeFile(join(tree, 'nested', 'deep', 'leaf.txt'), 'synthetic leaf');
  if (await copyPrebuiltExt4('ui-u4', image)) return;
  await makeImage(image, tree);
}
