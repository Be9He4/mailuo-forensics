import { describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApplication } from '@application';
import { DeliveryOutputAdapter, deliveryHtml } from '@adapters/delivery-output';
import { NativeSearchAdapter } from '@adapters/native-search';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import type { LovelyCarveSession } from '@adapters/lovelycarve';
import type {
  AppResponse,
  CaseRecord,
  DeliverySnapshot,
  EvidenceRecord,
  TaskRecord,
  Workspace,
} from '@contracts';
import type { NativeEvidencePort } from '@domain/ports';
import { CaseLifecycleService } from '@modules/cases/src/lifecycle';
import { DeliveryService } from '@modules/delivery/src/service';
import { TaskService } from '@modules/tasks/src/service';

const sha = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function unwrap<T>(response: AppResponse): T {
  if (!response.ok) throw new Error(`${response.error.code}: ${response.error.message}`);
  return response.data as T;
}

describe('memory stability and bounded state', () => {
  it('prunes settled tasks FIFO above maxSettled while retaining active tasks and tasks.get', async () => {
    const tasks = new TaskService(randomUUID, () => '2026-11-21T00:00:00.000Z', [], 3);
    let releaseActive!: (result: string) => void;
    const active = tasks.start(
      'active',
      () => new Promise<string>((resolvePromise) => (releaseActive = resolvePromise)),
    );
    const settledIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const item = tasks.start(`settled-${i}`, async () => `ok-${i}`);
      settledIds.push(item.id);
      await tasks.completion(item.id);
    }

    const listed = tasks.list().map((item) => item.id);
    expect(listed).toContain(active.id);
    expect(tasks.get(active.id)?.state).toBe('running');
    expect(tasks.get(settledIds[0]!)).toBeNull();
    expect(tasks.get(settledIds[1]!)).toBeNull();
    expect(tasks.get(settledIds[2]!)?.state).toBe('succeeded');
    expect(tasks.get(settledIds[4]!)?.state).toBe('succeeded');
    expect(listed).toHaveLength(4);

    releaseActive('done');
    await tasks.completion(active.id);
    expect(tasks.list()).toHaveLength(3);
    expect(tasks.get(settledIds[2]!)).toBeNull();
    expect(tasks.get(active.id)?.state).toBe('succeeded');
  });

  it('keeps closed case task lookup intact even after TaskService evicts settled tasks', async () => {
    const caseA = randomUUID();
    const caseB = randomUUID();
    const tasks = new TaskService(randomUUID, () => '2026-11-21T00:00:00.000Z', [], 1);
    const native = { release: async () => {}, closeCase: async () => {} } as unknown as NativeEvidencePort;
    const lifecycle = new CaseLifecycleService(
      (id) => {
        if (id !== caseA && id !== caseB) throw new Error('missing case');
      },
      () => [],
      native,
      tasks,
      async () => {},
      () => {},
    );

    const firstClose = lifecycle.close(caseA);
    await tasks.completion(firstClose.id);
    for (let i = 0; i < 3; i++) {
      const other = tasks.start(`other-${i}`, async () => 'ok', caseB);
      await tasks.completion(other.id);
    }
    expect(tasks.get(firstClose.id)).toBeNull();

    const repeatedClose = lifecycle.close(caseA);
    expect(repeatedClose).toBeDefined();
    expect(repeatedClose.id).toBe(firstClose.id);
    expect(repeatedClose.state).toBe('succeeded');
    expect(JSON.parse(repeatedClose.result ?? '{}').state).toBe('closed');

    lifecycle.open(caseA);
    const reopenedClose = lifecycle.close(caseA);
    await tasks.completion(reopenedClose.id);
    expect(reopenedClose.id).not.toBe(firstClose.id);
  });

  it('supports workspace.get includeStatic=false and tasks.get polling without dropping contracts', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mailuo-mem-app-'));
    const source = join(root, 'evidence');
    await mkdir(source);
    await writeFile(join(source, 'sample.txt'), 'MAILUO_STATIC_FLAG_TEST\n');
    const app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
    try {
      const full = unwrap<Workspace>(await app.invoke({ operation: 'workspace.get' }));
      expect(full.capabilities).toHaveLength(153);
      expect(Object.keys(full.baseline).length).toBeGreaterThan(0);

      const slim = unwrap<Workspace>(
        await app.invoke({ operation: 'workspace.get', includeStatic: false }),
      );
      expect(slim.capabilities).toEqual([]);
      expect(slim.baseline).toEqual({});

      const c = unwrap<CaseRecord>(await app.invoke({ operation: 'cases.create', name: 'POLL' }));
      const ev = unwrap<EvidenceRecord>(
        await app.invoke({ operation: 'evidence.addDirectory', caseId: c.id, path: source }),
      );
      const started = unwrap<TaskRecord>(
        await app.invoke({ operation: 'files.hash', evidenceId: ev.id, path: 'sample.txt' }),
      );

      let polled: TaskRecord | null = null;
      for (let i = 0; i < 200; i++) {
        polled = unwrap<TaskRecord | null>(
          await app.invoke({ operation: 'tasks.get', taskId: started.id }),
        );
        if (polled && !['running', 'cancelling'].includes(polled.state)) break;
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(polled?.id).toBe(started.id);
      expect(polled?.state).toBe('succeeded');
      expect(polled?.result).toBe(sha('MAILUO_STATIC_FLAG_TEST\n'));

      const missing = unwrap<TaskRecord | null>(
        await app.invoke({ operation: 'tasks.get', taskId: randomUUID() }),
      );
      expect(missing).toBeNull();

      const invalid = await app.invoke({ operation: 'tasks.get', taskId: 'not-a-uuid' });
      expect(invalid.ok).toBe(false);
    } finally {
      await app.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('clears NativeSearchAdapter nameRuns for released evidence', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mailuo-search-clear-'));
    try {
      const evidence: EvidenceRecord = {
        id: randomUUID(),
        caseId: randomUUID(),
        name: 'img',
        sourcePath: join(root, 'fake.img'),
        kind: 'native',
        createdAt: '2026-11-21T00:00:00.000Z',
      };
      const session = {
        async request(command: string) {
          if (command === 'cases create' || command === 'cases open') return {};
          if (command === 'indexes volumes list') return [{ volumeKey: 'part:0' }];
          if (command === 'tasks list') return [];
          if (command === 'indexes list')
            return [
              {
                imageId: 'img-1',
                volumeKey: 'part:0',
                indexed: true,
                stale: false,
                truncated: false,
                builtAt: '2026-11-21T00:00:00.000Z',
              },
            ];
          if (command === 'indexes files list') return [];
          throw new Error(`unexpected command: ${command}`);
        },
        async close() {},
      } as unknown as LovelyCarveSession;

      const adapter = new NativeSearchAdapter(root, 'unused', () => session);
      const searchId = randomUUID();
      const run = await adapter.run(
        evidence,
        {
          id: searchId,
          caseId: evidence.caseId,
          evidenceId: evidence.id,
          mode: 'name',
          query: 'secret',
          encoding: 'UTF-8',
          state: 'running',
          startedAt: '2026-11-21T00:00:00.000Z',
          baseline: {},
        },
        { session, imageId: 'img-1', caseReady: true, refreshDirectory: false },
        new AbortController().signal,
        () => {},
        async () => {},
        () => {},
      );
      expect(run.state).toBe('succeeded');

      const page = await adapter.page(evidence, run, null, 20, {
        session,
        imageId: 'img-1',
        caseReady: true,
      });
      expect(page.items).toEqual([]);

      adapter.clearEvidence(evidence.id);
      await expect(
        adapter.page(evidence, run, null, 20, {
          session,
          imageId: 'img-1',
          caseReady: true,
        }),
      ).rejects.toThrow('文件名历史保存查询条件');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('stream-verifies delivery exports, preserves HTML output, and cleans aborted outputs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mailuo-delivery-stream-'));
    const source = join(root, 'source');
    const out = join(root, 'out');
    await mkdir(source);
    await mkdir(out);
    const repo = new SqliteWorkspaceRepository(join(root, 'workspace'));
    try {
      const time = '2026-11-21T00:00:00.123456789+08:00';
      const caseId = randomUUID();
      const evidenceId = randomUUID();
      const batchId = randomUUID();
      repo.insertCase({ id: caseId, name: `<Tag>&"'中文`, createdAt: time });
      repo.insertEvidence({
        id: evidenceId,
        caseId,
        name: 'ev',
        sourcePath: source,
        kind: 'native',
        createdAt: time,
      });
      for (let i = 0; i < 2; i++) {
        repo.insertFileOperation({
          id: randomUUID(),
          caseId,
          evidenceId,
          mode: 'hash',
          state: 'succeeded',
          startedAt: time,
          finishedAt: time,
          sourcePath: source,
          nodeId: `node-${i}`,
          displayPath: `/f-${i}.txt`,
          result: { sha256: 'a'.repeat(64), bytes: '10', state: 'succeeded' } as any,
          batch: { id: batchId, index: i, total: 2 },
          baseline: { secret: 'should-stay-out' },
        });
      }
      repo.saveSearch({
        id: randomUUID(),
        caseId,
        evidenceId,
        mode: 'content',
        query: 'needle',
        encoding: 'UTF-8',
        state: 'succeeded',
        startedAt: time,
        finishedAt: time,
        imageId: 'img-1',
        baseline: { drop: 'me' },
        summary: {
          searchId: 's-1',
          status: 'success',
          hits: ['should-be-omitted'],
          indexes: [{ imageId: 'img-1', volumeKey: 'part:0', indexed: true, extra: 'drop' }],
        },
      });

      const tasks = new TaskService(randomUUID, () => time);
      let captured!: DeliverySnapshot;
      const service = new DeliveryService(
        repo,
        {
          async export(s) {
            captured = structuredClone(s);
            return 'ok';
          },
        },
        tasks,
        randomUUID,
        () => time,
        sha,
        { application: '脉络智证', version: '0.10.0' },
      );

      const info = service.prepare(caseId);
      service.export(caseId, info.snapshotId, out);
      await tasks.close();

      expect(captured.counts.batches).toBe(1);
      expect(captured.sections.batches[0]?.state).toBe('succeeded');
      expect((captured.sections.searches[0]?.data.summary as any).hits).toBeUndefined();
      expect((captured.sections.searches[0]?.data.summary as any).indexes[0].extra).toBeUndefined();

      const adapter = new DeliveryOutputAdapter(() => repo.listEvidence());
      const res = JSON.parse(
        await adapter.export(captured, out, new AbortController().signal, () => {}),
      );
      const writtenHtml = await readFile(join(res.directory, 'summary.html'), 'utf8');
      expect(writtenHtml).toBe(deliveryHtml(captured));
      expect(writtenHtml).toContain('&lt;Tag&gt;&amp;&quot;&#39;中文');

      const manifest = JSON.parse(await readFile(join(res.directory, 'manifest.json'), 'utf8'));
      for (const file of manifest.files) {
        const bytes = await readFile(join(res.directory, file.name));
        expect(file.bytes).toBe(String(bytes.length));
        expect(file.sha256).toBe(sha(bytes));
      }

      const aborted = new AbortController();
      const abortSnapshot = { ...captured, snapshotId: randomUUID() };
      await expect(
        adapter.export(abortSnapshot, out, aborted.signal, (done) => {
          if (done === '1') aborted.abort();
        }),
      ).rejects.toThrow();
      const incomplete = JSON.parse(
        await readFile(join(out, `mailuo-delivery-${abortSnapshot.snapshotId}`, 'incomplete.json'), 'utf8'),
      );
      expect(incomplete.state).toBe('cancelled');
    } finally {
      repo.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
