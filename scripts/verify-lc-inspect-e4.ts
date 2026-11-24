import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '@application';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import {
  contentStat,
  decodedText,
  digestAlgorithms,
  dockerIndexStatus,
  driveLetterReport,
  engineModules,
  evidenceInfo,
  evidenceTree,
  imageMultiDigest,
  iosAuditReport,
  nativeVolumeSnapshots,
  type AppRequest,
  type CaseRecord,
  type EvidenceInfo,
  type EvidenceRecord,
  type FilePage,
  type SmartText,
  type TaskRecord,
  type CaseRuntime,
} from '@contracts';
import {
  chineseText,
  dockerRoot,
  inspectSourceHashes,
  makeInspectFixtures,
} from './lc-inspect-e4-fixtures';
import { waitFileTask } from './verify-file-operations';

const cli = process.env.MAILUO_LC_CLI;
assert(cli, 'Set MAILUO_LC_CLI to the fixed LovelyCarve CLI');
const f = await makeInspectFixtures('native');
console.log(f.root);
const before = await inspectSourceHashes(f.source);
const app = await createApplication({
  dataRoot: f.workspace,
  repoRoot: resolve('.'),
  cliPath: cli,
});
const direct = new LovelyCarveSession(cli, { cwd: f.direct, requireV3: true });
const compared: Record<string, unknown> = {};
const boundaries: Record<string, unknown> = {};
async function call<T = unknown>(request: AppRequest) {
  const r = await app.invoke(request);
  assert(r.ok, r.ok ? '' : `${request.operation}: ${r.error.code} · ${r.error.message}`);
  return r.data as T;
}
async function reject(request: unknown, code?: string) {
  const r = await app.invoke(request);
  assert(!r.ok, JSON.stringify(request));
  if (code) assert.equal(r.error.code, code, r.error.message);
  return r.error.code;
}
function diff(command: string, appValue: unknown, directValue: unknown) {
  assert.deepEqual(appValue, directValue, command);
  compared[command] = appValue;
  console.log(command, '一致');
}
async function openDirect(path: string) {
  const opened = evidenceInfo.parse(await direct.request('images open', { path }));
  return (cmd: string, args = {}, force?: true) =>
    direct.request(cmd, { imageId: opened.id, ...args }, 120_000, { force });
}
const list = (evidenceId: string, path = '') =>
  call<FilePage>({
    operation: 'files.list',
    evidenceId,
    path,
    page: 0,
    pageSize: 100,
  });
