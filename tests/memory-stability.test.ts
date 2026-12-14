import { describe, expect, it, vi } from 'vitest';
import { AcquisitionReader } from '@modules/acquisition/src/reader';
import { syntheticReport } from './report-fixture';
import { DatabaseSync } from 'node:sqlite';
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
  SearchHistoryPage,
  SearchRun,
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
    const native = {
      release: async () => {},
      closeCase: async () => {},
    } as unknown as NativeEvidencePort;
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
    const app = await createApplication({
      dataRoot: join(root, 'workspace'),
      repoRoot: resolve('.'),
    });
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
      const expectedEntry = JSON.stringify(captured.sections.case[0], null, 2)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
      expect(writtenHtml).toContain('<article><pre>' + expectedEntry + '</pre></article>');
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
        await readFile(
          join(out, `mailuo-delivery-${abortSnapshot.snapshotId}`, 'incomplete.json'),
          'utf8',
        ),
      );
      expect(incomplete.state).toBe('cancelled');
    } finally {
      repo.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});

it('drops empty admission buckets without losing another request or its close barrier', async () => {
  const tasks = new TaskService(randomUUID, () => '2026-11-30T00:00:00.000Z');
  const native = { release: async () => {} } as unknown as NativeEvidencePort;
  const lifecycle = new CaseLifecycleService(
    () => {},
    () => [],
    native,
    tasks,
    async () => {},
    () => {},
  );
  const admitted = Reflect.get(lifecycle, 'admitted') as Map<string, Set<unknown>>;
  for (let round = 0; round < 40; round++) {
    const caseId = randomUUID();
    const leaveFirst = lifecycle.enter(caseId);
    const leaveSecond = lifecycle.enter(caseId);
    leaveFirst();
    expect(admitted.get(caseId)?.size).toBe(1);
    leaveSecond();
    const leaveLast = lifecycle.enter(caseId);
    leaveSecond(); // A stale release must not remove the current admission bucket.
    expect(admitted.get(caseId)?.size).toBe(1);
    const close = lifecycle.close(caseId);
    await Promise.resolve();
    expect(tasks.get(close.id)?.state).toBe('running');
    leaveLast();
    await tasks.completion(close.id);
    expect(admitted.size).toBe(0);
    expect(tasks.get(close.id)?.state).toBe('succeeded');
  }
});

