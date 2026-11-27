import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, open, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { copyPrebuiltExt4 } from './prebuilt-ext4';

export const searchMarker = 'mailuo-e1-unique';
export async function makeExportFixture(label: string, nearMissMiB = 24) {
  await mkdir('.work', { recursive: true });
  const root = await mkdtemp(resolve('.work', `lc11-lc13-lc14-${label}-`));
  const [source, files, workspace, direct, output] = [
    'source',
    'fixture-files',
    'workspace',
    'direct',
    'output',
  ].map((name) => join(root, name));
  await Promise.all([source, workspace, direct, output].map((dir) => mkdir(dir)));
  const image = join(source, 'sample.img');
  await makeExportImage(image, files);
  const scanImage = join(source, 'scan.raw');
  const scanFd = await open(scanImage, 'wx');
  try {
    const png = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000080000000808020000004b6d29dc0000001249444154789c63f8cfc0801561171db4120028ff3fc16eecdf610000000049454e44ae426082',
      'hex',
    );
    // Repeated PNG signatures with a deliberately bad ancillary-chunk CRC make
    // the real scanner validate near misses long enough for an interactive pause.
    const block = Buffer.alloc(1024 * 1024);
    for (let offset = 0; offset < block.length; offset += 512) {
      png.copy(block, offset, 0, 8);
      block.writeUInt32BE(512 * 1024, offset + 8);
      block.write('tEXt', offset + 12);
    }
    for (let i = 0; i < nearMissMiB; i++) await scanFd.write(block);
    await scanFd.truncate((nearMissMiB + 8) * 1024 * 1024);
    await scanFd.write(png, 0, png.length, 512 * 10);
    for (let i = 0; i < 50; i++)
      await scanFd.write(png, 0, png.length, (nearMissMiB + 1) * 1024 * 1024 + 512 * i);
  } finally {
    await scanFd.close();
  }
  return { root, image, scanImage, source, workspace, direct, output };
}

export async function makeExportImage(image: string, files: string) {
  if (await copyPrebuiltExt4('lc11-lc13-lc14', image)) return;
  await mkdir(files);
  await writeFile(
    join(files, 'messages.txt'),
    `${searchMarker}\nAnother line with ${searchMarker}\n`,
  );
  await writeFile(
    join(files, 'picture.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2WsAAAAASUVORK5CYII=',
      'base64',
    ),
  );
  const fd = await open(image, 'wx');
  try {
    await fd.truncate(128 * 1024 * 1024);
  } finally {
    await fd.close();
  }
  execFileSync('mkfs.ext4', ['-q', '-F', '-L', 'e1fixture', '-d', files, image]);
}
