import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, truncate, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fixturePython } from './fixture-python';
import { sha256 } from './lc08-lc12-fixtures';
import { copyPrebuiltExt4 } from './prebuilt-ext4';

export const chineseText =
  '电子证据检材检查，原始内容保持不变。\n中华人民共和国中文编码测试。\n'.repeat(5);
export const containerId = 'a'.repeat(64);
export const dockerRoot = `host-docker:${containerId}:`;
const iosPlain = resolve(
  'third-party/LovelyCarve/src-tauri/vendor/ios-backup/tests/data/plain-backup',
);

async function write(root: string, path: string, value: string | Buffer) {
  const parts = path.split('/');
  const base = join(root, ...parts.slice(0, -1));
  await mkdir(base, { recursive: true });
  await writeFile(join(base, parts.at(-1)!), value);
}
async function ext4(path: string, tree: string) {
  await writeFile(path, '');
  await truncate(path, 8 * 1024 * 1024);
  execFileSync('mkfs.ext4', ['-q', '-F', '-b', '1024', '-d', tree, path]);
}
export async function makeInspectFixtures(mode: 'native' | 'desktop') {
  await mkdir('.work', { recursive: true });
  const root = await mkdtemp(resolve('.work', `lc-inspect-e4-${mode}-`));
  const source = join(root, 'sources'),
    workspace = join(root, 'workspace'),
    direct = join(root, 'direct');
  await Promise.all([source, workspace, direct].map((path) => mkdir(path)));
  const image = join(source, 'inspect.ext4');
  await makeInspectImage(image, join(root, 'tree'));
  const ios = join(source, 'ios-plain');
  await cp(iosPlain, ios, { recursive: true });
  const docker = join(source, 'docker-host.ext4');
  await makeDockerImage(docker, join(root, 'docker-tree'));
  return { root, source, workspace, direct, image, ios, docker };
}
export async function makeInspectImage(image: string, tree: string) {
  if (await copyPrebuiltExt4('lc-inspect-e4', image)) return;
  await write(
    tree,
    'gbk.txt',
    process.platform === 'win32'
      ? execFileSync(
          fixturePython(),
          [
            '-c',
            "import sys; sys.stdout.buffer.write(sys.stdin.buffer.read().decode('utf-8').encode('gbk'))",
          ],
          { input: chineseText },
        )
      : execFileSync('iconv', ['-f', 'UTF-8', '-t', 'GBK'], { input: chineseText }),
  );
  await write(
    tree,
    'utf16le.txt',
    Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(chineseText, 'utf16le')]),
  );
  await write(tree, 'nested/deeper/marker.txt', 'E4 nested fixture\n');
  await write(
    tree,
    'pixel.png',
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ7sAAAAASUVORK5CYII=',
      'base64',
    ),
  );
  await ext4(image, tree);
}

export async function makeDockerImage(docker: string, dockerTree: string) {
  if (await copyPrebuiltExt4('lc-inspect-e4', docker)) return;
  const d = 'var/lib/docker';
  await write(
    dockerTree,
    `${d}/containers/${containerId}/config.v2.json`,
    JSON.stringify({ Name: '/e4-synthetic', Config: { Image: 'synthetic:1' } }),
  );
  await write(
    dockerTree,
    `${d}/image/overlay2/layerdb/mounts/${containerId}/mount-id`,
    'e4-overlay\n',
  );
  await write(dockerTree, `${d}/overlay2/e4-overlay/diff/etc/release.txt`, 'synthetic overlay\n');
  await ext4(docker, dockerTree);
}
export async function inspectSourceHashes(source: string) {
  const result: Record<string, string> = {};
  async function walk(relative: string) {
    const entries = await readdir(join(source, relative), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(relative, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) result[path] = await sha256(join(source, path));
      else throw new Error(`Unexpected fixture type: ${path}`);
    }
  }
  await walk('');
  return result;
}
