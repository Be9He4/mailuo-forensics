import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '@application';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import {
  caseFactsWrites,
  digestAlgorithms,
  fileMultiDigest,
  storedFileTypes,
  type AppRequest,
  type CaseFactsRequest,
  type CaseRecord,
  type EvidenceRecord,
  type FileIdentification,
  type FileMultiDigest,
  type FilePage,
  type StoredDigest,
} from '@contracts';
import { makeE3Fixtures, pixel } from './lc08-lc14-e3-fixtures';
import { sourceHashes } from './lc08-lc12-fixtures';

const cli = process.env.MAILUO_LC_CLI;
assert(cli, 'Set MAILUO_LC_CLI to the fixed LovelyCarve CLI');
const f = await makeE3Fixtures('native');
console.log(f.root);
const before = await sourceHashes(f.sources);
const app = await createApplication({
  dataRoot: f.workspace,
  repoRoot: resolve('.'),
  cliPath: cli,
});
const oracle = () => new LovelyCarveSession(cli, { cwd: f.direct, requireV3: true });
let direct = oracle();
const compared: Record<string, unknown> = {};
const missing: string[] = [];
const locked: string[] = [];
const readWhenLocked: string[] = [];
const reopened: Record<string, unknown> = {};
let imageId: string;

async function call<T = unknown>(request: AppRequest): Promise<T> {
  const r = await app.invoke(request);
  assert(r.ok, r.ok ? '' : `${request.operation} → ${r.error.code}: ${r.error.message}`);
  return r.data as T;
}
async function rejects(request: CaseFactsRequest, code: string) {
  const r = await app.invoke(request);
  assert(!r.ok, `${request.operation} should return ${code}`);
  assert.equal(r.error.code, code, `${request.operation}: ${r.error.message}`);
}
const q = (command: string, args = {}, force?: true) =>
  direct.request(command, command.startsWith('cases ') ? args : { imageId, ...args }, 120_000, {
    force,
  });
async function compare(
  req: CaseFactsRequest,
  command: string,
  args = {},
  normalize = (raw: unknown) => raw,
  force?: true,
) {
  const actual = await call(req);
  assert.deepEqual(actual, normalize(await q(command, args, force)), req.operation);
  compared[req.operation] = actual;
  console.log(req.operation, '一致');
  return actual;
}
async function openOracleCase(create: boolean) {
  const dir = join(f.direct, 'case');
  await q(create ? 'cases create' : 'cases open', create ? { dir, name: 'E3 direct' } : { dir });
  ({ id: imageId } = (await direct.request('images open', { path: f.image })) as { id: string });
}

