/** Real fixed-baseline CLI verification, using known synthetic evidence. No protocol peer. */
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { LovelyCarveSession } from '@adapters/lovelycarve';

const executable =
  process.env.MAILUO_LC_CLI ??
  resolve(
    'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli' +
      (process.platform === 'win32' ? '.exe' : ''),
  );
const root = await mkdtemp(join(tmpdir(), 'mailuo-native-'));
const source = join(root, 'evidence');
await mkdir(source);
const known = Buffer.from('MAILUO_NATIVE_ORACLE\n电子证据字节核对\n');
await writeFile(join(source, 'known.txt'), known);
const session = new LovelyCarveSession(executable, { timeoutMs: 60_000 });
try {
  const descriptor = await session.request('system get');
  const opened = (await session.request('images open', { path: source })) as { id: string };
  assert.equal(typeof opened.id, 'string');
  type Node = { id: string; name: string; kind: string };
  let found: Node | undefined;
  const queue = [{ parentId: '', depth: 0 }];
  let directories = 0;
  while (queue.length && !found && directories < 10) {
    const current = queue.shift()!;
    directories++;
    const page = (await session.request('files list', {
      imageId: opened.id,
      parentId: current.parentId,
      pageSize: 100,
    })) as { items: Node[] };
    assert(Array.isArray(page.items), 'CLI directory reply must expose actual items');
    found = page.items.find((item) => item.name === 'known.txt');
    if (current.depth < 3)
      for (const item of page.items)
        if (item.kind === 'dir') queue.push({ parentId: item.id, depth: current.depth + 1 });
  }
  assert(found, 'Known synthetic file must be found in native directory enumeration');
  const bytes = (await session.request('files read', {
    imageId: opened.id,
    nodeId: found.id,
    offset: 3,
    length: 13,
  })) as { encoding: string; data: string };
  assert.equal(bytes.encoding, 'hex');
  assert.equal(bytes.data, known.subarray(3, 16).toString('hex'));
  console.log(
    JSON.stringify({
      passed: true,
      checks: [
        'native system handshake',
        'open real logical evidence',
        'enumerate actual directory',
        'byte-accurate range read',
      ],
      descriptor,
    }),
  );
} finally {
  await session.close();
  await rm(root, { recursive: true, force: true });
}
