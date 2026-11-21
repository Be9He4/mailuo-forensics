import { describe, expect, it } from 'vitest';
import { NativeSearchAdapter, type SearchSession } from '@adapters/native-search';
import type { LovelyCarveSession } from '@adapters/lovelycarve';
import type { EvidenceRecord, SearchRun } from '@contracts';

function searchWithIndexTasks(
  options: { userCancelled?: boolean; manualCancelled?: boolean } = {},
) {
  const controller = new AbortController();
  const automatic = 'snapshot:image:part:0';
  const requests: string[] = [];
  let indexPublished = false;
  const session = {
    async request(command: string, args: Record<string, unknown> = {}) {
      requests.push(command);
      switch (command) {
        case 'indexes volumes list':
          return [{ volumeKey: 'part:0' }];
        case 'tasks list':
          if (options.userCancelled) controller.abort();
          return [{ id: automatic, status: 'running', imageId: 'image' }];
        case 'tasks cancel':
          expect(args.taskId).toBe(automatic);
          return null;
        case 'tasks get':
          if (args.taskId === automatic || options.manualCancelled) return { status: 'cancel' };
          indexPublished = true;
          return { status: 'success' };
        case 'indexes create':
          return null;
        case 'indexes list':
          return indexPublished
            ? [
                {
                  imageId: 'image',
                  volumeKey: 'part:0',
                  indexed: true,
                  stale: false,
                  truncated: false,
                  builtAt: 'test-index',
                },
              ]
            : [];
        default:
          throw new Error(`Unexpected request ${command}`);
      }
    },
  } as unknown as LovelyCarveSession;
  const adapter = new NativeSearchAdapter('', '', () => session);
  const state: SearchSession = {
    session,
    imageId: 'image',
    caseReady: true,
    refreshDirectory: false,
  };
  const promise = adapter.run(
    {} as EvidenceRecord,
    { id: 'search', mode: 'name', query: 'fixture' } as SearchRun,
    state,
    controller.signal,
    () => {},
    async () => {},
    () => {},
  );
  return { promise, requests };
}

describe('search waits for automatic indexes', () => {
  it('checks publication and builds an explicit index after an unsolicited automatic cancellation', async () => {
    const { promise, requests } = searchWithIndexTasks();
    await expect(promise).resolves.toMatchObject({ state: 'succeeded' });
    expect(requests).toEqual([
      'indexes volumes list',
      'tasks list',
      'tasks get',
      'indexes list',
      'indexes create',
      'tasks get',
      'indexes list',
    ]);
  });
  it('preserves user cancellation before starting a new build', async () => {
    const { promise, requests } = searchWithIndexTasks({ userCancelled: true });
    await expect(promise).rejects.toMatchObject({ code: 'TASK_CANCELLED' });
    expect(requests).toContain('tasks cancel');
    expect(requests).not.toContain('indexes create');
  });
  it('preserves explicit build cancellation without attempting another build', async () => {
    const { promise, requests } = searchWithIndexTasks({ manualCancelled: true });
    await expect(promise).rejects.toMatchObject({ code: 'TASK_CANCELLED' });
    expect(requests.filter((command) => command === 'indexes create')).toHaveLength(1);
  });
});