try {
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'E3 differential',
  });
  const { id: evidenceId } = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId,
    path: f.image,
  });
  const list = (path = '') =>
    call<FilePage>({ operation: 'files.list', evidenceId, path, page: 0, pageSize: 100 });
  async function files() {
    const volume = (await list()).items.find((item) => item.kind === 'directory');
    assert(volume);
    return (await list(volume.path)).items;
  }
  const entries = await files();
  const nodeId = entries.find((item) => item.name === 'pixel.png')!.path;
  const note = entries.find((item) => item.name === 'note.txt')!.path;
  const all = { evidenceId };
  const byNode = { ...all, nodeIds: [nodeId] };
  const hashReq = {
    operation: 'files.multiHash',
    ...all,
    nodeId,
    algos: [...digestAlgorithms],
  } satisfies CaseFactsRequest;
  ({ id: imageId } = (await direct.request('images open', { path: f.image })) as { id: string });
  const hash = (await compare(hashReq, 'files hash', { nodeId, algos: digestAlgorithms }, (raw) =>
    fileMultiDigest.parse(raw),
  )) as FileMultiDigest;
  for (const algo of ['md5', 'sha1', 'sha256'] as const)
    assert.equal(hash[algo], createHash(algo).update(pixel).digest('hex'), algo);
  assert.equal(hash.bytesHashed, String(pixel.length));
  assert.equal(hash.readFaultsDetected, false);
  const saved: StoredDigest = Object.fromEntries(
    digestAlgorithms.map((algo) => [algo, hash[algo]!]),
  );
  const report = await call<FileIdentification>({ operation: 'files.identify', ...all, nodeId });
  assert.equal(report.mimeType, 'image/png');
  assert.equal(report.inferred, true);
  const shaEntries = { [nodeId]: saved };
  const typeEntries = { [nodeId]: report };
  const tagEntries = { [note]: 'replacement' };
  const optionEntries = [
    { key: 'e3.review', value: 'confirmed' },
    { key: 'other.control', value: 'hidden' },
  ];
  const writes = [
    { operation: 'evidence.digestsSave', ...all, entries: shaEntries },
    { operation: 'evidence.fileTypesSave', ...all, entries: typeEntries },
    {
      operation: 'evidence.tagsEdit',
      ...all,
      upserts: { [nodeId]: 'review' },
      deleteNodeIds: [note],
    },
    { operation: 'evidence.tagsReplace', ...all, entries: tagEntries, confirmed: true },
    { operation: 'cases.nativeOptionsSave', ...all, entries: optionEntries },
  ] satisfies [
    CaseFactsRequest,
    CaseFactsRequest,
    CaseFactsRequest,
    CaseFactsRequest,
    CaseFactsRequest,
  ];
  const reads = [
    [{ operation: 'evidence.digestsList', ...all }, 'images digests list', {}],
    [{ operation: 'evidence.digestsGet', ...byNode }, 'images digests get', { nodeIds: [nodeId] }],
    [{ operation: 'evidence.fileTypesList', ...all }, 'images file-types list', {}],
    [
      { operation: 'evidence.fileTypesGet', ...byNode },
      'images file-types get',
      { nodeIds: [nodeId] },
    ],
    [{ operation: 'evidence.tagsList', ...all }, 'images tags list', {}],
    [{ operation: 'evidence.tagsGet', ...byNode }, 'images tags get', { nodeIds: [nodeId] }],
    [
      { operation: 'cases.nativeOptionsList', ...all, prefix: 'e3.' },
      'cases options list',
      { prefix: 'e3.' },
    ],
  ] as const satisfies ReadonlyArray<readonly [CaseFactsRequest, string, object]>;
  for (const req of [...writes, ...reads.map(([req]) => req)]) {
    await rejects(req, 'CASE_NOT_OPEN');
    missing.push(req.operation);
  }
  assert.equal(missing.length, 12);

  await direct.close();
  direct = oracle();
  await openOracleCase(true);
  await call({ operation: 'cases.nativeOpen', caseId, evidenceId });
  await files(); // Opening the native case invalidates cached nodes.
  const normalize = (command: string) => (raw: unknown) =>
    command.startsWith('images file-types ') ? storedFileTypes.parse(raw) : raw;
  await compare(writes[0], 'images digests edit', { entries: shaEntries });
  for (const [req, cmd, args] of reads.slice(0, 2))
    assert.deepEqual(await compare(req, cmd, args), shaEntries);
  const { mimeType, isText, fileLen, ...reportFields } = report;
  await compare(writes[1], 'images file-types edit', {
    entries: {
      [nodeId]: {
        ...reportFields,
        mime_type: mimeType,
        is_text: isText,
        file_len: BigInt(fileLen),
      },
    },
  });
  for (const [req, cmd, args] of reads.slice(2, 4))
    assert.deepEqual(await compare(req, cmd, args, normalize(cmd)), typeEntries);
  const seed = { upserts: { [note]: 'remove this' }, deleteNodeIds: [] };
  assert.equal(await call({ operation: 'evidence.tagsEdit', ...all, ...seed }), true);
  assert.equal(await q('images tags edit', seed), true);
  const { operation: _1, evidenceId: _2, ...changes } = writes[2];
  await compare(writes[2], 'images tags edit', changes);
  for (const [req, cmd, args] of reads.slice(4, 6))
    assert.deepEqual(await compare(req, cmd, args), changes.upserts);
  await compare(writes[3], 'images tags update', { entries: tagEntries }, undefined, true);
  assert.deepEqual(await compare(...reads[4]), tagEntries);
  await compare(writes[4], 'cases options edit', { entries: optionEntries });
  assert.deepEqual(await compare(...reads[6]), optionEntries.slice(0, 1));
  assert.deepEqual(
    await call({ operation: 'cases.nativeOptionsList', ...all }),
    await q('cases options list'),
  );
  assert.equal(Object.keys(compared).length, 13);

  const snapshot = async () => Promise.all(reads.map(([req]) => call(req)));
  const persisted = await snapshot();
  await call({ operation: 'cases.nativeLock', caseId, evidenceId, locked: true });
  for (const req of writes) {
    await rejects(req, 'CASE_LOCKED');
    locked.push(req.operation);
  }
  assert.equal(locked.length, caseFactsWrites.length);
  for (const [index, [req]] of reads.entries()) {
    assert.deepEqual(await call(req), persisted[index], req.operation);
    readWhenLocked.push(req.operation);
  }
  await call({ operation: 'cases.nativeLock', caseId, evidenceId, locked: false });
  for (const [index, req] of writes.entries()) {
    // Tag changes are intentionally reversed by the subsequent full replacement.
    assert.equal(await call(req), index === 4 ? null : true, req.operation);
  }
  assert.deepEqual(await snapshot(), persisted);
  await call({ operation: 'evidence.closeNative', evidenceId });
  await rejects(reads[0][0], 'CASE_NOT_OPEN');
  await direct.close();
  direct = oracle();
  await openOracleCase(false);
  await files();
  await call({ operation: 'cases.nativeOpen', caseId, evidenceId });
  // Query saved nodes without enumerating the folder again.
  for (const [index, [req, cmd, args]] of reads.entries()) {
    const actual = await call(req);
    assert.deepEqual(actual, normalize(cmd)(await q(cmd, args)), req.operation);
    assert.deepEqual(actual, persisted[index], req.operation);
    reopened[req.operation] = actual;
  }
  const db = new DatabaseSync(join(f.workspace, 'workspace.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 10);
  } finally {
    db.close();
  }
  const after = await sourceHashes(f.sources);
  assert.deepEqual(after, before);
  await writeFile(
    join(f.root, 'result.json'),
    JSON.stringify(
      {
        cli,
        platform: process.platform,
        arch: process.arch,
        compared,
        missing,
        locked,
        readWhenLocked,
        reopened,
        workspaceSchema: 10,
        sourceSha256: { before, after },
      },
      null,
      2,
    ),
  );
  console.log('13/13 · 锁定/解锁、重开和原镜像校验通过');
} finally {
  await Promise.all([app.close(), direct.close()]);
}
