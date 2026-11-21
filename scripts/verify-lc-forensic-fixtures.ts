/** Fixed CLI verification over only generated NTFS, archive, parser and recovery fixtures. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { version as systemVersion } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { syntheticFat12 } from './synthetic-fat12';

const binary = 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe';
const dll = 'third-party/LovelyCarve/src-tauri/target/debug/dokan2.dll';
const ntfs = 'third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1';
const encryptedCorpus = 'third-party/LovelyCarve/src-tauri/tests/data/encrypted';
const encryptedManifest = `${encryptedCorpus}/sha256.json`;
const pins = 'artifacts/csv-0.10.0-baseline-hashes.json';
const generator = 'scripts/make-lc-forensic-fixtures.py';
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const digest = async (path: string) => sha(await readFile(path));
const cliSha = await digest(binary);
const dllSha = await digest(dll);
const pinList = JSON.parse((await readFile(pins, 'utf8')).replace(/^\uFEFF/, '')) as {
  Path: string;
  Hash: string;
}[];
for (const [path, hash] of [
  [binary, cliSha],
  [dll, dllSha],
]) {
  assert.equal(hash, pinList.find((row) => row.Path === resolve(path))?.Hash.toLowerCase());
}
const root = await mkdtemp(resolve('.work/lc-forensic-'));
const source = join(root, 'source');
execFileSync('python', [resolve(generator), root], { windowsHide: true, stdio: 'inherit' });
const expected = JSON.parse(await readFile(join(root, 'expected.json'), 'utf8'));
assert.equal(await digest(ntfs), expected.vendorFixtureSha256);
await copyFile(dll, join(source, 'fixture.dll'));
const encryptedHashes = JSON.parse(await readFile(encryptedManifest, 'utf8')) as Record<
  string,
  string
>;
const encryptedFiles = Object.keys(encryptedHashes).sort();
for (const name of encryptedFiles) {
  assert.equal(await digest(join(encryptedCorpus, name)), encryptedHashes[name]);
  await copyFile(join(encryptedCorpus, name), join(source, `enc-${name}`));
}
const pe = await readFile(join(source, 'fixture.dll'));
const peOffset = pe.readUInt32LE(0x3c);
assert.equal(pe.subarray(peOffset, peOffset + 4).toString('hex'), '50450000');
const sectionCount = pe.readUInt16LE(peOffset + 6);
assert.equal(pe.readUInt16LE(peOffset + 24), 0x20b);

const fatFile = Buffer.from('FILE SYSTEM ORACLE');
const disk = syntheticFat12([fatFile]);
const offsets = [3500 * 512, 3700 * 512];
const pngs = await Promise.all(['red.png', 'blue.png'].map((name) => readFile(join(source, name))));
pngs.forEach((png, index) => png.copy(disk, offsets[index]));
await writeFile(join(source, 'carve.img'), disk);
const halves = [disk.subarray(0, disk.length / 2), disk.subarray(disk.length / 2)];
await Promise.all(
  halves.map((half, index) => writeFile(join(source, `member-${index}.img`), half)),
);
const short = halves[1].subarray(0, halves[1].length - 512);
await writeFile(join(source, 'member-short.img'), short);
const files = (await readdir(source)).sort();
async function fingerprint() {
  return Promise.all(
    files.map(async (name) => {
      const path = join(source, name);
      const info = await stat(path, { bigint: true });
      return {
        name,
        sha256: await digest(path),
        size: String(info.size),
        mtime: String(info.mtimeNs),
      };
    }),
  );
}
const before = await fingerprint();
for (const key of Object.keys(process.env)) {
  if (key.toUpperCase().startsWith('LOVELYCARVE_')) delete process.env[key];
}
const session = new LovelyCarveSession(resolve(binary), { cwd: root, timeoutMs: 30_000 });
const cli = (command: string, args: Record<string, unknown> = {}) =>
  session.request(command, args) as Promise<any>;
const results: { command: string; scope: string; outcome: 'matched' | 'rejected' }[] = [];
async function check(
  command: string,
  scope: string,
  args: Record<string, unknown>,
  compare: (r: any) => unknown,
) {
  try {
    await compare(await cli(command, args));
  } catch (error) {
    throw new Error(`Verification failed for ${command}`, { cause: error });
  }
  results.push({ command, scope, outcome: 'matched' });
}

try {
  const { id: imageId } = await cli('images open', { path: join(source, 'populated.img') });
  const volume = { imageId, nodeId: 'part:0' };
  const { id: nodeId } = (
    await cli('files list', { imageId, parentId: 'part:0', pageSize: 100 })
  ).items.find((entry: any) => entry.name === 'file-with-12345');
  const stream = { imageId, nodeId, streamName: 'note' };
  const bytes = Buffer.from(expected.adsHex, 'hex');
  await check(
    'files streams list',
    '列出未命名与命名驻留流，长度与独立TSK核对一致',
    { imageId, nodeId },
    (r) => {
      assert.deepEqual(r, [
        { name: '', size: 5, resident: true },
        { name: 'note', size: bytes.length, resident: true },
      ]);
    },
  );
  await check(
    'files streams get',
    '读取命名流前缀及完整字节，拒绝缺失流',
    { ...stream, maxBytes: 7 },
    async (r) => {
      assert.deepEqual(r, { data: bytes.subarray(0, 7).toString('hex'), encoding: 'hex' });
      assert.equal((await cli('files streams get', stream)).data, expected.adsHex);
      await assert.rejects(cli('files streams get', { ...stream, streamName: 'missing' }));
    },
  );
  const streamOutput = join(root, 'ads-export.bin');
  await check(
    'files streams export',
    '命名流导出大小、原始字节及NUL与独立TSK核对一致',
    { ...stream, destination: streamOutput },
    async (r) => {
      assert.equal(r, bytes.length);
      assert.deepEqual(await readFile(streamOutput), bytes);
    },
  );

  const usn = 'files usn-journal records list';
  const first = await cli(usn, { ...volume, pageSize: 1 });
  const second = await cli(usn, { ...volume, pageSize: 1, cursor: first.nextCursor });
  const third = await cli(usn, { ...volume, pageSize: 1, cursor: second.nextCursor });
  for (const page of [first, second, third]) {
    assert.equal(page.total, 3);
    assert.equal(page.truncated, false);
    assert.equal(page.items.length, 1);
  }
  assert(first.nextCursor && second.nextCursor && !third.nextCursor);
  const rows = [first, second, third].flatMap((page) => page.items);
  const reasons = [['FILE_CREATE'], ['RENAME_NEW_NAME'], ['DATA_OVERWRITE', 'CLOSE']];
  await check(
    usn,
    '3条驻留V2记录的分页、Unicode、FILETIME、引用、理由和缺失$J错误',
    volume,
    async (r) => {
      assert.deepEqual(r.items, rows);
      for (const [index, row] of rows.entries()) {
        assert.deepEqual(row, {
          name: index === 0 ? '已知.txt' : 'renamed.txt',
          usn: (index + 1) * 4096,
          fileRecord: 65,
          parentRecord: 5,
          fileAttributes: 32,
          timestamp: `2023-11-14T22:13:2${index}.123456700+00:00`,
          reasons: reasons[index],
        });
      }
      await assert.rejects(cli(usn, { ...volume, cursor: 'invalid' }), { code: 'invalidInput' });
      const bad = await cli('images open', { path: join(source, 'no-j-stream.img') });
      await assert.rejects(
        cli(usn, { ...volume, imageId: bad.id }),
        /no \$DATA stream named '\$J'/,
      );
      await cli('images close', { imageId: bad.id });
    },
  );
  await cli('images close', { imageId });

  const folder = await cli('images open', { path: source });
  const parentId = (await cli('files list', { imageId: folder.id, parentId: '' })).items[0].id;
  const entries = (await cli('files list', { imageId: folder.id, parentId })).items;
  const node = (name: string) => ({
    imageId: folder.id,
    nodeId: entries.find((entry: any) => entry.name === name).id,
  });
  await check('context use', '切换到本会话检材并回到根路径', { imageId: folder.id }, (r) => {
    assert.equal(r.image.id, folder.id);
    assert.deepEqual([r.dir, r.nodeId, r.case], ['/', '', null]);
  });
  await check('context set', '按节点切换目录，冲突参数被拒绝', { nodeId: parentId }, async (r) => {
    assert.equal(r.dir, '/source');
    assert.equal(r.nodeId, parentId);
    await assert.rejects(cli('context set', { dir: '/', nodeId: parentId }), {
      code: 'invalidInput',
    });
  });
  await check('context get', '回读会话检材及目录，拒绝操作未改变原上下文', {}, (r) => {
    assert.deepEqual([r.image.id, r.dir, r.nodeId], [folder.id, '/source', parentId]);
  });
  await check(
    'timezones set',
    '会话时区回读、无效值拒绝及进程间隔离',
    { scope: 'session', zone: 'Asia/Shanghai' },
    async (r) => {
      assert.deepEqual(r, { saved: true, scope: 'session', zone: 'Asia/Shanghai' });
      await assert.rejects(cli('timezones set', { scope: 'session', zone: 'Not/Valid' }), {
        code: 'invalidInput',
      });
      assert.equal(
        (await cli('timezones get', { imageId: folder.id })).effective.zone,
        'Asia/Shanghai',
      );
      const isolated = new LovelyCarveSession(resolve(binary), { cwd: root });
      try {
        const loaded = (await isolated.request('images open', { path: source })) as { id: string };
        const zone = (await isolated.request('timezones get', { imageId: loaded.id })) as {
          sessionDefault: string | null;
        };
        assert.equal(zone.sessionDefault, null);
      } finally {
        await isolated.close();
      }
    },
  );
  await check(
    'system paths get',
    '工作副本路径的存在和文件类型，缺失路径明确分列',
    { path: join(source, 'archive.zip') },
    async (r) => {
      assert.deepEqual(r, { exists: true, isFile: true, isDirectory: false, isSymlink: false });
      const missing = await cli('system paths get', { path: join(source, 'absent') });
      assert.deepEqual(missing, {
        exists: false,
        isFile: false,
        isDirectory: false,
        isSymlink: false,
      });
    },
  );
  await check('system modules list', '固定程序自报的模块标识、唯一性与声明字段', {}, (r) => {
    assert.equal(new Set(r.map((row: any) => row.key)).size, r.length);
    for (const key of ['cases', 'image', 'files', 'search', 'carve']) {
      const declared = r.find((row: any) => row.key === key);
      assert(declared?.label && typeof declared.backend === 'boolean');
    }
  });
  const zipMember = Buffer.from(expected.zip.hex, 'hex');
  await check(
    'files zip get',
    'ZIP中央目录、Unicode、压缩方式、空文件和CRC，与Python ZIP生成值对照',
    node('archive.zip'),
    async (r) => {
      assert.deepEqual(
        [r.entryCount, r.fileCount, r.dirCount, r.totalUncompressed],
        [3, 2, 1, zipMember.length],
      );
      assert.equal(r.entriesTruncated, false);
      const member = r.entries.find((entry: any) => entry.path === 'nested/证据.txt');
      assert.deepEqual(
        [member.kind, member.method, member.crc32],
        ['file', 'Deflate', expected.zip.crc32],
      );
      assert(
        r.entries.some(
          (entry: any) => entry.path === 'empty.bin' && entry.kind === 'file' && entry.size === 0,
        ),
      );
      await assert.rejects(cli('files zip get', node('broken.zip')));
    },
  );
  const member = { ...node('archive.zip'), memberPath: 'nested/证据.txt' };
  await check(
    'files zip members get',
    'ZIP成员完整和限长读取，空成员与缺失成员分列',
    member,
    async (r) => {
      assert.equal(r.data, expected.zip.hex);
      assert.equal(
        (await cli('files zip members get', { ...member, maxBytes: 6 })).data,
        zipMember.subarray(0, 6).toString('hex'),
      );
      assert.equal(
        (await cli('files zip members get', { ...member, memberPath: 'empty.bin' })).data,
        '',
      );
      await assert.rejects(cli('files zip members get', { ...member, memberPath: 'missing.txt' }));
    },
  );
  await check(
    'files gguf get',
    'GGUF v3已知元数据与对齐位置，损坏头拒绝',
    node('model.gguf'),
    async (r) => {
      assert.deepEqual(
        [r.version, r.tensorCount, r.metadataKvCount, r.tensorDataOffset, r.architecture],
        [3, 0, 1, 96, 'fixture'],
      );
      await assert.rejects(cli('files gguf get', node('broken.gguf')));
    },
  );
  await check(
    'files binary get',
    '固定DLL副本PE节区数与独立COFF头对照，非PE拒绝',
    node('fixture.dll'),
    async (r) => {
      assert.equal(r.format, 'PE32+');
      assert.equal(r.sections.length, sectionCount);
      await assert.rejects(cli('files binary get', node('red.png')));
    },
  );
  await cli('images close', { imageId: folder.id });

  const plaintext = await readFile(join(source, 'enc-plain.img'));
  for (const [name, scheme, hidden] of [
    ['luks1.img', 'luks', false],
    ['luks2.img', 'luks', false],
    ['veracrypt.hc', 'veracrypt', false],
    ['hidden.hc', 'veracrypt', true],
  ] as const) {
    const sourceImage = await cli('images open', { path: join(source, `enc-${name}`) });
    const options = { scheme, hidden, pim: scheme === 'veracrypt' ? 1 : 0 };
    if (name === 'luks1.img') {
      const beforeUnlock = (await cli('images list')).map((row: any) => row.id);
      await assert.rejects(
        cli('encrypted-volumes unlock', {
          imageId: sourceImage.id,
          options: { ...options, password: 'invalid-test-password' },
        }),
      );
      assert.deepEqual(
        (await cli('images list')).map((row: any) => row.id),
        beforeUnlock,
      );
    }
    const unlocked = await cli('encrypted-volumes unlock', {
      imageId: sourceImage.id,
      options: { ...options, password: 'lovelycarve-test' },
    });
    assert.deepEqual(
      [unlocked.scheme, unlocked.hidden, unlocked.image.sourceFormat],
      [scheme, hidden, 'decrypted'],
    );
    const destination = join(root, `plaintext-${name}`);
    const exportResult = await cli('images export', { imageId: unlocked.image.id, destination });
    assert.equal(exportResult.bytesWritten, plaintext.length);
    assert.deepEqual(await readFile(destination), plaintext);
    await cli('images close', { imageId: unlocked.image.id });
    await cli('images close', { imageId: sourceImage.id });
  }
  results.push({
    command: 'encrypted-volumes unlock',
    scope: 'LUKS1／2及VeraCrypt标准／隐藏四份自造容器完整明文与独立基线相同，错误口令无派生视图',
    outcome: 'matched',
  });

  const raw = await cli('images open', { path: join(source, 'carve.img') });
  await check('carve formats list', 'PNG签名与自有样本魔数一致', {}, (r) => {
    assert(
      r.some(
        (row: any) =>
          row.id === 'png' &&
          row.signatures.includes(pngs[0].subarray(0, 8).toString('hex').toUpperCase()),
      ),
    );
  });
  const start = await cli('carve scans create', {
    imageId: raw.id,
    options: {
      scope: 'range',
      start_sector: 3500,
      sector_count: 202,
      format_ids: ['png'],
      max_results: 10,
    },
  });
  assert(start.scanId && start.taskId);
  const scan = { scanId: start.scanId };
  let terminal;
  for (let attempt = 0; attempt < 150; attempt++) {
    terminal = await cli('carve scans get', scan);
    if (terminal.status === 'completed') break;
    assert(['running', 'queued'].includes(terminal.status), JSON.stringify(terminal));
    await delay(20);
  }
  assert.equal(terminal?.status, 'completed');
  assert.equal(terminal.artifactsFound, 2);
  assert.equal(terminal.imageId, raw.id);
  results.push({
    command: 'carve scans create',
    scope: '已知范围完成扫描并定位两份PNG',
    outcome: 'matched',
  });
  results.push({
    command: 'carve scans get',
    scope: '核对终态、检材归属与两份命中',
    outcome: 'matched',
  });
  for (const command of ['carve scans pause', 'carve scans resume']) {
    await assert.rejects(cli(command, scan), { code: 'invalidInput' });
    results.push({ command, scope: '明确拒绝对已完成的扫描操作', outcome: 'rejected' });
  }
  const carvePage = await cli('carve artifacts list', { ...scan, limit: 1 });
  assert(carvePage.nextCursor);
  const next = await cli('carve artifacts list', {
    ...scan,
    limit: 1,
    cursor: carvePage.nextCursor,
  });
  const artifacts = [carvePage, next]
    .flatMap((page) => page.items)
    .sort((a, b) => a.offset - b.offset);
  await check(
    'carve artifacts list',
    '两页命中、原偏移和长度、筛选空结果',
    { ...scan, filter: { format_id: 'jpeg' } },
    (r) => {
      assert.equal(r.total, 0);
      assert.equal(carvePage.total, 2);
      assert.equal(next.nextCursor, null);
      assert.deepEqual(
        artifacts.map((item) => item.offset),
        offsets,
      );
      assert.deepEqual(
        artifacts.map((item) => item.length),
        pngs.map((png) => png.length),
      );
    },
  );
  for (const [index, artifact] of artifacts.entries()) {
    const preview = await cli('carve artifacts get', { ...scan, artifactId: artifact.id });
    assert.deepEqual(preview, { encoding: 'hex', data: pngs[index].toString('hex') });
  }
  await assert.rejects(cli('carve artifacts get', { ...scan, artifactId: 'missing' }), {
    code: 'notFound',
  });
  results.push({
    command: 'carve artifacts get',
    scope: '两份PNG预览与嵌入字节一致，缺失ID拒绝',
    outcome: 'matched',
  });
  assert.equal(await cli('carve files list', scan), null);
  const recovery = join(root, 'recovery');
  await mkdir(recovery);
  await check(
    'carve scans export',
    '导出选定PNG，核对完整字节、DFXML及SHA-256',
    {
      ...scan,
      options: {
        destination: recovery,
        task_id: 'fixture-recovery',
        artifact_ids: [artifacts[0].id],
      },
    },
    async (r) => {
      assert.deepEqual([r.recovered, r.failed, r.bytesWritten], [1, 0, pngs[0].length]);
      const exported = (await readdir(recovery)).filter((name) => name.endsWith('.png'));
      assert.equal(exported.length, 1);
      assert.deepEqual(await readFile(join(recovery, exported[0])), pngs[0]);
      const xml = await readFile(r.reportPath, 'utf8');
      assert(xml.includes(sha(pngs[0])));
    },
  );
  const fileScan = await cli('carve scans create', {
    imageId: raw.id,
    options: {
      scope: 'whole',
      signatures: false,
      filesystems: { fat: true, include_existing: true },
    },
  });
  await cli('tasks wait');
  await check(
    'carve files list',
    '签名专用扫描无文件系统结果，FAT12文件系统扫描恢复已知文件与原始字节',
    { scanId: fileScan.scanId },
    async (r) => {
      assert.equal(r.imageId, raw.id);
      assert.equal(r.truncated, false);
      const candidate = r.candidates.find(
        (row: any) => row.node.name === 'KNOWN.TXT' && row.readable,
      );
      assert(candidate && candidate.node.size === fatFile.length);
      const exported = await cli('carve scans export', {
        scanId: fileScan.scanId,
        options: {
          destination: recovery,
          task_id: 'fixture-fat12-recovery',
          artifact_ids: [],
          file_ids: [candidate.id],
        },
      });
      assert.deepEqual(
        [exported.files.recovered, exported.files.failed, exported.files.bytesWritten],
        [1, 0, fatFile.length],
      );
      const report = (await readFile(exported.files.reportPath, 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      assert.equal(report[1].sha256, sha(fatFile));
      assert.deepEqual(await readFile(report[1].output), fatFile);
    },
  );
  await cli('images close', { imageId: raw.id });

  const memberIds: string[] = [];
  for (let index = 0; index < halves.length; index++) {
    memberIds.push((await cli('images open', { path: join(source, `member-${index}.img`) })).id);
  }
  const params = {
    member_image_ids: memberIds,
    level: -1,
    layout: 0,
    chunk_sectors: 1,
    data_offset_sectors: 0,
  };
  await check(
    'raid assemble',
    '两成员线性重组与独立拼接一致，不等长取短成员边界，拒绝未知成员',
    { params },
    async (r) => {
      assert.equal(r.sizeBytes, disk.length);
      assert.equal((await cli('raid assemble', { params })).imageId, r.imageId);
      const exported = join(root, 'linear.img');
      await cli('images export', { imageId: r.imageId, destination: exported });
      assert.deepEqual(await readFile(exported), Buffer.concat(halves));
      const shorter = await cli('images open', { path: join(source, 'member-short.img') });
      const unequal = await cli('raid assemble', {
        params: { ...params, member_image_ids: [memberIds[0], shorter.id] },
      });
      assert.equal(unequal.sizeBytes, short.length * 2);
      const unequalOutput = join(root, 'linear-short.img');
      await cli('images export', { imageId: unequal.imageId, destination: unequalOutput });
      assert.deepEqual(
        await readFile(unequalOutput),
        Buffer.concat([halves[0].subarray(0, short.length), short]),
      );
      await assert.rejects(
        cli('raid assemble', {
          params: { ...params, member_image_ids: [memberIds[0], 'missing'] },
        }),
      );
    },
  );
} finally {
  await session.close();
}

// The native confirmation flag is a JSONL envelope field. Use a new process and reference
// only the scan and image IDs returned for this test's generated fixture.
const imageRef = { $ref: 'open#/id' };
const scanRef = { $ref: 'scan#/scanId' };
const remove = { scanId: scanRef, imageId: imageRef };
const requests = [
  { id: 'open', command: 'images open', args: { path: join(source, 'carve.img') } },
  {
    id: 'scan',
    command: 'carve scans create',
    args: {
      imageId: imageRef,
      options: {
        scope: 'range',
        start_sector: 3500,
        sector_count: 202,
        format_ids: ['png'],
        max_results: 10,
      },
    },
  },
  { id: 'wait', command: 'tasks wait' },
  { id: 'terminal', command: 'carve scans get', args: { scanId: scanRef } },
  { id: 'no-confirmation', command: 'carve scans delete', args: remove },
  { id: 'retained', command: 'carve scans get', args: { scanId: scanRef } },
  { id: 'confirmed', command: 'carve scans delete', args: remove, force: true },
  { id: 'gone', command: 'carve scans get', args: { scanId: scanRef } },
];
const batch = spawnSync(resolve(binary), ['session', '--jobs', '1'], {
  input: requests.map((request) => JSON.stringify(request)).join('\n') + '\n',
  encoding: 'utf8',
  cwd: root,
  windowsHide: true,
  timeout: 30_000,
});
assert.ifError(batch.error);
assert.equal(batch.status, 1);
const replies = batch.stdout
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line));
assert.deepEqual(
  replies.map((reply) => reply.id),
  requests.map((request) => request.id),
);
const byId = Object.fromEntries(replies.map((reply) => [reply.id, reply]));
assert.equal(byId.wait.result, null);
assert.equal(byId.terminal.result.status, 'completed');
assert.equal(byId.terminal.result.artifactsFound, 2);
assert.equal(byId['no-confirmation'].error.code, 'aborted');
assert.deepEqual(byId.retained.result, byId.terminal.result);
assert.equal(byId.confirmed.result, null);
assert.equal(byId.gone.error.code, 'notFound');
results.push({
  command: 'carve scans delete',
  scope: '拒绝无确认请求，确认后清除本轮会话扫描记录',
  outcome: 'matched',
});
results.push({
  command: 'tasks wait',
  scope: '无附加参数等待后，所提交扫描已完成并返回两份命中',
  outcome: 'matched',
});

assert.deepEqual(await fingerprint(), before);
assert.equal(await digest(ntfs), expected.vendorFixtureSha256);
assert.equal(await digest(binary), cliSha);
assert.equal(await digest(dll), dllSha);
for (const name of encryptedFiles)
  assert.equal(await digest(join(encryptedCorpus, name)), encryptedHashes[name]);
const inputs = await Promise.all(
  [
    binary,
    dll,
    ntfs,
    pins,
    generator,
    encryptedManifest,
    ...encryptedFiles.map((name) => `${encryptedCorpus}/${name}`),
    'scripts/synthetic-fat12.ts',
    'scripts/verify-lc-forensic-fixtures.ts',
  ].map(async (path) => ({ path, sha256: await digest(path) })),
);
const sample = before.map(({ name, sha256, size }) => ({ name, sha256, size }));
const receipt = {
  format: 'scenario-receipt-v1',
  kind: 'lc-owned-forensic-fixtures',
  passed: true,
  inputs,
  results,
  sample,
  sourceUnchanged: true,
  oracles: {
    ntfs: 'TSK named-stream bytes plus authored V2 records',
    archive: 'Python zipfile and CRC-32',
    pe: 'COFF header',
    recovery: 'authored PNG bytes and offsets',
    encrypted: 'upstream synthetic plaintext with OpenSSL fixture provenance',
    raid: 'byte concatenation',
  },
  scenarios: [
    {
      id: 'P0-02-LC-FORENSIC-FIXTURES',
      sampleSha256: sha(Buffer.from(JSON.stringify(sample))),
      environment: {
        platform: process.platform,
        build: systemVersion(),
        mode: 'owned-forensic-fixtures',
      },
      target: { kind: 'baseline', id: 'lovelycarve-cli', sha256: cliSha },
      passed: true,
    },
  ],
};
await writeFile('artifacts/p0-02-lc-forensic-fixtures.json', JSON.stringify(receipt, null, 2));
console.log(
  JSON.stringify({
    passed: true,
    matched: results.filter((row) => row.outcome === 'matched').length,
    rejected: results.filter((row) => row.outcome === 'rejected').length,
  }),
);
