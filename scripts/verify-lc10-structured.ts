/** Differential over fixed native JSONL and createApplication; files and expected bytes are synthetic. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '@application';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { AppError } from '@domain/errors';
import type {
  CaseRecord,
  EvidenceRecord,
  FilePage,
  StructuredPreviewResult,
  ZipMemberResult,
} from '@contracts';
import { makeStructuredFixtures } from './lc10-structured-fixtures';
import { findFile, waitFileTask } from './verify-file-operations';

const cli = process.env.MAILUO_LC_CLI;
assert(cli, 'Set MAILUO_LC_CLI to the fixed LovelyCarve CLI');
const f = await makeStructuredFixtures('native');
console.log(f.root);
const sha = async () =>
  Object.fromEntries(
    await Promise.all(
      (await readdir(f.source)).map(async (name) => [
        name,
        createHash('sha256')
          .update(await readFile(join(f.source, name)))
          .digest('hex'),
      ]),
    ),
  );
const before = await sha();
const app = await createApplication({
  dataRoot: f.workspace,
  repoRoot: resolve('.'),
  cliPath: cli,
});
const native = new LovelyCarveSession(cli, { cwd: f.root, requireV3: true });
async function call<T>(req: unknown) {
  const r = await app.invoke(req);
  assert(r.ok, r.ok ? '' : `${r.error.code}: ${r.error.message}`);
  return r.data as T;
}
async function error(req: unknown, code: string) {
  const r = await app.invoke(req);
  assert(!r.ok);
  assert.equal(r.error.code, code, r.error.message);
  return r.error;
}

// Independent expected wire conversion for every field present in these fixtures.
// Addresses originally formatted as hex are converted separately from native text.
const decimalFields = new Set([
  'fileSize',
  'memberCount',
  'totalSymbols',
  'symbolCount',
  'offset',
  'filesz',
  'memsz',
  'size',
  'dynsymCount',
  'symtabCount',
  'count',
  'vmsize',
  'fileoff',
  'filesize',
  'total',
  'defined',
  'undefined',
  'entryPoint',
  'sizeOfImage',
  'sizeOfHeaders',
  'rva',
  'virtualAddress',
  'virtualSize',
  'rawOffset',
  'rawSize',
  'tensorCount',
  'metadataKvCount',
  'alignment',
  'tensorDataOffset',
  'totalParameters',
  'parameters',
  'dimensions',
  'arrayLen',
  'compressedSize',
  'entryCount',
  'fileCount',
  'dirCount',
  'totalUncompressed',
  'totalCompressed',
  'encryptedCount',
  'pageSize',
  'bytesRead',
  'dataBlockCount',
  'pointerBlockCount',
  'unknownBlockCount',
]);
const nativeAddressFields = new Set([
  'entry',
  'vaddr',
  'addr',
  'vmaddr',
  'imageBase',
  'dataOffset',
]);
function expected(value: unknown, field = ''): unknown {
  if (Array.isArray(value)) return value.map((item) => expected(item, field));
  if (value === null) return null;
  if (typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, expected(item, key)]),
    );
  if (nativeAddressFields.has(field)) return BigInt(value as string).toString();
  if (!decimalFields.has(field)) return value;
  assert(typeof value === 'number' || typeof value === 'bigint' || typeof value === 'string');
  return String(value);
}
const reports = [
  ['sample.elf', 'files.binary', 'files binary get', 'ELF64'],
  ['sample.exe', 'files.binary', 'files binary get', 'PE32+'],
  ['sample.macho', 'files.binary', 'files binary get', 'Mach-O 64'],
  ['sample.gguf', 'files.gguf', 'files gguf get', 'Synthetic GGUF'],
  ['sample.zip', 'files.zip', 'files zip get', '5'],
  ['.sample.swp', 'files.vimSwap', 'files vim-swap get', '/demo/notes.txt'],
] as const;
const invalid = [
  ['broken.elf', 'files.binary', 'files binary get', 'internal'],
  ['broken.gguf', 'files.gguf', 'files gguf get', 'internal'],
  ['broken.zip', 'files.zip', 'files zip get', 'invalidInput'],
  ['broken.swp', 'files.vimSwap', 'files vim-swap get', 'internal'],
  ['sample.zip', 'files.zipMember', 'files zip members get', 'internal', 'missing'],
  ['sample.zip', 'files.zipMember', 'files zip members get', 'internal', 'nested'],
  ['encrypted-member.zip', 'files.zipMember', 'files zip members get', 'internal', 'member.txt'],
  ['corrupt-member.zip', 'files.zipMember', 'files zip members get', 'corruptData', 'member.txt'],
] as const;
try {
  const c = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'LC10 synthetic differential',
  });
  const e = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId: c.id,
    path: f.source,
  });
  const opened = (await native.request('images open', { path: f.source })) as { id: string };
  const queue = [''],
    nodes = new Map<string, string>();
  while (queue.length) {
    const { items } = (await native.request('files list', {
      imageId: opened.id,
      parentId: queue.shift(),
      pageSize: 100,
    })) as { items: { id: string; name: string; kind: string }[] };
    for (const n of items) {
      if (n.kind === 'dir') queue.push(n.id);
      else nodes.set(n.name, n.id);
    }
  }
  async function node(name: string) {
    const selected = await findFile(app, e.id, name);
    const nodeId = nodes.get(name);
    assert(selected && nodeId, name);
    return {
      path: selected.path,
      args: { imageId: opened.id, nodeId },
    };
  }
  const reportChecks = [];
  for (const [name, operation, command, known] of reports) {
    const { path, args } = await node(name);
    const raw = await native.request(command, args);
    const r = await call<StructuredPreviewResult>({ operation, evidenceId: e.id, path });
    assert.equal(r.operation, operation);
    assert.deepEqual(r.data, expected(raw), name);
    assert.equal(r.sourceRef.basis, 'logical-only');
    assert.equal(r.sourceRef.evidenceId, e.id);
    assert.equal(r.sourceRef.nodeId, path);
    assert(r.sourceRef.displayPath?.endsWith('/' + name));
    assert(r.sourceRef.limitation && !r.sourceRef.ranges);
    switch (r.operation) {
      case 'files.binary':
        assert.equal(r.data.format, known);
        if (r.data.kind === 'elf') assert.equal(r.data.entry, '18364758544493064720');
        break;
      case 'files.gguf':
        assert.equal(r.data.name, known);
        assert.equal(
          r.data.metadata.find((m) => m.key === 'synthetic.u64')?.value,
          '18446744073709551615',
        );
        assert.deepEqual(r.data.tensors[0].dimensions, ['4', '8']);
        assert.deepEqual(r.data.parseWarnings, []);
        break;
      case 'files.zip':
        assert.equal(r.data.entryCount, known);
        assert(r.data.entries.some((item) => item.path === 'nested' && item.kind === 'dir'));
        assert.equal(r.data.entriesTruncated, false);
        break;
      case 'files.vimSwap':
        assert.equal(r.data.meta.fname, known);
        assert.deepEqual(r.data.lines, ['synthetic recovered line']);
        assert.equal(r.data.meta.pageSize, '4096');
        break;
    }
    reportChecks.push({ name, nativeAllFieldsEqual: true });
  }
  const archive = await node('sample.zip');
  const memberChecks = [];
  for (const [memberPath, maxBytes] of [
    ['hello.txt', undefined],
    ['binary.bin', undefined],
    ['nested/hello.txt', undefined],
    ['hello.txt', 5],
    ['large.txt', undefined],
  ] as const) {
    const raw = (await native.request('files zip members get', {
      ...archive.args,
      memberPath,
      ...(maxBytes !== undefined ? { maxBytes } : {}),
    })) as { encoding: string; data: string };
    const r = await call<ZipMemberResult>({
      operation: 'files.zipMember',
      evidenceId: e.id,
      path: archive.path,
      memberPath,
      maxBytes,
    });
    const original = await readFile(join(f.plaintext, memberPath));
    const limit = maxBytes ?? 1048576,
      wanted = original.subarray(0, limit);
    assert.equal(r.data.encoding, raw.encoding);
    assert.equal(r.data.data, raw.data);
    assert.deepEqual(Buffer.from(r.data.data, 'hex'), wanted);
    assert.equal(r.data.bytesRead, wanted.length);
    assert.equal(r.data.maxBytes, limit);
    assert.equal(r.data.reachedLimit, original.length >= limit);
    assert.equal(r.data.utf8Replaced, memberPath === 'binary.bin' || maxBytes === 5);
    assert.equal(r.sourceRef.basis, 'logical-only');
    assert.equal(r.sourceRef.nodeId, archive.path);
    assert.equal(r.sourceRef.memberPath, memberPath);
    assert(r.sourceRef.displayPath?.endsWith('/sample.zip'));
    assert(!r.sourceRef.ranges);
    memberChecks.push({
      memberPath,
      bytes: wanted.length,
      prefix: original.length > wanted.length,
      plaintextEqual: true,
    });
  }
  const errors = [];
  for (const [name, operation, command, code, memberPath] of invalid) {
    const { path, args } = await node(name);
    const received = await error({ operation, evidenceId: e.id, path, memberPath }, code);
    await assert.rejects(
      native.request(command, { ...args, ...(memberPath ? { memberPath } : {}) }),
      (direct: unknown) =>
        direct instanceof AppError && direct.code === code && direct.message === received.message,
    );
    errors.push({ name, memberPath, code, message: received.message });
  }
  const folder = (await call<FilePage>({ operation: 'files.list', evidenceId: e.id })).items.find(
    (i) => i.kind === 'directory',
  );
  assert(folder);
  await error({ operation: 'files.zip', evidenceId: e.id, path: folder.path }, 'NODE_CONTEXT');
  await error(
    {
      operation: 'files.zipMember',
      evidenceId: e.id,
      path: archive.path,
      memberPath: 'hello.txt',
      maxBytes: 1048577,
    },
    'INVALID_REQUEST',
  );
  // Parser/member errors must not retire other valid file selections in the same session.
  await call({ operation: 'files.zip', evidenceId: e.id, path: archive.path });
  await call({ operation: 'evidence.closeNative', evidenceId: e.id });
  await error(
    { operation: 'files.zip', evidenceId: e.id, path: archive.path },
    'ENGINE_SESSION_CLOSED',
  );
  const closing = await call<{ id: string }>({ operation: 'cases.close', caseId: c.id });
  assert.equal((await waitFileTask(app, closing.id)).state, 'succeeded');
  assert.deepEqual(await sha(), before);
  const db = new DatabaseSync(join(f.workspace, 'workspace.sqlite'), { readOnly: true });
  const schema = db.prepare('PRAGMA user_version').get()?.user_version;
  assert.equal(schema, 11);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM file_operations').get()?.n, 0);
  db.close();
  const evidence = {
    passed: true,
    platform: process.platform,
    schema,
    reports: reportChecks,
    members: memberChecks,
    nativeErrors: errors,
    sourceSha256Unchanged: before,
  };
  await writeFile(join(f.root, 'result.json'), JSON.stringify(evidence, null, 2) + '\n');
  console.log(
    JSON.stringify({
      passed: true,
      reports: reportChecks.length,
      members: memberChecks.length,
      nativeErrors: errors.length,
      sourceSha256Unchanged: Object.keys(before).length,
      schema,
    }),
  );
} finally {
  await native.close();
  await app.close();
}