it('pages full saved search records across close, with stable ordering and evidence isolation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mailuo-search-memory-'));
  const caseId = randomUUID(),
    evidenceId = randomUUID(),
    otherEvidence = randomUUID();
  const createdAt = '2026-11-30T00:00:00.000Z';
  const repo = new SqliteWorkspaceRepository(dir);
  try {
    repo.insertCase({ id: caseId, name: 'case', createdAt });
    for (const id of [evidenceId, otherEvidence]) {
      repo.insertEvidence({
        id,
        caseId,
        name: id,
        createdAt,
        kind: 'native',
        sourcePath: join(dir, id),
      });
      for (let i = 0; i < 41; i++)
        repo.saveSearch({
          id: randomUUID(),
          caseId,
          evidenceId: id,
          mode: 'content',
          state: 'succeeded',
          query: String(i),
          encoding: 'UTF-8',
          startedAt: createdAt,
          baseline: { preserved: 'x'.repeat(1024) },
          summary: { searchId: String(i) },
        });
    }
  } finally {
    repo.close();
  }
  const app = await createApplication({ dataRoot: dir, repoRoot: resolve('.') });
  try {
    const close = unwrap<TaskRecord>(await app.invoke({ operation: 'cases.close', caseId }));
    for (let i = 0; i < 30; i++) {
      const task = unwrap<TaskRecord | null>(
        await app.invoke({ operation: 'tasks.get', taskId: close.id }),
      );
      if (task?.finishedAt) {
        expect(task.state).toBe('succeeded');
        break;
      }
      if (i === 29) throw new Error('case did not close');
      await new Promise((done) => setTimeout(done, 5));
    }
    const full = unwrap<SearchRun[]>(
      await app.invoke({ operation: 'searches.history', evidenceId }),
    );
    expect(full).toHaveLength(41);
    expect(full[0].query).toBe('40');
    for (let page = 0; page < 6; page++) {
      const output = unwrap<SearchHistoryPage>(
        await app.invoke({
          operation: 'searches.historyPage',
          evidenceId,
          page,
          pageSize: 10,
        }),
      );
      expect(output).toEqual({ items: full.slice(page * 10, (page + 1) * 10), total: 41 });
    }
    const missing = await app.invoke({
      operation: 'searches.historyPage',
      evidenceId: randomUUID(),
      page: 0,
      pageSize: 10,
    });
    expect(missing).toMatchObject({ ok: false, error: { code: 'EVIDENCE_NOT_FOUND' } });
    const invalid = await app.invoke({
      operation: 'searches.historyPage',
      evidenceId,
      page: 0,
      pageSize: 101,
    });
    expect(invalid).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST' } });
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it('rolls back a failed delivery row visitor and reopens the transaction without changing raw source bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mailuo-delivery-visit-'));
  const repo = new SqliteWorkspaceRepository(dir);
  const id = randomUUID();
  try {
    repo.insertCase({ id, name: '事务回归', createdAt: '2026-11-30T00:00:00.000Z' });
    const expected = repo.deliveryRows(id);
    expect(expected.records).toHaveLength(1);
    expect(() =>
      repo.visitDeliveryRows(id, () => {
        throw new Error('visitor failed');
      }),
    ).toThrow('visitor failed');
    const records: typeof expected.records = [];
    expect(repo.visitDeliveryRows(id, (row) => records.push(row))).toBe(11);
    expect(records).toEqual(expected.records);
  } finally {
    repo.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it('sends lightweight task rows to workspace polling without changing detailed task lookup', async () => {
  const large = 'baseline'.repeat(5000);
  const startedAt = '2026-11-30T00:00:00.000Z';
  const tasks = new TaskService(randomUUID, () => startedAt, [
    {
      id: 'file',
      title: 'export',
      state: 'succeeded',
      startedAt,
      progress: '64',
      fileOperation: { destination: '/export/sample', baseline: large } as NonNullable<
        TaskRecord['fileOperation']
      >,
    },
    {
      id: 'evidence',
      title: 'hash',
      state: 'succeeded',
      startedAt,
      progress: '64',
      evidenceOperation: { baseline: large } as NonNullable<TaskRecord['evidenceOperation']>,
      result: 'digest',
    },
  ]);
  expect(tasks.list(false)).toEqual([
    {
      id: 'evidence',
      title: 'hash',
      state: 'succeeded',
      startedAt,
      progress: '64',
      result: 'digest',
    },
    {
      id: 'file',
      title: 'export',
      state: 'succeeded',
      startedAt,
      progress: '64',
      fileDestination: '/export/sample',
    },
  ]);
  expect(tasks.list()).toEqual([tasks.get('evidence'), tasks.get('file')]);
  expect(tasks.get('file')?.fileOperation?.baseline).toBe(large);
  expect(tasks.get('evidence')?.evidenceOperation?.baseline).toBe(large);
});

it('omits baseline only from the summary projection, preserving exact numeric tokens and raw digest', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mailuo-delivery-projection-'));
  const repo = new SqliteWorkspaceRepository(dir);
  const caseId = randomUUID(),
    evidenceId = randomUUID(),
    searchId = randomUUID();
  const time = '2026-11-30T00:00:00.000Z';
  try {
    repo.insertCase({ id: caseId, name: 'case', createdAt: time });
    repo.insertEvidence({
      id: evidenceId,
      caseId,
      name: 'source',
      sourcePath: join(dir, 'source'),
      kind: 'native',
      createdAt: time,
    });
    const text = ` { "id":"${searchId}","caseId":"${caseId}","evidenceId":"${evidenceId}","state":"succeeded","summary":{"indexes":[{"sourceVolumeSize":18446744073709551615}]},"baseline":{"large":"${'x'.repeat(32768)}"} } `;
    const write = new DatabaseSync(join(dir, 'workspace.sqlite'));
    try {
      write.prepare('INSERT INTO search_runs VALUES (?,?,?)').run(searchId, evidenceId, text);
    } finally {
      write.close();
    }
    const tasks = new TaskService(randomUUID, () => time);
    const service = new DeliveryService(
      repo,
      {
        async export() {
          throw new Error('unused');
        },
      },
      tasks,
      randomUUID,
      () => time,
      sha,
      {},
    );
    const info = service.prepare(caseId);
    const page = service.page(caseId, info.snapshotId, 'searches', 0, 10);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      reference: { id: searchId, recordSha256: sha(text), encoding: 'stored-utf8' },
      data: { summary: { indexes: [{ sourceVolumeSize: '18446744073709551615' }] } },
    });
    expect(page.items[0].data).not.toHaveProperty('baseline');
    expect(repo.deliveryRows(caseId).records.find((row) => row.id === searchId)?.text).toBe(text);
  } finally {
    repo.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it('serializes case documents without keeping the last successful result on the queue tail', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-case-queue-'));
  try {
    const id = randomUUID();
    const stores = [
      new (await import('@adapters/investigation-store')).WorkspaceInvestigationStore(root),
      new (await import('@adapters/assistant-store')).WorkspaceAssistantStore(root),
      new (await import('@adapters/memory-store')).WorkspaceMemoryStore(root),
    ];
    for (const store of stores) {
      await expect(
        store.update(id, () => {
          throw Error('failed write');
        }),
      ).rejects.toThrow('failed write');
      expect((await store.read(id)).caseId).toBe(id);
      // Deterministic: a fulfilled promise retains its value even after GC and case close.
      await expect(Reflect.get(store, 'pending')).resolves.toBeUndefined();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('preserves risky numeric tokens in delivery JSON, including fractions with exponents', async () => {
  const { parseLosslessJson } = await import('@domain/json');
  expect(parseLosslessJson('  -18446744073709551615')).toBe('-18446744073709551615');
  expect(parseLosslessJson('{"a":[1.234e20, -1E999, 9007199254740992.5],"b":42}')).toEqual({
    a: ['1.234e20', '-1E999', '9007199254740992.5'],
    b: 42,
  });
  expect(parseLosslessJson('[0.025,999999999999999]')).toEqual([0.025, 999999999999999]);
  expect(() => parseLosslessJson('[1.0]', true)).toThrow();
});

it('invalidates only the closed case’s populated synthesis, assistant and WeChat snapshots', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-close-snapshots-'));
  const app = await createApplication({
    dataRoot: join(root, 'workspace'),
    repoRoot: resolve('.'),
  });
  const call = async <T>(request: import('@contracts').AppRequest) =>
    unwrap<T>(await app.invoke(request));
  try {
    async function setup(name: string) {
      const path = join(root, name);
      await mkdir(path);
      const file = 'MicroMsg.db';
      const db = new DatabaseSync(join(path, file));
      try {
        db.exec('CREATE TABLE Contact(UserName TEXT)');
      } finally {
        db.close();
      }
      const { id: caseId } = await call<CaseRecord>({ operation: 'cases.create', name });
      const { id: evidenceId } = await call<EvidenceRecord>({
        operation: 'evidence.addDirectory',
        caseId,
        path,
      });
      await call({
        operation: 'investigation.change',
        caseId,
        change: { kind: 'add', target: { kind: 'file', evidenceId, nodeId: file } },
      });
      const { items } = await call<import('@contracts').InvestigationDocument>({
        operation: 'investigation.get',
        caseId,
      });
      const preview = await call<import('@contracts').AssistantPreview>({
        operation: 'assistant.preview',
        caseId,
        kind: 'report',
        keys: ['item:' + items[0].id],
        redact: false,
      });
      const scan = await call<import('@contracts').WechatScan>({
        operation: 'wechat.scan',
        evidenceId,
      });
      expect(scan.candidates).toHaveLength(1);
      const { snapshotId } = await call<{ snapshotId: string }>({
        operation: 'synthesis.capture',
        caseId,
      });
      return {
        caseId,
        generate: () => call({ operation: 'assistant.generate', caseId, previewId: preview.id }),
        correlate: () =>
          call({
            operation: 'synthesis.correlate',
            caseId,
            snapshotId,
            windowSeconds: 30,
            includeNotes: false,
          }),
        prepare: () =>
          call({
            operation: 'wechat.prepare',
            evidenceId,
            scanId: scan.id,
            nodeId: scan.candidates[0].nodeId,
          }),
      };
    }
    const first = await setup('first'),
      other = await setup('other');
    const close = await call<TaskRecord>({ operation: 'cases.close', caseId: first.caseId });
    await expect
      .poll(
        async () => (await call<TaskRecord>({ operation: 'tasks.get', taskId: close.id })).state,
      )
      .toBe('succeeded');
    await call({ operation: 'cases.open', caseId: first.caseId });
    await expect(first.correlate()).rejects.toThrow('SYNTHESIS_STALE');
    await expect(first.generate()).rejects.toThrow('ASSISTANT_CONFIRMATION');
    await expect(first.prepare()).rejects.toThrow('WECHAT_STALE');
    await expect(other.correlate()).resolves.toHaveProperty('runId');
    await expect(other.generate()).resolves.toHaveProperty('items');
    expect(
      (
        await call<import('@contracts').InvestigationDocument>({
          operation: 'investigation.get',
          caseId: first.caseId,
        })
      ).items,
    ).toHaveLength(1);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

it.each(['UTF-8', 'UTF-16le'] as const)(
  'keeps the legacy TEXT and digest contract when projecting a %s database',
  async (encoding) => {
    const dir = await mkdtemp(join(tmpdir(), 'mailuo-delivery-encoding-'));
    const path = join(dir, 'workspace.sqlite');
    const setup = new DatabaseSync(path);
    try {
      setup.exec(encoding === 'UTF-8' ? 'PRAGMA encoding="UTF-8"' : 'PRAGMA encoding="UTF-16le"');
      setup.exec('CREATE TABLE fixture_metadata (value TEXT)');
    } finally {
      setup.close();
    }
    const repo = new SqliteWorkspaceRepository(dir);
    const caseId = randomUUID(),
      evidenceId = randomUUID(),
      id = randomUUID();
    const createdAt = '2026-12-01T00:00:00.000Z';
    const record = ' {"name":"证物📁", "baseline":{"bytes":18446744073709551615}} ';
    try {
      repo.insertCase({ id: caseId, name: '合成案件', createdAt });
      repo.insertEvidence({
        id: evidenceId,
        caseId,
        sourcePath: join(dir, 'sample'),
        kind: 'native',
        name: '源',
        createdAt,
      });
      const db = new DatabaseSync(path);
      try {
        expect(db.prepare('PRAGMA encoding').get()?.encoding).toBe(encoding);
        db.prepare('INSERT INTO search_runs VALUES (?,?,?)').run(id, evidenceId, record);
        if (encoding === 'UTF-8') {
          // TEXT can contain malformed UTF-8 in an inherited database. Preserve
          // the legacy SQLite reader's replacement character when computing the digest.
          db.prepare("INSERT INTO search_runs VALUES (?, ?, CAST(x'FF' AS TEXT))").run(
            randomUUID(),
            evidenceId,
          );
        }
      } finally {
        db.close();
      }
      const seen: string[] = [];
      repo.visitDeliveryRows(caseId, (row) => {
        if (row.table !== 'search_runs') return;
        const valid = row.id === id;
        const original = valid ? record : '\uFFFD';
        expect(row.text).toBe(original);
        expect(row.recordSha256 ?? sha(row.text)).toBe(sha(original));
        if (valid) expect(row.projectedText).not.toContain('baseline');
        if (!valid || encoding !== 'UTF-8') expect(row.recordSha256).toBeUndefined();
        seen.push(row.text);
      });
      expect(seen.sort()).toEqual(encoding === 'UTF-8' ? [record, '\uFFFD'] : [record]);
    } finally {
      repo.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);

it('releases the populated acquisition report reader through cases.close', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-close-report-'));
  const app = await createApplication({
    dataRoot: join(root, 'workspace'),
    repoRoot: resolve('.'),
  });
  let reader: AcquisitionReader | undefined;
  const original = AcquisitionReader.prototype.summary;
  const observe = vi.spyOn(AcquisitionReader.prototype, 'summary').mockImplementation(function (
    this: AcquisitionReader,
    ...args
  ) {
    reader = this;
    return original.apply(this, args);
  });
  try {
    const { id: caseId } = unwrap<CaseRecord>(
      await app.invoke({ operation: 'cases.create', name: 'Report cache' }),
    );
    const path = join(root, 'report.json');
    await writeFile(path, JSON.stringify(syntheticReport()));
    const { id: reportId } = unwrap<{ id: string }>(
      await app.invoke({ operation: 'acquisition.import', caseId, path }),
    );
    unwrap(await app.invoke({ operation: 'acquisition.summary', caseId, reportId }));
    expect(reader && Reflect.get(reader, 'cache')).toMatchObject({
      raw: expect.any(String),
      doc: expect.any(Object),
    });
    const task = unwrap<TaskRecord>(await app.invoke({ operation: 'cases.close', caseId }));
    await expect
      .poll(
        async () =>
          unwrap<TaskRecord>(await app.invoke({ operation: 'tasks.get', taskId: task.id })).state,
      )
      .toBe('succeeded');
    expect(reader && Reflect.get(reader, 'cache')).toBeUndefined();
  } finally {
    observe.mockRestore();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
