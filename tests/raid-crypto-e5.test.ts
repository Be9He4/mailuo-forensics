import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createApplication } from '@application';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { assertRaidCryptoFile } from '@adapters/native-raid-crypto';
import { AppError } from '@domain/errors';
import type { NativeEvidencePort } from '@domain/ports';
import {
  type CaseRecord,
  type EvidenceRecord,
  type TaskRecord,
  type Workspace,
  requestSchema,
  filevaultInventory,
  shadowCopies,
  vmkScan,
  manualRaid,
  raidGeometry,
  raidStack,
  derivedImage,
  encryptedVolume,
  nativeUnsigned,
  vmkUnlock,
} from '@contracts';

const evidenceId = 'primary';
const members = ['left', 'right'];
const geometry = {
  memberEvidenceIds: members,
  level: 1,
  layout: 0,
  chunkSectors: 0,
  dataOffsetSectors: '18446744073709551615',
};
const vmk = 'ab'.repeat(32);
const fixtures = [
  ['filevault.inspect', { options: { offset: '9007199254740993' } }],
  ['encryptedVolumes.unlock', { options: { scheme: 'veracrypt', pim: 1, password: 'fixture' } }],
  ['shadowCopies.list', {}],
  ['shadowCopies.open', { partitionId: 0, index: 0 }],
  ['bitlocker.scanVmks', { partitionId: 0, memoryEvidenceId: 'seen' }],
  ['bitlocker.unlockVmk', { partitionId: 0, vmkHex: vmk }],
  ['bitlocker.exportDecrypted', { partitionId: 0, destination: '/tmp/fixture.raw' }],
  ['raid.detect', { memberEvidenceIds: members, degradedSets: ['known-md-id'] }],
  ['raid.assemble', { geometry }],
] as const;
describe('E5 bridge contracts', () => {
  it.each(fixtures)(
    'admits %s by evidence ID without accepting arbitrary source paths',
    (operation, args) => {
      expect(requestSchema.safeParse({ operation, evidenceId, ...args }).success).toBe(true);
      expect(
        requestSchema.safeParse({ operation, evidenceId, ...args, memoryPath: '/proc/kcore' })
          .success,
      ).toBe(false);
    },
  );
  it('checks exact u64 fields without rounding and rejects contradictory geometry', () => {
    expect(raidGeometry.parse(geometry).dataOffsetSectors).toBe('18446744073709551615');
    expect(
      raidGeometry.safeParse({ ...geometry, dataOffsetSectors: '18446744073709551616' }).success,
    ).toBe(false);
    for (const bad of [
      { memberEvidenceIds: ['left', 'left'] },
      { missingSlots: [3] },
      { missingSlots: [0, 1] },
      { level: 5, layout: 42, memberEvidenceIds: ['a', 'b', 'c'], chunkSectors: 8 },
    ])
      expect(raidGeometry.safeParse({ ...geometry, ...bad }).success).toBe(false);
    expect(
      manualRaid.parse({
        imageId: 'array',
        sizeBytes: '9007199254740993',
        partitions: [{ startLba: 0, lengthLba: '18446744073709551615' }],
      }),
    ).toMatchObject({
      sizeBytes: '9007199254740993',
      partitions: [{ startLba: '0', lengthLba: '18446744073709551615' }],
    });
  });
  it('normalizes derived geometry, and rejects incomplete native responses', () => {
    const image = {
      id: 'child',
      sourceFormat: 'decrypted',
      sizeBytes: 65536,
      sectorSize: 512,
      partitions: [{ id: 0, kind: 'fat12', startLba: 0, lengthLba: 128 }],
    };
    expect(derivedImage.parse(image).partitions[0]?.lengthLba).toBe('128');
    const unlocked = {
      image,
      scheme: 'luks',
      cipher: 'fixture',
      sourceOffset: 0,
      sourceLength: 69632,
      hidden: false,
      encryptionSectorSize: 512,
    };
    expect(encryptedVolume.parse(unlocked).sourceLength).toBe('69632');
    expect(
      encryptedVolume.safeParse({ ...unlocked, sourceOffset: Number.MAX_SAFE_INTEGER + 1 }).success,
    ).toBe(false);
    expect(
      raidStack.safeParse({
        images: [],
        volumeGroups: [],
        arrays: [],
        filesystems: [],
        diagnostics: [],
      }).success,
    ).toBe(true);
    expect(raidStack.safeParse({ arrays: [] }).success).toBe(false);
    expect(
      vmkUnlock.safeParse({
        status: { locked: false, sizeBytes: 512, encryptionMethod: null },
        recoveryKey: '',
      }).success,
    ).toBe(true);
    expect(nativeUnsigned.safeParse('18446744073709551615').success).toBe(true);
    expect(nativeUnsigned.safeParse('18446744073709551616').success).toBe(false);
  });
  it('normalizes source FILETIME and candidate offsets, rejects malformed secret replies', () => {
    const candidate = {
      offset: '18446744073709551615',
      typeFlag: 5,
      keyType: 32,
      vmkHex: vmk,
      recoveryKey: null,
      alreadyTried: false,
    };
    expect(vmkScan.parse({ partitionId: 0, candidates: [candidate] }).candidates[0]?.offset).toBe(
      candidate.offset,
    );
    expect(
      vmkScan.safeParse({ partitionId: 0, candidates: [{ ...candidate, vmkHex: 'bad' }] }).success,
    ).toBe(false);
    expect(vmkUnlock.safeParse({ status: { locked: true }, recoveryKey: '' }).success).toBe(false);
    expect(
      shadowCopies.parse([
        {
          partitionId: 0,
          volumeSize: 2048,
          error: null,
          shadowCopies: [
            {
              index: 0,
              storeId: 'store',
              creationFiletime: '132643644032230304',
              createdUnixMs: -10,
              volumeSize: 2048,
              openImageId: null,
              unavailableReason: null,
            },
          ],
        },
      ])[0]?.shadowCopies[0],
    ).toMatchObject({ createdUnixMs: '-10', volumeSize: '2048' });
    expect(filevaultInventory.safeParse({ volumes: [] }).success).toBe(false);
  });
});

