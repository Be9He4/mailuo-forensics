import { compareText } from '@domain/event-order';
/** Compare each E5 entry with fixed JSONL and independently generated plaintext. */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { createApplication } from '@application';
import {
  type AppRequest,
  type BitlockerState,
  type CaseRecord,
  type DerivedViewState,
  type EvidenceRecord,
  type FilePage,
  type Preview,
  type TaskRecord,
  type VmkScan,
  encryptedVolume,
  filevaultInventory,
  manualRaid,
  raidStack,
  shadowCopies,
  vmkScan,
  vmkUnlock,
} from '@contracts';
import { makeRaidCryptoFixtures } from './lc-raid-crypto-e5-fixtures';
import { inspectSourceHashes } from './lc-inspect-e4-fixtures';
import { sha256 } from './lc08-lc12-fixtures';

const root = resolve('.');
const cli = process.env.MAILUO_LC_CLI;
assert(cli, 'Set MAILUO_LC_CLI to the fixed baseline CLI');
const f = await makeRaidCryptoFixtures('native');
console.log(f.root);
const before = await inspectSourceHashes(f.sources);
const app = await createApplication({ dataRoot: f.workspace, repoRoot: root, cliPath: cli });
const passed: string[] = [];
const mark = (id: string) => {
  passed.push(id);
  console.log(id);
};

async function call<T = unknown>(request: AppRequest): Promise<T> {
  const res = await app.invoke(request);
  if (!res.ok) assert.fail(`${request.operation}: ${res.error.code}: ${res.error.message}`);
  return res.data as T;
}
async function reject(request: AppRequest, code?: string) {
  const res = await app.invoke(request);
  assert(!res.ok, request.operation);
  if (code) assert.equal(res.error.code, code, res.error.message);
  return res.error;
}
async function wait(task: TaskRecord) {
  for (let i = 0; i < 400; i++) {
    const current = await call<TaskRecord>({ operation: 'tasks.get', taskId: task.id });
    if (!['running', 'cancelling'].includes(current.state)) {
      // Completion also settles the retained exclusive admission permit.
      await delay(20);
      return current;
    }
    await delay(25);
  }
  throw new Error('E5 task deadline exceeded');
}
async function direct<T>(fn: (session: LovelyCarveSession) => Promise<T>) {
  const session = new LovelyCarveSession(cli!, { requireV3: true, repoRoot: root, cwd: f.root });
  try {
    return await fn(session);
  } finally {
    await session.close();
  }
}
const path = (name: string) => join(f.sources, name);
const open = async (session: LovelyCarveSession, name: string) =>
  ((await session.request('images open', { path: path(name) })) as { id: string }).id;
const rawBytes = async (session: LovelyCarveSession, imageId: string, name: string) => {
  const destination = join(f.root, `direct-${name}.raw`);
  await session.request('images export', { imageId, destination, readFaultPolicy: 'strict' });
  return readFile(destination);
};
const rawApp = async (
  evidenceId: string,
  name: string,
  mode: 'source' | 'unlockedPartitions' = 'source',
) => {
  const destination = join(f.root, `app-${name}.raw`);
  const task = await wait(
    await call<TaskRecord>({
      operation: 'evidence.exportRaw',
      evidenceId,
      destination,
      mode,
      readFaultPolicy: 'strict',
    }),
  );
  assert.equal(task.state, 'succeeded', task.error);
  assert.equal(JSON.parse(task.result!).sha256, await sha256(destination));
  return readFile(destination);
};
const oracle = (name: string) => readFile(join(f.oracle, name));
const current = (evidenceId: string) =>
  call<DerivedViewState>({ operation: 'evidence.derivedViews', evidenceId });
const back = async (evidenceId: string) =>
  assert.equal(
    (
      await call<DerivedViewState>({
        operation: 'evidence.selectDerivedView',
        evidenceId,
        viewId: 'original',
      })
    ).current.kind,
    'original',
  );
