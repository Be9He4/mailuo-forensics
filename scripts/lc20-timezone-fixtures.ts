import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { syntheticFat12 } from './synthetic-fat12';

export async function makeTimezoneFixtures(label: string) {
  const work = resolve('.work');
  await mkdir(work, { recursive: true });
  const root = await mkdtemp(join(work, `lc20-${label}-`));
  const workspace = join(root, 'workspace');
  const sources = join(root, 'sources');
  const detected = join(sources, 'linux-tzif');
  const conflict = join(sources, 'linux-conflict');
  const text = join(sources, 'linux-text');
  const unknown = join(sources, 'unknown');
  const fat = join(sources, 'fat12.img');
  for (const dir of [detected, conflict, text, unknown]) {
    await mkdir(join(dir, 'etc'), { recursive: true });
    await writeFile(join(dir, 'winter.txt'), 'synthetic winter\n');
    await writeFile(join(dir, 'summer.txt'), 'synthetic summer\n');
    execFileSync('python3', [
      '-c',
      'import os,sys; n=int(sys.argv[2]); os.utime(sys.argv[1], ns=(n,n))',
      join(dir, 'winter.txt'),
      '1704067200123456789',
    ]);
    execFileSync('python3', [
      '-c',
      'import os,sys; n=int(sys.argv[2]); os.utime(sys.argv[1], ns=(n,n))',
      join(dir, 'summer.txt'),
      '1719792000123456789',
    ]);
  }
  await copyFile('/usr/share/zoneinfo/America/New_York', join(detected, 'etc/localtime'));
  // The fixed engine prefers a valid TZif over text; text conflict is tested separately.
  await writeFile(join(detected, 'etc/timezone'), 'Asia/Shanghai\n');
  await writeFile(join(text, 'etc/timezone'), 'Asia/Shanghai\n');
  await writeFile(join(conflict, 'etc/timezone'), 'Asia/Shanghai\n');
  await writeFile(join(conflict, 'etc/TZ'), 'America/New_York\n');
  const image = syntheticFat12([Buffer.from('fat local wall clock')]);
  const entry = (2048 + 19) * 512;
  image.writeUInt16LE((13 << 11) | (14 << 5) | 8, entry + 22);
  image.writeUInt16LE(((2024 - 1980) << 9) | (1 << 5) | 2, entry + 24);
  await writeFile(fat, image);
  return { root, workspace, sources, detected, conflict, text, unknown, fat };
}