it('checks secondary source ownership and removal before invoking the native port, and handles locked export', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-e5-gate-'));
  const work = join(root, 'work');
  const mocked = vi.fn(async () => {
    throw new AppError('BITLOCKER_VIEW_REQUIRED', 'locked');
  });
  let finishHash!: () => void;
  let startHash!: () => void;
  const hash = new Promise<void>((resolve) => {
    finishHash = resolve;
  });
  const ran = new Promise<void>((resolve) => {
    startHash = resolve;
  });
  const inspectTools = vi.fn(async (_record: EvidenceRecord, request: { operation: string }) => {
    if (request.operation === 'evidence.multiHash') {
      startHash();
      await hash;
      throw new AppError('END_FIXTURE', 'fixture task ended');
    }
    throw new AppError(
      'UNEXPECTED_CALL',
      'iOS audit reached the adapter while a hash held the source',
    );
  });
  const native = {
    raidCrypto: mocked,
    inspectTools,
    sessionToken: async () => 'stable',
    register: async (path: string) => ({
      root: path,
      name: path,
      sourceFingerprint: {
        kind: 'file',
        device: '1',
        fileId: path,
        size: '10',
        mtimeNs: '0',
        origin: 'registered',
        capturedAt: '',
        path,
      },
    }),
    open: async () => {},
    close: async () => {},
    release: async () => {},
  } as unknown as NativeEvidencePort;
  const app = await createApplication({
    dataRoot: work,
    repoRoot: resolve('.'),
    nativePort: native,
  });
  async function call<T>(request: unknown) {
    const r = await app.invoke(request);
    if (!r.ok) throw new Error(r.error.code);
    return r.data as T;
  }
  try {
    const a = await call<CaseRecord>({ operation: 'cases.create', name: 'registered' });
    const b = await call<CaseRecord>({ operation: 'cases.create', name: 'unrelated' });
    const add = async (caseId: string, name: string) => {
      const path = join(root, name);
      await writeFile(path, 'synthetic');
      return call<EvidenceRecord>({ operation: 'evidence.addNative', caseId, path });
    };
    const primary = await add(a.id, 'primary.img');
    const secondary = await add(b.id, 'other.img');
    const local = await add(a.id, 'memory.img');
    await expect(
      call({
        operation: 'bitlocker.scanVmks',
        evidenceId: primary.id,
        partitionId: 0,
        memoryEvidenceId: secondary.id,
      }),
    ).rejects.toThrow('CASE_EVIDENCE');
    await expect(
      call({ operation: 'raid.detect', evidenceId: primary.id, memberEvidenceIds: [secondary.id] }),
    ).rejects.toThrow('CASE_EVIDENCE');
    await call({ operation: 'evidence.detach', evidenceId: local.id, caseId: a.id });
    await expect(
      call({
        operation: 'bitlocker.scanVmks',
        evidenceId: primary.id,
        partitionId: 0,
        memoryEvidenceId: local.id,
      }),
    ).rejects.toThrow('EVIDENCE_DETACHED');
    expect(mocked).not.toHaveBeenCalled();
    expect(() =>
      assertRaidCryptoFile({ ...primary, sourcePath: '/proc/self/mem' }, a.id),
    ).toThrow();
    await expect(
      call({
        operation: 'bitlocker.exportDecrypted',
        evidenceId: primary.id,
        partitionId: 0,
        destination: join(root, 'missing.raw'),
      }),
    ).rejects.toThrow('BITLOCKER_VIEW_REQUIRED');
    expect((await call<Workspace>({ operation: 'workspace.get' })).tasks).toHaveLength(0);
    await call({ operation: 'evidence.multiHash', evidenceId: primary.id, algorithms: ['sha256'] });
    await ran;
    await expect(call({ operation: 'ios.audit', evidenceId: primary.id })).rejects.toThrow(
      'CASE_BUSY',
    );
    expect(inspectTools).toHaveBeenCalledTimes(1);
  } finally {
    finishHash();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

it('rebuilds interrupted export and hash records with their original journal kind', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-e5-journal-'));
  const dbroot = join(root, 'workspace');
  await mkdir(dbroot);
  const repo = new SqliteWorkspaceRepository(dbroot);
  const time = '2026-11-24T00:00:00.000Z';
  repo.insertCase({ id: 'case', name: 'recovery', createdAt: time });
  const kinds = ['image-export', 'image-multi-hash', 'bitlocker-export'] as const;
  const runs = kinds.map((kind) => ({ kind, id: randomUUID() }));
  for (const { id, kind } of runs) {
    const run = {
      id,
      kind,
      title: kind,
      caseId: 'case',
      evidenceId: 'e',
      ownerPid: process.pid,
      startedAt: time,
      progress: '11',
      resumable: false,
    } as const;
    repo.taskJournal.begin({ ...run, state: 'running' });
    repo.taskJournal.finish({ ...run, state: 'interrupted', finishedAt: time });
  }
  repo.close();
  const app = await createApplication({ dataRoot: dbroot, repoRoot: resolve('.') });
  try {
    for (const { id, kind } of runs) {
      const r = await app.invoke({ operation: 'tasks.get', taskId: id });
      expect(r.ok && (r.data as TaskRecord)).toMatchObject({
        journalKind: kind,
        state: 'interrupted',
        cancellable: false,
      });
    }
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