const pause = () => new Promise((r) => setTimeout(r, 80));
try {
  diff(
    'system modules list',
    await call({ operation: 'engines.modules' }),
    engineModules.parse(await direct.request('system modules list')),
  );
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'E4 differential',
  });
  const add = async (path: string) =>
    (await call<EvidenceRecord>({ operation: 'evidence.addNative', path, caseId })).id;
  const evidenceId = await add(f.image);
  const q = await openDirect(f.image);
  const meta = await call<EvidenceInfo>({ operation: 'evidence.info', evidenceId });
  const native = evidenceInfo.parse(await q('images get'));
  assert(meta.partitions.length && meta.id);
  diff('images get', { ...meta, id: native.id }, native); // Sessions have independent image identities.
  diff(
    'images drive-letters list',
    await call({ operation: 'evidence.driveLetters', evidenceId }),
    driveLetterReport.parse(await q('images drive-letters list')),
  );

  const algorithms = [...digestAlgorithms];
  const readFaultPolicy = 'strict' as const;
  const task = await call<TaskRecord>({
    operation: 'evidence.multiHash',
    evidenceId,
    algorithms,
    readFaultPolicy,
  });
  assert.equal(task.cancellable, false);
  const state = await waitFileTask(app, task.id);
  assert.equal(state.state, 'succeeded', state.error);
  const { readFaultPolicy: policy, ...receipt } = JSON.parse(state.result!);
  assert.equal(policy, readFaultPolicy);
  diff(
    'images hash',
    receipt,
    imageMultiDigest.parse(
      await q('images hash', {
        algorithms,
        readFaultPolicy,
        taskId: randomUUID(),
      }),
    ),
  );
  const independent = Object.fromEntries(
    ['md5', 'sha1', 'sha256'].map((algo) => [algo, createHash(algo)]),
  );
  for await (const chunk of createReadStream(f.image))
    for (const hash of Object.values(independent)) hash.update(chunk);
  for (const [algo, hash] of Object.entries(independent))
    assert.equal(receipt[algo], hash.digest('hex'));

  const volume = (await list(evidenceId)).items.find((n) => n.kind === 'directory')!.path;
  const located = await call<{ frames: { id: string; label: string }[] }>({
    operation: 'files.lookup',
    evidenceId,
    rootId: volume,
    path: 'nested/deeper/marker.txt',
  });
  const derivedNested = located.frames.at(-2);
  assert(derivedNested);
  const locatedTree = evidenceTree.parse(
    await call({
      operation: 'files.tree',
      evidenceId,
      parentId: derivedNested.id,
      path: 'deeper',
      depth: 1,
      limit: 1,
    }),
  );
  assert.deepEqual(
    locatedTree.items.map(({ node }) => node.name),
    ['marker.txt'],
  );
  const children = (await list(evidenceId, volume)).items;
  for (const [file, encoding] of [
    ['gbk.txt', 'GBK'],
    ['utf16le.txt', 'UTF-16LE'],
  ]) {
    const nodeId = children.find((n) => n.name === file)!.path;
    const args = { nodeId, maxBytes: 262144 };
    const appText = await call<SmartText>({ operation: 'files.textPreview', evidenceId, ...args });
    assert.equal(appText.text, chineseText, file);
    assert.equal(appText.encoding, encoding);
    const { truncated, ...decoded } = appText;
    assert.equal(truncated, false);
    diff('files text get', decoded, decodedText.parse(await q('files text get', args)));
    const short = await call<SmartText>({
      operation: 'files.textPreview',
      evidenceId,
      nodeId,
      maxBytes: 32,
    });
    assert.equal(short.truncated, true);
  }
  const png = children.find((n) => n.name === 'pixel.png')!;
  const probe = await call({ operation: 'files.contentStat', evidenceId, nodeId: png.path });
  assert.equal(contentStat.parse(probe).mime, 'image/png');
  diff(
    'files content get',
    probe,
    contentStat.parse(await q('files content get', { nodeId: png.path })),
  );
  const tree = await call({
    operation: 'files.tree',
    evidenceId,
    parentId: volume,
    depth: 3,
    limit: 100,
  });
  assert(evidenceTree.parse(tree).items.some(({ node }) => node.name === 'marker.txt'));
  diff(
    'files tree list',
    tree,
    evidenceTree.parse(await q('files tree list', { path: '/' + volume, depth: 3, limit: 100 })),
  );
  const child = children.find((n) => n.name === 'nested')!;
  const scoped = evidenceTree.parse(
    await call({
      operation: 'files.tree',
      evidenceId,
      parentId: child.path,
      path: 'deeper',
      depth: 1,
      limit: 1,
    }),
  );
  assert.deepEqual(
    scoped.items.map(({ node }) => node.name),
    ['marker.txt'],
  );

  const v = (await q('indexes volumes list')) as { volId: number; volumeKey: string }[];
  const query = {
    volId: String(v.find((row) => row.volumeKey === volume)!.volId),
    metaAddr: contentStat.parse(probe).inode!,
    metaAddrHigh: '0',
  };
  const lookup = { operation: 'indexes.lookupMeta', evidenceId, query } as const;
  const drop = {
    operation: 'indexes.delete',
    evidenceId,
    volumeKey: volume,
    confirmed: true,
  } as const;
  boundaries.unopenedLookup = await reject(lookup, 'CASE_NOT_OPEN');
  boundaries.unopenedDelete = await reject(drop, 'CASE_NOT_OPEN');
  boundaries.unconfirmedDelete = await reject({ ...drop, confirmed: undefined }, 'INVALID_REQUEST');
  boundaries.dockerOnNonDocker = await reject({
    operation: 'evidence.dockerStatus',
    evidenceId,
    rootId: 'root',
  });
  await assert.rejects(q('files docker get', { rootId: 'root' }), /Docker/);
  const dir = join(f.direct, 'case');
  await mkdir(dir);
  await direct.request('cases create', { dir, name: 'E4 oracle' });
  await call({ operation: 'cases.nativeOpen', caseId, evidenceId });
  const until = Date.now() + 60_000;
  let published = false;
  while (Date.now() < until) {
    const runtime = (await call<CaseRuntime>({ operation: 'cases.runtime', caseId })).native.find(
      (n) => n.evidenceId === evidenceId,
    );
    const snapshots = nativeVolumeSnapshots.parse(runtime?.record?.snapshots);
    const oracle = nativeVolumeSnapshots.parse(await direct.request('indexes list'));
    if (
      snapshots.some((r) => r.volumeKey === volume && r.indexed) &&
      oracle.some((r) => r.volumeKey === volume && r.indexed)
    ) {
      published = true;
      break;
    }
    await pause();
  }
  assert(published, 'Expected automatic volume index publication in both sessions');
  const matched = await call(lookup);
  assert.equal(matched, png.path);
  diff(
    'indexes files lookup',
    matched,
    await direct.request('indexes files lookup', {
      query: {
        imageId: native.id,
        volId: BigInt(query.volId),
        metaAddr: BigInt(query.metaAddr),
        metaAddrHigh: 0n,
      },
    }),
  );
  await call({ operation: 'cases.nativeLock', caseId, evidenceId, locked: true });
  boundaries.lockDelete = await reject(drop, 'CASE_LOCKED');
  await call({ operation: 'cases.nativeLock', caseId, evidenceId, locked: false });
  await assert.rejects(q('indexes delete', { volumeKey: volume }), /force/);
  diff('indexes delete', await call(drop), await q('indexes delete', { volumeKey: volume }, true));
  assert(
    !nativeVolumeSnapshots
      .parse(await direct.request('indexes list'))
      .some((r) => r.volumeKey === volume),
  );
  const runtime = (await call<CaseRuntime>({ operation: 'cases.runtime', caseId })).native.find(
    (n) => n.evidenceId === evidenceId,
  );
  assert(
    !nativeVolumeSnapshots.parse(runtime?.record?.snapshots).some((r) => r.volumeKey === volume),
  );
  boundaries.ioAuditOnImage = await reject({ operation: 'ios.audit', evidenceId });
  assert.equal((await call<EvidenceInfo>({ operation: 'evidence.info', evidenceId })).id, meta.id);
  await direct.request('cases close');

  const iosId = await add(f.ios);
  const ios = await openDirect(f.ios);
  const findings = await call({ operation: 'ios.audit', evidenceId: iosId });
  assert(iosAuditReport.parse(findings).length > 0);
  diff('ios-backups audit', findings, iosAuditReport.parse(await ios('ios-backups audit')));

  const dockerId = await add(f.docker);
  const d = await openDirect(f.docker);
  const group = (await list(dockerId)).items.find((n) => n.path === 'host-docker:');
  assert(group, 'fixed CLI did not detect synthetic host Docker fixture');
  assert((await list(dockerId, group.path)).items.some((n) => n.path === dockerRoot));
  await d('files list', { parentId: '', pageSize: 100 });
  await d('files list', { parentId: group.path, pageSize: 100 });
  diff(
    'files docker get',
    await call({ operation: 'evidence.dockerStatus', evidenceId: dockerId, rootId: dockerRoot }),
    dockerIndexStatus.parse(await d('files docker get', { rootId: dockerRoot })),
  );
  const built = await call({
    operation: 'evidence.dockerBuild',
    evidenceId: dockerId,
    rootId: dockerRoot,
  });
  assert.equal(dockerIndexStatus.parse(built).ready, true);
  diff(
    'files docker build',
    built,
    dockerIndexStatus.parse(await d('files docker build', { rootId: dockerRoot })),
  );
  assert((await list(dockerId, dockerRoot)).items.some((node) => node.name === 'etc'));

  // caseDir is hidden from both one-shot and JSONL callers at this baseline.
  const dockerCase = join(f.direct, 'docker-case');
  await mkdir(dockerCase);
  await direct.request('cases create', { dir: dockerCase, name: 'E4 Docker scope probe' });
  await call({ operation: 'cases.nativeOpen', caseId, evidenceId: dockerId });
  await list(dockerId);
  await list(dockerId, group.path);
  await assert.rejects(d('files docker get', { rootId: dockerRoot }), /案件已切换/);
  boundaries.dockerCaseOpen = await reject(
    {
      operation: 'evidence.dockerStatus',
      evidenceId: dockerId,
      rootId: dockerRoot,
    },
    'cancelled',
  );
  assert.equal(
    (await call<EvidenceInfo>({ operation: 'evidence.info', evidenceId: dockerId })).sourceFormat,
    'raw',
  );

  assert.equal(Object.keys(compared).length, 12);
  const db = new DatabaseSync(join(f.workspace, 'workspace.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 10);
    assert.deepEqual(
      {
        ...db
          .prepare(
            "SELECT json_extract(record, '$.kind') AS kind, state FROM task_runs WHERE id = ?",
          )
          .get(task.id),
      },
      { kind: 'image-multi-hash', state: 'succeeded' },
    );
  } finally {
    db.close();
  }
  const after = await inspectSourceHashes(f.source);
  assert.deepEqual(after, before);
  await writeFile(
    join(f.root, 'result.json'),
    JSON.stringify(
      {
        cli,
        platform: process.platform,
        arch: process.arch,
        compared,
        boundaries,
        task: state,
        workspaceSchema: 10,
        sourceSha256: { before, after },
      },
      null,
      2,
    ),
  );
  console.log('12/12 · schema v10 · 源样本 SHA-256 不变');
} finally {
  await Promise.all([app.close(), direct.close()]);
}
