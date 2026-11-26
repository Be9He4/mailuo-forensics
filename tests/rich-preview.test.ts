import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { previewRange, RichPreviewAdapter } from '../packages/adapters/src/rich-preview';
import { mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { NativeEvidencePort } from '../packages/domain/src/ports';
import { RichPreviewService } from '../packages/modules/rich-preview/src/service';
import { AppError } from '@domain/errors';
import { TaskService } from '../packages/modules/tasks/src/service';
import type { RichPreviewPort } from '../packages/domain/src/ports';
import type { EvidenceRecord, RichPreviewInfo } from '../packages/contracts/src/index';

it('serves exact single ranges including large offsets, and rejects unsatisfiable ranges', () => {
  const size = 9007199254741000n;
  expect(previewRange('bytes=9007199254740993-', size)).toEqual({
    status: 206,
    start: 9007199254740993n,
    end: size - 1n,
  });
  expect(previewRange('bytes=-7', 10n)).toEqual({ status: 206, start: 3n, end: 9n });
  expect(previewRange('bytes=2-200', 10n)).toEqual({ status: 206, start: 2n, end: 9n });
  expect(previewRange(null, 0n)).toEqual({ status: 200, start: 0n, end: -1n });
  for (const range of [
    'bytes=-0',
    'bytes=10-',
    'bytes=5-2',
    'bytes=0-1,3-4',
    'items=0-1',
    'bytes=-',
  ])
    expect(previewRange(range, 10n)).toBeNull();
  expect(previewRange('bytes=0-0', 0n)).toBeNull();
});

it('cancels preparation and revokes a late result instead of publishing success', async () => {
  const tasks = new TaskService(randomUUID, () => new Date().toISOString());
  const e = { id: randomUUID(), caseId: randomUUID(), kind: 'native' } as EvidenceRecord;
  let finish!: (v: RichPreviewInfo) => void;
  let released = 0;
  const port = {
    close: async () => {},
    open: () =>
      new Promise<RichPreviewInfo>((r) => {
        finish = r;
      }),
    release: async () => {
      released++;
    },
    asset: async () => ({ status: 404, headers: {}, body: null }),
  } satisfies RichPreviewPort;
  const service = new RichPreviewService(port, tasks, () => e, randomUUID);
  const created = service.prepare(e.id, 'node');
  expect(() => service.prepare(e.id, 'node')).toThrow();
  await expect(service.release(randomUUID(), created.previewId)).rejects.toThrow('不属于此案件');
  await service.release(e.caseId, created.previewId);
  finish({ id: created.previewId } as RichPreviewInfo);
  await tasks.close();
  expect(tasks.list()[0].state).toBe('cancelled');
  expect(tasks.list()[0].result).toBeUndefined();
  expect(released).toBeGreaterThan(0);
});

it('classifies an acknowledged native export cancellation after removing the copy', async () => {
  const tasks = new TaskService(randomUUID, () => new Date().toISOString());
  const e = { id: randomUUID(), caseId: randomUUID(), kind: 'native' } as EvidenceRecord;
  const port = {
    close: async () => {},
    open: (_id: string, _evidence: EvidenceRecord, _nodeId: string, signal: AbortSignal) =>
      new Promise<RichPreviewInfo>((_resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => reject(new AppError('TASK_CANCELLED', '原生任务已取消')),
          { once: true },
        );
      }),
    release: async () => {},
    asset: async () => ({ status: 404, headers: {}, body: null }),
  } satisfies RichPreviewPort;
  const service = new RichPreviewService(port, tasks, () => e, randomUUID);
  const task = service.prepare(e.id, 'node');
  await service.closeEvidence(e.caseId, e.id);
  await tasks.completion(task.id);
  expect(tasks.list()[0]).toMatchObject({ state: 'cancelled' });
});

it('retains cleanup ownership after a failed release so it can be retried', async () => {
  const tasks = new TaskService(randomUUID, () => new Date().toISOString());
  const e = { id: randomUUID(), caseId: randomUUID(), kind: 'native' } as EvidenceRecord;
  let calls = 0;
  const port: RichPreviewPort = {
    close: async () => {},
    open: async () => ({ id: 'ready' }) as RichPreviewInfo,
    release: async () => {
      if (++calls === 1) throw new Error('cleanup failed');
    },
    asset: async () => ({ status: 404, headers: {}, body: null }),
  };
  const service = new RichPreviewService(port, tasks, () => e, randomUUID);
  const created = service.prepare(e.id, 'node');
  while (tasks.list()[0].state === 'running') await new Promise((r) => setTimeout(r, 0));
  await expect(service.release(e.caseId, created.previewId)).rejects.toThrow('cleanup failed');
  await service.release(e.caseId, created.previewId);
  expect(calls).toBe(2);
});

it('reserves quota before asynchronous setup so concurrent preparations cannot overcommit', async () => {
  const root = await mkdtemp(resolve('.work', 'rich-quota-'));
  let exports = 0;
  const native = {
    context: async () => ({ node: { size: String(3n * 1024n ** 3n), name: 'large.pdf' } }),
    export: async (_e: unknown, _n: unknown, _p: unknown, _s: unknown, signal: AbortSignal) => {
      exports++;
      return new Promise((_resolve, reject) => {
        if (signal.aborted) reject(signal.reason);
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    },
  } as unknown as NativeEvidencePort;
  const adapter = new RichPreviewAdapter(root, native, () => []),
    controller = new AbortController(),
    e = { id: randomUUID(), caseId: randomUUID(), kind: 'native' } as EvidenceRecord;
  const first = adapter.open(randomUUID(), e, 'one', controller.signal, () => {});
  await expect(adapter.open(randomUUID(), e, 'two', controller.signal, () => {})).rejects.toThrow(
    '配额不足',
  );
  controller.abort();
  await expect(first).rejects.toThrow();
  await adapter.close();
  expect(exports).toBeLessThanOrEqual(1);
});
