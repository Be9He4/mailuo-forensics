import { it, expect, vi } from 'vitest';
import { NativeSearchAdapter } from '@adapters/native-search';
import { partitionView, partitions, type BitlockerSession } from '@adapters/native-bitlocker';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { requestSchema } from '@contracts';
import type { EvidenceRecord, SearchRun } from '@contracts';
const session = new LovelyCarveSession('unused');
it('does not wait for another partition snapshot when searching a ready selected partition', async () => {
  const s = new LovelyCarveSession('unused');
  const requests = vi.spyOn(s, 'request').mockImplementation(async (command) => {
    if (command === 'indexes volumes list')
      return [{ volumeKey: 'part:1' }, { volumeKey: 'part:2' }];
    if (command === 'tasks list')
      return [{ id: 'snapshot:image:part:1', imageId: 'image', status: 'running' }];
    if (command === 'indexes list')
      return [
        {
          imageId: 'image',
          volumeKey: 'part:2',
          indexed: true,
          stale: false,
          truncated: false,
          builtAt: 'now',
        },
      ];
    throw new Error(`unrelated work requested: ${command}`);
  });
  const native = new NativeSearchAdapter('unused', 'unused', () => s);
  const source: EvidenceRecord = {
    id: 'evidence',
    caseId: 'case',
    name: 'synthetic',
    kind: 'native',
    sourcePath: 'synthetic.img',
    createdAt: 'now',
  };
  const run: SearchRun = {
    id: 'run',
    evidenceId: source.id,
    caseId: source.caseId,
    mode: 'name',
    query: 'known',
    encoding: 'UTF-8',
    state: 'running',
    startedAt: 'now',
    baseline: {},
    volumeKey: 'part:2',
  };
  const result = await native.run(
    source,
    run,
    { session: s, imageId: 'image', caseReady: true, refreshDirectory: false },
    new AbortController().signal,
    () => {},
    async () => {},
    () => {},
  );
  expect(result.state).toBe('succeeded');
  expect(result.summary?.indexes).toEqual([
    {
      imageId: 'image',
      volumeKey: 'part:2',
      indexed: true,
      stale: false,
      truncated: false,
      builtAt: 'now',
    },
  ]);
  expect(requests.mock.calls.some(([command]) => command === 'tasks get')).toBe(false);
});
it('binds file provenance to its actual partition, independently of selection, preserving large geometry', () => {
  const state: BitlockerSession = {
    session,
    imageId: 'image',
    rootImageId: 'image',
    selectedVolume: 'part:2',
    opened: {
      sourceFormat: 'raw',
      sectorSize: 512,
      partitions: [
        { id: 1, kind: 'Bitlocker', startLba: '9007199254740993', lengthLba: '9007199254740995' },
        { id: 2, kind: 'Bitlocker', startLba: '2048', lengthLba: '4096' },
      ],
    },
    bde: new Map([
      [1, { locked: false, metadata: { volumeGuid: 'guid-one' } }],
      [2, { locked: false, metadata: { volumeGuid: 'guid-two' } }],
    ]),
  };
  const file = partitionView(state, 'evidence', 'ntfs:part:1:42')!;
  expect(file.partition?.volumeKey).toBe('part:1');
  expect(file.partition?.startLba).toBe('9007199254740993');
  expect(file.id).not.toBe(partitionView(state, 'evidence')?.id);
  state.selectedVolume = 'part:1';
  expect(partitionView(state, 'evidence')).toEqual(file);
  expect(partitionView(state, 'other-evidence')?.id).not.toBe(file.id);
  state.bde!.get(1)!.locked = true;
  expect(partitionView(state, 'evidence', 'ntfs:part:1:42')).toBeUndefined();
  expect(partitions(state)[0].lengthLba).toBe('9007199254740995');
});
it('requires an explicit recovery credential and preserves optional volume scope at the app boundary', () => {
  const evidenceId = '12345678-1234-4234-8234-123456789012';
  expect(
    requestSchema.safeParse({
      operation: 'bitlocker.unlock',
      evidenceId,
      partitionId: 1,
      recoveryPassword: '',
    }).success,
  ).toBe(false);
  expect(
    requestSchema.parse({
      operation: 'searches.start',
      evidenceId,
      mode: 'content',
      query: 'known',
      volumeKey: 'part:1',
    }),
  ).toMatchObject({ volumeKey: 'part:1' });
});
