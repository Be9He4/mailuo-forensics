import { expect, it } from 'vitest';
import { NativeSearchAdapter } from '@adapters/native-search';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import type { EvidenceRecord, SearchRun } from '@contracts';
const evidence: EvidenceRecord = {
  id: 'e',
  caseId: 'c',
  name: 'synthetic',
  sourcePath: 'C:/synthetic.img',
  kind: 'native',
  createdAt: 'now',
};
const run: SearchRun = {
  id: 's',
  caseId: 'c',
  evidenceId: 'e',
  mode: 'content',
  query: 'x',
  encoding: 'UTF-8',
  state: 'succeeded',
  startedAt: 'now',
  imageId: 'image',
  baseline: {},
};
/** Explicit protocol fixture, not native-engine acceptance. */
class Peer extends LovelyCarveSession {
  sequence = '0';
  task: unknown = { status: 'success' };
  records: unknown[] = [{ searchId: 's', status: 'success', readErrors: 0, truncated: false }];
  override async request(command: string, args: Record<string, unknown> = {}) {
    if (command === 'cases open' || command === 'cases create') return {};
    if (command === 'indexes volumes list') return [{ volumeKey: 'root' }];
    if (command === 'tasks list') return [];
    if (command === 'searches jobs create') return { searchId: args.searchId };
    if (command === 'tasks get') return this.task;
    if (command === 'indexes list')
      return [
        {
          imageId: 'image',
          volumeKey: 'root',
          indexed: true,
          stale: false,
          truncated: false,
          builtAt: 'now',
        },
      ];
    if (command === 'indexes files list')
      return [
        {
          nid: 'deleted',
          name: 'deleted',
          fullPath: '/deleted',
          kind: 'file',
          size: '9',
          isDelete: 1,
        },
        { nid: 'live', name: 'live', fullPath: '/live', kind: 'file', size: '9', isDelete: 2 },
      ];
    if (command === 'searches records list') {
      if (args.searchId && this.sequence !== '0') {
        expect(args.skip).toBe('0');
        expect(args.afterSeq).toBe('99');
      }
      return args.searchId
        ? {
            total: '1',
            items: [
              {
                hitSeq: this.sequence,
                nodeId: 'opaque',
                fileName: 'big',
                filePath: '/big',
                fileSize: '9007199254741999',
                fileOffset: '9007199254740999',
                matchLen: '1',
                encoding: 'UTF-8',
                contextPreview: 'x',
              },
            ],
          }
        : this.records;
    }
    throw new Error(command);
  }
}

it.each([
  [null, '原生引擎未返回搜索任务状态（搜索内容）'],
  [
    { status: 'failed', error: '创建搜索任务记录失败: SQLite error 14' },
    '创建搜索任务记录失败: SQLite error 14',
  ],
])(
  'reports a missing or failed native search task without treating it as no hits',
  async (task, message) => {
    const peer = new Peer('synthetic');
    peer.task = task;
    const adapter = new NativeSearchAdapter('synthetic', 'synthetic', () => peer);
    await expect(
      adapter.run(
        evidence,
        { ...run, state: 'running' },
        { session: peer, imageId: 'image', caseReady: true },
        new AbortController().signal,
        () => {},
        async () => {},
        () => {},
      ),
    ).rejects.toMatchObject({ code: 'SEARCH_FAILED', message });
  },
);
it('keeps native decimal offsets above 2^53 and propagates incomplete reads', async () => {
  const peer = new Peer('synthetic');
  const adapter = new NativeSearchAdapter('synthetic', 'synthetic', () => peer);
  const page = await adapter.page(evidence, run, null, 10);
  expect(page.items[0].offset).toBe('9007199254740999');
  expect(page.partial).toBe(false);
  expect((await adapter.page(evidence, { ...run, state: 'failed' }, null, 10)).partial).toBe(true);
  peer.records = [{ searchId: 's', status: 'success', readErrors: '1', truncated: false }];
  expect((await adapter.page(evidence, run, null, 10)).partial).toBe(true);
});
it('locates by native hit sequence rather than assuming a row offset', async () => {
  const peer = new Peer('synthetic');
  peer.sequence = '100';
  const adapter = new NativeSearchAdapter('synthetic', 'synthetic', () => peer);
  const found = await adapter.find(evidence, run, '100', {
    session: peer,
    imageId: 'image',
    caseReady: true,
  });
  expect(found.id).toBe('100');
});
it('distinguishes expired history from an active search that has not saved hits yet', async () => {
  const peer = new Peer('synthetic');
  peer.records = [];
  const adapter = new NativeSearchAdapter('synthetic', 'synthetic', () => peer);
  expect((await adapter.page(evidence, run, null, 10)).expired).toBe(true);
  expect((await adapter.page(evidence, { ...run, state: 'running' }, null, 10)).expired).toBe(
    false,
  );
});
it('maps index delete status 1 as deleted and 2 as live', async () => {
  const peer = new Peer('synthetic');
  const adapter = new NativeSearchAdapter('synthetic', 'synthetic', () => peer);
  const prepared = await adapter.run(
    evidence,
    { ...run, mode: 'name' },
    { session: peer, imageId: 'image', caseReady: true },
    new AbortController().signal,
    () => {},
    async () => {},
    () => {},
  );
  const page = await adapter.page(evidence, prepared, null, 10, {
    session: peer,
    imageId: 'image',
    caseReady: true,
  });
  expect(page.items.map((h) => h.deleted)).toEqual([true, false]);
});
