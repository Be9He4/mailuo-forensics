import { NativeNodeCache } from '@adapters/native-node-cache';
/** Isolated metadata/cache lifecycle checks; real parsing is tested by test:bitlocker:index. */
import { expect, it, vi } from 'vitest';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { AppError } from '@domain/errors';
import type { EvidenceRecord } from '@contracts';

function fixture() {
  const native = new NativeEvidenceAdapter('unused', 'unused');
  const evidence: EvidenceRecord = {
    id: 'e',
    caseId: 'c',
    kind: 'native',
    name: 'fixture',
    sourcePath: 'fixture.img',
    createdAt: 'now',
  };
  const old = {
    id: 'ntfs:part:0:64',
    name: 'empty-file',
    kind: 'file',
    size: '0',
    deleted: false,
    timestamps: { modified: 'original' },
  };
  const session = new LovelyCarveSession('unused');
  const state = {
    session,
    generation: 1,
    identity: 'identity',
    imageId: 'image',
    rootImageId: 'image',
    selectedVolume: 'part:0',
    nodes: new NativeNodeCache<typeof old>(JSON.stringify),
    opened: {
      sourceFormat: 'raw',
      partitions: [{ id: 0, kind: 'Bitlocker', startLba: '2048', lengthLba: '4096' }],
    },
    bde: new Map([[0, { locked: false, metadata: {} }]]),
  };
  state.nodes.set(old.id, old);
  vi.spyOn(native as any, 'state').mockResolvedValue(state);
  vi.spyOn(native as any, 'identity').mockResolvedValue('identity');
  (native as any).sessions.set(evidence.id, state);
  return { native, evidence, old, session, state };
}
it('gets current BitLocker metadata and preserves raw fields instead of copying the pending listing', async () => {
  const { native, evidence, old, session, state } = fixture();
  const fresh = {
    ...old,
    deleted: true,
    timestamps: { modified: 'indexed' },
    futureField: 'preserved',
    path: '/empty-file',
  };
  vi.spyOn(session, 'request').mockResolvedValue(fresh);
  const result = await native.context(evidence, old.id);
  expect(result.node).toMatchObject({
    deleted: true,
    modifiedAt: 'indexed',
    raw: fresh,
    readable: true,
  });
  expect(result.displayPath).toBe('/empty-file');
  expect(state.nodes.get(old.id)).toEqual(fresh);
});
it('propagates a fresh query failure without returning cached metadata', async () => {
  const { native, evidence, old, session } = fixture();
  vi.spyOn(session, 'request').mockRejectedValue(
    new AppError('FILE_NOT_FOUND', 'fixture query failure'),
  );
  await expect(native.context(evidence, old.id)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' });
});
it('does not publish metadata into a replacement session after release during the query', async () => {
  const { native, evidence, old, session, state } = fixture();
  vi.spyOn(session, 'request').mockImplementation(async () => {
    (native as any).sessions.set(evidence.id, { ...state, generation: 2 });
    return { ...old, deleted: true, path: '/empty-file' };
  });
  await expect(native.context(evidence, old.id)).rejects.toMatchObject({
    code: 'ENGINE_SESSION_CLOSED',
  });
  expect(state.nodes.get(old.id)?.deleted).toBe(false);
});
it('retains the existing cached context path for ordinary sources', async () => {
  const { native, evidence, old, session, state } = fixture();
  state.bde.clear();
  const request = vi.spyOn(session, 'request');
  expect((await native.context(evidence, old.id)).node.deleted).toBe(false);
  expect(request).not.toHaveBeenCalled();
});
