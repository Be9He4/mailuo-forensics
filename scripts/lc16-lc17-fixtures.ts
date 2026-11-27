import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import { access, cp, mkdir, mkdtemp, truncate, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fixturePython } from './fixture-python';
import { copyPrebuiltExt4 } from './prebuilt-ext4';

export const linuxinfoId = 'org.lovelycarve.linuxinfo';
export const linuxAnalyzer = `${linuxinfoId}/linuxbaseinfo`;
export const sampleUsers = ['mailuo_alice', 'mailuo_bob', 'mailuo_cara'];
export const product = 'Mailuo Synthetic Linux';
const contents: Record<string, string> = {
  'etc/os-release': `NAME="${product}"\nPRETTY_NAME="${product} 17"\nID=ubuntu\nVERSION="17"\nVERSION_ID="17"\n`,
  'etc/issue': `${product} 17\n`,
  'etc/hostname': 'mailuo-synthetic\n',
  'etc/passwd':
    'root:x:0:0:root:/root:/bin/bash\n' +
    sampleUsers
      .map((u, i) => `${u}:x:${1001 + i}:1000:Sample ${i + 1}:/home/${u}:/bin/bash\n`)
      .join(''),
  'etc/group': `root:x:0:\nmailuo:x:1000:${sampleUsers.join(',')}\n`,
  'etc/fstab': 'LABEL=lc17fs / ext4 defaults 0 1\nLABEL=lc17fs /data ext4 defaults 0 2\n',
  'etc/hosts': '127.0.0.1 localhost\n192.0.2.17 mailuo-synthetic\n',
  'etc/timezone': 'Etc/UTC\n',
  'var/log/auth.log':
    'Nov 21 10:11:12 mailuo-synthetic sshd[123]: Accepted publickey for mailuo_alice from 192.0.2.18 port 4321 ssh2\n',
  'bin/bash': '# Synthetic fixture marker, not executable\n',
};

export async function makePluginFixture(label: string) {
  await mkdir('.work', { recursive: true });
  const root = await mkdtemp(resolve('.work', `lc16-lc17-${label}-`));
  const image = join(root, 'synthetic-linux.img');
  const prebuilt = await copyPrebuiltExt4('lc16-lc17', image);
  const upstream = resolve('third-party/LovelyCarve/plugins');
  const target = resolve('.work/lc-plugin-target');
  execFileSync(
    'cargo',
    ['build', '--locked', '--manifest-path', join(upstream, 'Cargo.toml'), '--target-dir', target],
    {
      stdio: 'inherit',
    },
  );
  const windows = process.platform === 'win32';
  const host = join(target, 'debug', windows ? 'lc-plugin-host.exe' : 'lc-plugin-host');
  const libraryName = windows ? 'linuxinfo.dll' : 'liblinuxinfo.so';
  await access(host, constants.X_OK);
  const pkg = join(root, 'package');
  await mkdir(pkg);
  const library = join(pkg, libraryName);
  await cp(join(target, 'debug', libraryName), library);
  await cp(join(upstream, 'linuxinfo/plugin.toml'), join(pkg, 'plugin.toml'));
  await cp(join(upstream, 'linuxinfo/locales'), join(pkg, 'locales'), { recursive: true });
  await writeFile(
    join(pkg, 'schema.json'),
    execFileSync(host, ['--describe', '--library', library]),
  );
  const archive = join(root, 'linuxinfo.lcpkg');
  execFileSync(
    fixturePython(),
    ['-m', 'zipfile', '-c', archive, 'plugin.toml', 'schema.json', 'locales', libraryName],
    { cwd: pkg },
  );
  const broken = join(root, 'broken.lcpkg');
  await writeFile(broken, 'not a ZIP archive\n');
  if (!prebuilt) await generatePluginImage(image, join(root, 'files'));
  const direct = join(root, 'direct');
  await mkdir(direct);
  const discovery = join(root, 'discovery');
  await mkdir(join(discovery, 'rejected'), { recursive: true });
  await writeFile(join(discovery, 'rejected/plugin.toml'), '[invalid\n');
  return {
    root,
    image,
    archive,
    broken,
    host,
    direct,
    discovery,
    workspace: join(root, 'workspace'),
  };
}

export async function generatePluginImage(image: string, files: string) {
  for (const [name, value] of Object.entries(contents)) {
    await mkdir(join(files, name, '..'), { recursive: true });
    await writeFile(join(files, name), value);
  }
  await writeFile(image, '');
  await truncate(image, 32 * 1024 * 1024);
  execFileSync(process.platform === 'win32' ? 'mkfs.ext4' : '/usr/sbin/mkfs.ext4', [
    '-q',
    '-F',
    '-L',
    'lc17fs',
    '-d',
    files,
    image,
  ]);
}
