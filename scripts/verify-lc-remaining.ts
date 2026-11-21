/** Differential checks for previously untraced fixed CLI entries, using only owned fixtures. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { version as systemVersion } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { syntheticFat12 } from './synthetic-fat12';

const binary = 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe';
const pinFile = 'artifacts/csv-0.10.0-baseline-hashes.json';
const catalog = 'third-party/LovelyCarve/src-tauri/src/cli/commands.toml';
const sha = (content: Buffer) => createHash('sha256').update(content).digest('hex');
const hashFile = async (path: string) => sha(await readFile(path));
const pinned = JSON.parse((await readFile(pinFile, 'utf8')).replace(/^\uFEFF/, '')) as {
  Path: string;
  Hash: string;
}[];
const cliSha = await hashFile(binary);
assert.equal(cliSha, pinned.find((row) => row.Path === resolve(binary))?.Hash.toLowerCase());
const root = await mkdtemp(resolve('.work/lc-remaining-'));
const source = join(root, 'source');
const nested = join(source, 'nested');
await mkdir(nested, { recursive: true });
await mkdir(join(source, 'empty'));
const known = Buffer.from('LC-ORACLE-ASCII\r\n');
const diskBytes = syntheticFat12([Buffer.from('LC-ORACLE-FAT12')]);
const text = join(nested, 'readme.txt');
const disk = join(source, 'disk.img');
await writeFile(text, known);
await writeFile(disk, diskBytes);
const files = [text, disk];
const sourceTimes = () =>
  Promise.all(files.map(async (file) => (await stat(file, { bigint: true })).mtimeNs));
const before = await sourceTimes();
const session = new LovelyCarveSession(resolve(binary), { cwd: root, timeoutMs: 20_000 });
const cli = (command: string, args: Record<string, unknown> = {}) =>
  session.request(command, args) as Promise<any>;
const results: { command: string; scope: string; outcome: 'matched' | 'rejected' }[] = [];
async function check(
  command: string,
  scope: string,
  args: Record<string, unknown>,
  compare: (body: any) => void | Promise<void>,
) {
  await compare(await cli(command, args));
  results.push({ command, scope, outcome: 'matched' });
}

try {
  const folder = await cli('images open', { path: source });
  const imageId = folder.id;
  const parentId = (await cli('files list', { imageId, parentId: '' })).items[0].id;
  const children = (await cli('files list', { imageId, parentId })).items;
  const sub = children.find((row: any) => row.name === 'nested').id;
  const empty = children.find((row: any) => row.name === 'empty').id;
  const nodeId = (await cli('files list', { imageId, parentId: sub })).items[0].id;
  const file = { imageId, nodeId };
  await check('images get', '合成目录的加载身份与字节数', { imageId }, (r) => {
    assert.equal(r.id, imageId);
    assert.equal(r.sourceFormat, 'folder');
    assert.equal(r.sizeBytes, known.length + diskBytes.length);
  });
  await assert.rejects(cli('images get', { imageId: 'missing' }));
  await check('images list', '只列出当前会话已加载的合成目录', {}, (r) => {
    assert.deepEqual(
      r.map((entry: any) => entry.id),
      [imageId],
    );
  });
  // A caseless volume snapshot is built asynchronously on open. Wait for coverage before testing counts.
  const countArgs = { imageId, parentIds: [sub, empty, 'missing'] };
  for (let attempt = 0; ; attempt++) {
    const counts = await cli('files children count', countArgs);
    if (Object.hasOwn(counts, sub) && Object.hasOwn(counts, empty)) break;
    assert(attempt < 100, 'The caseless directory snapshot did not cover the fixture');
    await delay(20);
  }
  await check(
    'files children count',
    '两个已覆盖目录的子项计数，含零与未知ID省略',
    countArgs,
    (r) => assert.deepEqual(r, { [sub]: 1, [empty]: 0 }),
  );
  await check(
    'files empty-dirs list',
    '空子树与非空子树分列',
    { imageId, parentIds: [sub, empty] },
    (r) => assert.deepEqual(r, { [sub]: false, [empty]: true }),
  );
  await check(
    'files flat list',
    '递归筛选、限定一行及总数',
    { imageId, parentId, allowAllFiles: true, keyword: 'readme', limit: 1 },
    (r) => {
      assert.equal(r.total, 1);
      assert.equal(r.truncated, false);
      assert.deepEqual(
        r.items.map((item: any) => item.node.id),
        [nodeId],
      );
    },
  );
  await assert.rejects(cli('files flat list', { imageId, parentId, allowAllFiles: false }));
  await check(
    'files extensions count',
    '扩展名与总数对应完整合成目录',
    { imageId, parentId },
    (r) => assert.deepEqual(r, { counts: { img: 1, txt: 1 }, total: 2 }),
  );
  await check(
    'files stats get',
    '文件、子目录及字节统计',
    { imageId, nodeId: parentId, pathHint: 'synthetic' },
    (r) =>
      assert.deepEqual(
        [r.fileCount, r.dirCount, r.totalBytes],
        [2, 2, known.length + diskBytes.length],
      ),
  );
  await check(
    'files tree list',
    '实际节点树和小上限截断',
    { imageId, nodeId: parentId, depth: 3, limit: 15 },
    async (r) => {
      assert.deepEqual(r.items.map((item: any) => item.node.name).sort(), [
        'disk.img',
        'empty',
        'nested',
        'readme.txt',
      ]);
      assert.equal(r.truncated, false);
      const limited = await cli('files tree list', {
        imageId,
        nodeId: parentId,
        depth: 3,
        limit: 1,
      });
      assert.equal(limited.items.length, 1);
      assert.equal(limited.truncated, true);
    },
  );
  await check('files text get', 'UTF-8文本及原始换行', file, (r) => {
    assert.equal(r.text, known.toString());
    assert.equal(r.encoding, 'UTF-8');
    assert.equal(r.hadErrors, false);
  });
  await check('files content get', '文件节点、字节数和起始魔数', file, (r) => {
    assert.equal(r.nodeId, nodeId);
    assert.equal(r.size, known.length);
    assert.equal(r.magicHex.replaceAll(' ', ''), known.subarray(0, 16).toString('hex'));
  });
  await check('files identify', '内容类型、文本标志与字节数', file, (r) => {
    assert.equal(r.mimeType, 'text/plain');
    assert.equal(r.isText, true);
    assert.equal(r.fileLen, known.length);
  });
  await check(
    'files strings list',
    'ASCII字符串、原始偏移和范围',
    { ...file, encoding: 'ascii' },
    (r) => {
      assert.deepEqual(r.strings, [
        { offset: 0, text: known.toString().trimEnd(), truncated: false },
      ]);
      assert.equal(r.bytesRead, known.length);
      assert.equal(r.truncated, false);
    },
  );
  await check(
    'files hash',
    '文件SHA-256及字节数与Node对照',
    { ...file, algos: ['sha256'] },
    (r) => {
      assert.equal(r.sha256, sha(known));
      assert.equal(r.bytesHashed, known.length);
      assert.equal(r.readFaultsDetected, false);
    },
  );
  await assert.rejects(cli('files ancestors list', file), { code: 'invalidInput' });
  results.push({
    command: 'files ancestors list',
    scope: '未打开案件时显式拒绝定位',
    outcome: 'rejected',
  });
  const destination = join(root, 'export.txt');
  await check('files export', '直接单文件导出字节对照', { ...file, destination }, async (r) => {
    assert.equal(r.bytesWritten, known.length);
    assert.deepEqual(await readFile(destination), known);
  });
  const directory = join(root, 'export-dir');
  await check(
    'files directories export',
    '直接目录树导出的文件数和字节',
    { imageId, nodeId: sub, destination: directory, mode: 'tree' },
    async (r) => {
      assert.deepEqual([r.fileCount, r.bytesWritten, r.cancelled], [1, known.length, false]);
      assert.deepEqual(await readFile(join(directory, 'readme.txt')), known);
    },
  );
  const raw = await cli('images open', { path: disk });
  const rawArgs = { imageId: raw.id };
  const partition = (await cli('files list', { ...rawArgs, parentId: 'part:0' })).items.find(
    (entry: any) => entry.name === 'KNOWN.TXT',
  );
  assert(partition);
  await check(
    'files lookup',
    'FAT12卷相对路径定位与浏览节点相同',
    { ...rawArgs, rootId: 'part:0', path: 'KNOWN.TXT' },
    (r) => {
      assert.equal(r.fileId, partition.id);
      assert.equal(r.volumeKey, 'part:0');
    },
  );
  await assert.rejects(cli('files lookup', { ...rawArgs, rootId: 'part:0', path: 'missing.txt' }), {
    code: 'notFound',
  });
  await check(
    'images hash',
    '严格RAW逻辑读取SHA-256与合成输入字节对照',
    { ...rawArgs, algorithms: ['sha256'] },
    (r) => {
      assert.equal(r.sha256, sha(diskBytes));
      assert.equal(r.readFaultsDetected, false);
    },
  );
  const rawOutput = join(root, 'logical.dd');
  await check(
    'images export',
    '合成RAW逻辑导出的全部字节',
    { ...rawArgs, destination: rawOutput },
    async (r) => {
      assert.equal(r.bytesWritten, diskBytes.length);
      assert.deepEqual(await readFile(rawOutput), diskBytes);
    },
  );
  await check('images bad-regions list', '合成正常RAW未登记读故障', rawArgs, (r) =>
    assert.deepEqual(r, { badRegions: [], syntheticBytes: 0, readFaultsDetected: false }),
  );
  await check('timezones get', '无检材时区配置时回退UTC并报告原因', rawArgs, (r) => {
    assert.equal(r.effective.zone, 'UTC');
    assert.equal(r.effective.source, 'fallback');
    assert(r.effective.warnings.length);
  });
  await check('cli search', 'SHA-256查询返回文件与检材哈希入口', { query: 'sha256' }, (r) => {
    assert(r.some((item: any) => item.command === 'lovelycarve-cli files hash'));
    assert(r.some((item: any) => item.command === 'lovelycarve-cli images hash'));
  });
  await check('docs list', '内置文档目录可定位CLI页面', {}, (r) =>
    assert(r.some((item: any) => item.page === 'CLI.md' && item.title)),
  );
  await check('docs get', 'CLI页面正文和不存在页面的错误', { page: 'CLI.md' }, async (r) => {
    assert.equal(r.page, 'CLI.md');
    assert(r.markdown.includes('lovelycarve-cli'));
    await assert.rejects(cli('docs get', { page: 'no-such-page.md' }));
  });
  await check('docs search', '内置文档检索命中CLI页面', { query: 'sha256' }, (r) =>
    assert(r.some((item: any) => item.page === 'CLI.md' && item.section)),
  );
  await check('tools', 'MCP定义包含文件哈希及其请求约束', {}, (r) => {
    const tool = r.tools.find((entry: any) => entry.name === 'lovelycarve_cli_files_hash');
    assert(tool?.inputSchema.properties.algos);
    assert.equal(tool.inputSchema.additionalProperties, false);
  });
} finally {
  await session.close();
}

assert.equal(await hashFile(binary), cliSha);
assert.deepEqual(await sourceTimes(), before);
assert.deepEqual(await Promise.all(files.map(hashFile)), [sha(known), sha(diskBytes)]);
const inputs = await Promise.all(
  [binary, pinFile, catalog, 'scripts/synthetic-fat12.ts', 'scripts/verify-lc-remaining.ts'].map(
    async (path) => ({ path, sha256: await hashFile(path) }),
  ),
);
const fixtureSha = sha(Buffer.concat([known, diskBytes]));
const result = {
  format: 'scenario-receipt-v1',
  kind: 'lc-untraced-cli-differential',
  passed: true,
  inputs,
  scenarios: [
    {
      id: 'P0-02-LC-UNTRACED-CLI',
      sampleSha256: fixtureSha,
      environment: {
        platform: process.platform,
        build: systemVersion(),
        mode: 'owned-directory-and-fat12',
      },
      target: { kind: 'baseline', id: 'lovelycarve-cli', sha256: cliSha },
      passed: true,
    },
  ],
  results,
  sourceUnchanged: true,
};
await writeFile('artifacts/p0-02-lc-untraced-cli.json', JSON.stringify(result, null, 2));
console.log(
  JSON.stringify({
    passed: true,
    matched: results.filter((row) => row.outcome === 'matched').length,
    rejected: results.filter((row) => row.outcome === 'rejected').length,
  }),
);