const release = (evidenceId: string) => call({ operation: 'evidence.closeNative', evidenceId });
const readPage = (evidenceId: string, path = '') =>
  call<FilePage>({ operation: 'files.list', evidenceId, path, page: 0, pageSize: 200 });
const publicFixturePassword = 'lovelycarve-test';
const publicFixtureVmk = '47'.repeat(32);
const publicFixtureRecovery = Array(8).fill('111111').join('-');
let succeeded = false;
try {
  const caseId = (await call<CaseRecord>({ operation: 'cases.create', name: 'E5 synthetic only' }))
    .id;
  const add = async (name: string, owner = caseId) =>
    (
      await call<EvidenceRecord>({
        operation: 'evidence.addNative',
        caseId: owner,
        path: path(name),
      })
    ).id;
  assert(
    (await call<{ id: string; state: string }[]>({ operation: 'engines.probe' })).some(
      (engine) => engine.id === 'lovelycarve' && engine.state === 'available',
    ),
  );
  assert((await call<unknown[]>({ operation: 'engines.modules' })).length);
  for (const [name, scheme, options] of [
    ['luks1.img', 'luks', {}],
    ['luks2.img', 'luks', {}],
    ['veracrypt.hc', 'veracrypt', { pim: 1 }],
    ['hidden.hc', 'veracrypt', { pim: 1, hidden: true }],
    ['corestorage.img', 'filevault', {}],
  ] as const) {
    const evidenceId = await add(name);
    const password = scheme === 'filevault' ? 'synthetic-pass' : publicFixturePassword;
    if (scheme === 'filevault') {
      const expected = await direct(async (s) =>
        filevaultInventory.parse(
          await s.request('filevault get', { imageId: await open(s, name), options: {} }),
        ),
      );
      const actual = await call({ operation: 'filevault.inspect', evidenceId, options: {} });
      assert.deepEqual(actual, expected);
      assert.equal(expected.volumes[0]?.name, 'E5 Synthetic LV');
      mark('LC-102');
    }
    const unlock = {
      operation: 'encryptedVolumes.unlock',
      evidenceId,
      options: { scheme, target: 'newImage', password, ...options },
    } as const;
    const original = (await current(evidenceId)).current.imageId;
    if (name !== 'hidden.hc')
      await reject({
        ...unlock,
        options: { ...unlock.options, password: 'fixture-wrong-password' },
      });
    assert.deepEqual(
      (await current(evidenceId)).views.map((v) => v.kind),
      ['original'],
    );
    assert.equal((await current(evidenceId)).current.imageId, original);
    const expected = await direct(async (s) => {
      const imageId = await open(s, name);
      const result = encryptedVolume.parse(
        await s.request('encrypted-volumes unlock', { imageId, options: unlock.options }),
      );
      const bytes = await rawBytes(s, result.image.id, name);
      return { result, bytes };
    });
    const actual = encryptedVolume.parse(await call(unlock));
    for (const key of [
      'scheme',
      'cipher',
      'encryptionSectorSize',
      'sourceOffset',
      'sourceLength',
      'hidden',
    ] as const)
      assert.equal(actual[key], expected.result[key]);
    assert.equal((await current(evidenceId)).current.imageId, actual.image.id);
    const bytes = await rawApp(evidenceId, name);
    assert(
      bytes.equals(expected.bytes) &&
        bytes.equals(await oracle(scheme === 'filevault' ? name : 'container.img')),
    );
    await back(evidenceId);
    assert.equal((await current(evidenceId)).current.imageId, original);
    if (name === 'luks1.img') {
      await reject({ operation: 'filevault.inspect', evidenceId, options: {} });
      const attached = encryptedVolume.parse(
        await call({
          ...unlock,
          options: {
            ...unlock.options,
            target: 'sourcePartition',
            partitionId: 0,
          },
        }),
      );
      assert.equal(attached.volumeKey, 'part:0');
      assert.equal((await current(evidenceId)).selectedVolume, 'part:0');
      assert(
        (await readPage(evidenceId)).items.some((node) => node.name.toUpperCase() === 'HELLO.TXT'),
      );
      await back(evidenceId);
      assert((await rawApp(evidenceId, 'luks-original')).equals(await readFile(path(name))));
    }
    await release(evidenceId);
  }
  mark('LC-101');

  const shadowId = await add('shadow.img');
  const shadow = await direct(async (s) => {
    const imageId = await open(s, 'shadow.img');
    const volumes = shadowCopies.parse(await s.request('shadow-copies list', { imageId }));
    const partitionId = volumes[0]!.partitionId;
    const image = (await s.request('shadow-copies open', { imageId, partitionId, index: 0 })) as {
      id: string;
    };
    return { volumes, bytes: await rawBytes(s, image.id, 'shadow') };
  });
  assert.equal(shadow.volumes[0]?.shadowCopies[0]?.creationFiletime, '132643644032230304');
  assert.deepEqual(
    await call({ operation: 'shadowCopies.list', evidenceId: shadowId }),
    shadow.volumes,
  );
  mark('LC-105');
  const snapshot = await call<{ id: string }>({
    operation: 'shadowCopies.open',
    evidenceId: shadowId,
    partitionId: shadow.volumes[0]!.partitionId,
    index: 0,
  });
  const shadowView = (await current(shadowId)).current;
  assert.equal(shadowView.kind, 'shadow-copy');
  assert.equal(
    (await call<typeof shadow.volumes>({ operation: 'shadowCopies.list', evidenceId: shadowId }))[0]
      ?.shadowCopies[0]?.openImageId,
    snapshot.id,
  );
  const snapBytes = await rawApp(shadowId, 'shadow');
  assert(snapBytes.equals(shadow.bytes) && snapBytes.equals(await oracle('shadow.img')));
  const shadowRoot = (await readPage(shadowId)).items.find((node) => node.path === 'part:0')?.path;
  const node = (await readPage(shadowId, shadowRoot)).items.find(
    (item) => item.name === 'file-with-12345',
  )!;
  const preview = await call<Preview>({
    operation: 'files.preview',
    evidenceId: shadowId,
    path: node.path,
    offset: '0',
    length: 5,
  });
  assert.equal(preview.text, '12345');
  assert.equal(preview.native?.view?.shadowCopy?.storeId, '11223344-5566-7788-99aa-bbccddeeff00');
  const fileHash = await wait(
    await call<TaskRecord>({ operation: 'files.hash', evidenceId: shadowId, path: node.path }),
  );
  assert.equal(fileHash.state, 'succeeded', fileHash.error);
  const shadowFile = join(f.root, 'snapshot-file.bin');
  const fileExport = await wait(
    await call<TaskRecord>({
      operation: 'files.export',
      evidenceId: shadowId,
      path: node.path,
      destination: shadowFile,
    }),
  );
  assert.equal(fileExport.state, 'succeeded', fileExport.error);
  assert.equal(await readFile(shadowFile, 'utf8'), '12345');
  await back(shadowId);
  await release(shadowId);
  mark('LC-106');

  const a = await add('raid-0.img');
  const b = await add('raid-1.img');
  const other = (await call<CaseRecord>({ operation: 'cases.create', name: 'unrelated' })).id;
  const otherId = await add('raid-1.img', other);
  await reject(
    { operation: 'raid.detect', evidenceId: a, memberEvidenceIds: [a, otherId] },
    'CASE_EVIDENCE',
  );
  await release(otherId);
  const raid = await direct(async (s) => {
    const ids = [await open(s, 'raid-0.img'), await open(s, 'raid-1.img')];
    const detected = raidStack.parse(await s.request('raid detect'));
    const out = manualRaid.parse(
      await s.request('raid assemble', {
        params: {
          member_image_ids: ids,
          level: 1,
          layout: 0,
          chunk_sectors: 8,
          data_offset_sectors: 16,
          missing_slots: [],
        },
      }),
    );
    return { detected, out, bytes: await rawBytes(s, out.imageId, 'raid') };
  });
  const auto = raidStack.parse(
    await call({ operation: 'raid.detect', evidenceId: a, memberEvidenceIds: [a, b] }),
  );
  const geometry = (report: typeof auto) =>
    report.arrays.map(({ setUuid, assembledBytes, level, members }) => ({
      setUuid,
      assembledBytes,
      level,
      slots: members.map((m) => m.slot).sort((a, b) => Number(a) - Number(b)),
      events: members.map((m) => m.events).sort((a, b) => compareText(a ?? '', b ?? '')),
    }));
  assert.deepEqual(geometry(auto), geometry(raid.detected));
  assert.equal(auto.arrays[0]?.members[0]?.events, '9007199254740999');
  assert.equal((await current(a)).current.raid?.basis, 'metadata');
  assert((await rawApp(a, 'auto')).equals(raid.bytes));
  const degraded = raidStack.parse(
    await call({ operation: 'raid.detect', evidenceId: a, memberEvidenceIds: [a] }),
  );
  assert(degraded.arrays.some((array) => array.degradable && !array.assembledImageId));
  const accepted = raidStack.parse(
    await call({
      operation: 'raid.detect',
      evidenceId: a,
      memberEvidenceIds: [a],
      degradedSets: [degraded.arrays[0]!.setUuid],
    }),
  );
  assert(accepted.arrays[0]?.degraded && accepted.arrays[0].assembledImageId);
  mark('LC-009');
  const manual = manualRaid.parse(
    await call({
      operation: 'raid.assemble',
      evidenceId: a,
      geometry: {
        memberEvidenceIds: [a, b],
        level: 1,
        layout: 0,
        chunkSectors: 8,
        dataOffsetSectors: '16',
        missingSlots: [],
      },
    }),
  );
  assert.equal(manual.sizeBytes, raid.out.sizeBytes);
  assert.deepEqual(manual.partitions, raid.out.partitions);
  assert(
    (await rawApp(a, 'raid')).equals(raid.bytes) && raid.bytes.equals(await oracle('raid.img')),
  );
  const raidView = (await current(a)).current;
  assert.deepEqual(raidView.raid?.memberEvidenceIds, [a, b]);
  assert.deepEqual(Object.values(raidView.raid!.memberImageEvidenceIds), [a, b]);
  await back(a);
  await call({ operation: 'evidence.selectDerivedView', evidenceId: a, viewId: raidView.id });
  assert.equal((await current(a)).current.id, raidView.id);
  for (const evidenceId of [a, b]) await release(evidenceId);
  mark('LC-010');

  const evidenceId = await add('bitlocker.img');
  const memoryEvidenceId = await add('memory.img');
  const bitlocker = await call<BitlockerState>({ operation: 'bitlocker.status', evidenceId });
  const partition = bitlocker.partitions.find((part) => part.encrypted)!;
  const partitionId = partition.id;
  const destination = join(f.root, 'bitlocker-export.raw');
  const req = {
    operation: 'bitlocker.exportDecrypted',
    evidenceId,
    partitionId,
    destination,
  } as const;
  await reject(req, 'BITLOCKER_VIEW_REQUIRED');
  const wrongSource = await add('memory.img', other);
  await reject(
    { operation: 'bitlocker.scanVmks', evidenceId, partitionId, memoryEvidenceId: wrongSource },
    'CASE_EVIDENCE',
  );
  await release(wrongSource);
  const bit = await direct(async (s) => {
    const imageId = await open(s, 'bitlocker.img');
    const scan = vmkScan.parse(
      await s.request('bitlocker vmks scan', {
        imageId,
        partitionId,
        memoryPath: path('memory.img'),
      }),
    );
    const unlock = vmkUnlock.parse(
      await s.request('bitlocker vmks unlock', { imageId, partitionId, vmkHex: publicFixtureVmk }),
    );
    const directPath = join(f.root, 'direct-bitlocker.raw');
    const bytes = await s.request('bitlocker export', {
      imageId,
      partitionId,
      destination: directPath,
    });
    return { scan, unlock, bytes: String(bytes), output: await readFile(directPath) };
  });
  const scan = await call<VmkScan>({
    operation: 'bitlocker.scanVmks',
    evidenceId,
    partitionId,
    memoryEvidenceId,
  });
  assert.deepEqual(scan, bit.scan);
  assert(scan.candidates.some((vmk) => vmk.offset === '1337' && vmk.vmkHex === publicFixtureVmk));
  assert.equal(scan.candidates[0]?.recoveryKey, publicFixtureRecovery);
  mark('LC-107');
  const vmkRequest = {
    operation: 'bitlocker.unlockVmk',
    evidenceId,
    partitionId,
    vmkHex: publicFixtureVmk,
  } as const;
  await reject({ ...vmkRequest, vmkHex: 'ff'.repeat(32) });
  assert.equal((await current(evidenceId)).current.kind, 'original');
  assert.deepEqual(await call(vmkRequest), bit.unlock);
  assert.equal(bit.unlock.recoveryKey, publicFixtureRecovery);
  assert.equal((await current(evidenceId)).current.kind, 'bitlocker-unlocked');
  assert.equal((await current(evidenceId)).selectedVolume, `part:${partitionId}`);
  mark('LC-108');
  await reject({ ...req, destination: join(f.workspace, 'out.raw') }, 'WORKSPACE_WRITE');
  await reject({ ...req, destination: path('memory.img') }, 'EVIDENCE_WRITE');
  const started = await call<TaskRecord>(req);
  const finished = await wait(started);
  assert.equal(finished.state, 'succeeded', finished.error);
  const { bytes, sha256: hash, partitionId: receiptPart } = JSON.parse(finished.result!);
  assert.equal(bytes, bit.bytes);
  assert.equal(receiptPart, partitionId);
  assert.equal(hash, await sha256(destination));
  const output = await readFile(destination);
  assert(output.equals(bit.output));
  const ntfs = await oracle('ntfs.img');
  const at = Number(BigInt(partition.startLba) * 512n);
  assert(output.subarray(at, at + ntfs.length).equals(ntfs));
  await reject(req, 'OUTPUT_EXISTS');
  const cancelledPath = join(f.root, 'cancelled.raw');
  const cancelling = await call<TaskRecord>({ ...req, destination: cancelledPath });
  await call({ operation: 'tasks.cancel', taskId: cancelling.id });
  assert.equal((await wait(cancelling)).state, 'cancelled');
  await assert.rejects(stat(cancelledPath), { code: 'ENOENT' });
  assert(!(await readdir(f.root)).some((name) => name.startsWith('.mailuo-stream-')));
  const db = new DatabaseSync(join(f.workspace, 'workspace.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 11);
    const rows = db
      .prepare(
        "SELECT json_extract(record, '$.kind') AS kind, state FROM task_runs WHERE id IN (?, ?) ORDER BY state",
      )
      .all(started.id, cancelling.id);
    assert.deepEqual(
      rows.map((row) => [row.kind, row.state]),
      [
        ['bitlocker-export', 'cancelled'],
        ['bitlocker-export', 'succeeded'],
      ],
    );
  } finally {
    db.close();
  }
  await back(evidenceId);
  await reject(req, 'BITLOCKER_VIEW_REQUIRED');
  mark('LC-109');
  await app.close();
  for (const name of (await readdir(f.workspace)).filter((name) =>
    name.startsWith('workspace.sqlite'),
  )) {
    const data = await readFile(join(f.workspace, name));
    for (const secret of [
      publicFixturePassword,
      publicFixtureVmk,
      'fixture-wrong-password',
      bit.unlock.recoveryKey,
    ].filter(Boolean))
      assert(!data.includes(secret), 'Fixture credential unexpectedly persisted');
  }
  succeeded = true;
} finally {
  await app.close();
  assert.deepEqual(await inspectSourceHashes(f.sources), before);
  await writeFile(
    join(f.root, 'result.json'),
    JSON.stringify(
      {
        succeeded,
        passed,
        schema: succeeded ? 11 : undefined,
        sourceSha256: before,
        sourceUnchanged: true,
      },
      null,
      2,
    ),
  );
}
