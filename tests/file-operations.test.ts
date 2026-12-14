import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { createApplication, type Application } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { BatchOutputAdapter } from '@adapters/batch-output';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { LocalDirectoryAdapter } from '@adapters/local-directory';
import { EvidenceService } from '@modules/evidence/src/service';
import { FileOperationService } from '@modules/evidence/src/file-operations';
import { AppError } from '@domain/errors';
import type {
  AppResponse,
  CaseRecord,
  EvidenceRecord,
  FileOperationPage,
  NativeFileResult,
  TaskRecord,
  Workspace,
} from '@contracts';

function data<T>(response: AppResponse): T {
  if (!response.ok) throw new Error(response.error.message);
  return response.data as T;
}
let root: string,
  source: string,
  workspace: string,
  app: Application,
  native: ControlledNative,
  evidence: EvidenceRecord,
  caseId: string;
const bytes = Buffer.from('SYNTHETIC FILE JOB RESULT');
/** Explicit unit-test double: covers app lifecycle and real SQLite, not native parsing. */
class ControlledNative extends NativeEvidenceAdapter {
  override async sessionToken() {
    return 'synthetic-session-1';
  }
  override async context(record: EvidenceRecord, nodeId: string) {
    return {
      source: {
        engine: 'lovelycarve' as const,
        evidenceId: record.id,
        imageId: 'synthetic',
        nodeId,
        sourcePath: record.sourcePath,
      },
      node: {
        name: 'known.bin',
        path: nodeId,
        kind: 'file' as const,
        size: String(bytes.length),
        modifiedAt: '',
        deleted: true,
        readable: true,
      },
      engine: { fixture: true },
    };
  }
  behavior?: (signal: AbortSignal, result: NativeFileResult) => Promise<NativeFileResult>;
  override async open() {}
  override async hash(
    record: EvidenceRecord,
    nodeId: string,
    signal: AbortSignal,
  ): Promise<NativeFileResult> {
    const result: NativeFileResult = {
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: String(bytes.length),
      outputVerified: false,
      readFaults: {},
      source: {
        engine: 'lovelycarve',
        evidenceId: record.id,
        imageId: 'synthetic',
        nodeId,
        sourcePath: record.sourcePath,
      },
      node: {
        name: 'known.bin',
        path: nodeId,
        kind: 'file',
        size: String(bytes.length),
        modifiedAt: '',
        readable: true,
        deleted: true,
        raw: { deleted: true, fixture: true },
      },
      engine: { fixture: true },
    };
    return this.behavior ? this.behavior(signal, result) : result;
  }
  override async export(
    record: EvidenceRecord,
    nodeId: string,
    destination: string,
    _sources: EvidenceRecord[],
    signal: AbortSignal,
  ): Promise<NativeFileResult> {
    const result = await this.hash(record, nodeId, signal);
    await writeFile(destination, bytes, { flag: 'wx' });
    return { ...result, destination, outputVerified: true };
  }
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mailuo-file-ops-'));
  source = join(root, 'source');
  workspace = join(root, 'workspace');
  await mkdir(source);
  await mkdir(workspace);
  native = new ControlledNative(workspace, 'synthetic-only');
  app = await createApplication({
    dataRoot: workspace,
    repoRoot: resolve('.'),
    nativePort: native,
  });
  caseId = data<CaseRecord>(
    await app.invoke({ operation: 'cases.create', name: 'Synthetic file task unit' }),
  ).id;
  evidence = data<EvidenceRecord>(
    await app.invoke({ operation: 'evidence.addNative', caseId, path: source }),
  );
});
afterEach(async () => {
  await app.close();
  await rm(root, { recursive: true, force: true });
});
async function terminal(id: string) {
  let result: TaskRecord | undefined;
  await expect
    .poll(async () => {
      result = data<Workspace>(await app.invoke({ operation: 'workspace.get' })).tasks.find(
        (task) => task.id === id,
      );
      return result?.state;
    })
    .toMatch(/succeeded|failed|cancelled/);
  return result!;
}
it('persists completed native results with source/deletion metadata across restart and isolates cases', async () => {
  const task = data<TaskRecord>(
    await app.invoke({ operation: 'files.hash', evidenceId: evidence.id, path: 'synthetic:node' }),
  );
  expect((await terminal(task.id)).state).toBe('succeeded');
  await app.close();
  app = await createApplication({
    dataRoot: workspace,
    repoRoot: resolve('.'),
    nativePort: new ControlledNative(workspace, 'synthetic-only'),
  });
  const page = data<FileOperationPage>(
    await app.invoke({ operation: 'files.operations', caseId, evidenceId: evidence.id }),
  );
  expect(page.items).toHaveLength(1);
  expect(page.items[0].result?.node).toMatchObject({ deleted: true, raw: { fixture: true } });
  expect(page.items[0].sourceFingerprint).toEqual(evidence.sourceFingerprint);
  const other = data<CaseRecord>(
    await app.invoke({ operation: 'cases.create', name: 'Other case' }),
  );
  expect(
    data<FileOperationPage>(await app.invoke({ operation: 'files.operations', caseId: other.id }))
      .total,
  ).toBe(0);
  expect(
    await app.invoke({ operation: 'files.operations', caseId: other.id, evidenceId: evidence.id }),
  ).toMatchObject({ ok: false });
});
it('keeps confirmed native success when cancellation arrives after its commit point', async () => {
  let finish!: () => void, entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  native.behavior = (_signal, result) =>
    new Promise((resolve) => {
      finish = () => resolve(result);
      entered();
    });
  const task = data<TaskRecord>(
    await app.invoke({ operation: 'files.hash', evidenceId: evidence.id, path: 'synthetic:node' }),
  );
  await started;
  await app.invoke({ operation: 'tasks.cancel', taskId: task.id });
  finish();
  expect((await terminal(task.id)).state).toBe('succeeded');
});
it('records a confirmed cancellation without a success digest', async () => {
  native.behavior = (signal) =>
    new Promise((_resolve, reject) => {
      const abort = () =>
        reject(new AppError('TASK_CANCELLED', 'synthetic confirmed cancellation'));
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    });
  const task = data<TaskRecord>(
    await app.invoke({ operation: 'files.hash', evidenceId: evidence.id, path: 'synthetic:node' }),
  );
  await app.invoke({ operation: 'tasks.cancel', taskId: task.id });
  const ended = await terminal(task.id);
  expect(ended).toMatchObject({ state: 'cancelled', fileOperation: { state: 'cancelled' } });
  expect(ended.fileOperation?.result).toBeUndefined();
});
it('preserves a published export and reports its path if result persistence fails', async () => {
  await app.close();
  const repository = new SqliteWorkspaceRepository(workspace);
  const evidenceService = new EvidenceService(
    repository,
    new LocalDirectoryAdapter(workspace),
    randomUUID,
    () => new Date().toISOString(),
    native,
  );
  const service = new FileOperationService(
    evidenceService,
    repository,
    native,
    () => new Date().toISOString(),
    { fixture: true },
  );
  repository.insertFileOperation = () => {
    throw new Error('synthetic SQLite write failure');
  };
  const destination = join(root, 'export.bin');
  try {
    await expect(
      service.run(
        randomUUID(),
        new Date().toISOString(),
        evidence.id,
        'synthetic:node',
        destination,
        new AbortController().signal,
        () => {},
      ),
    ).rejects.toThrow(/目标文件已生成.*export.bin.*记录保存失败/);
    expect(await readFile(destination)).toEqual(bytes);
  } finally {
    repository.close();
  }
});

it('runs deduplicated batch items serially, continues item failures and persists batch metadata', async () => {
  const seen: string[] = [];
  native.behavior = async (_signal, result) => {
    seen.push(result.source.nodeId);
    if (result.source.nodeId === 'bad') throw new AppError('FILE_READ_FAILED', 'unreadable item');
    return result;
  };
  const started = data<TaskRecord>(
    await app.invoke({
      operation: 'files.batchHash',
      evidenceId: evidence.id,
      paths: ['first', 'bad', 'last', 'first'],
    }),
  );
  const ended = await terminal(started.id);
  expect(seen).toEqual(['first', 'bad', 'last']);
  expect(ended).toMatchObject({
    state: 'failed',
    batch: { total: 3, completed: 3, succeeded: 2, failed: 1 },
  });
  const history = data<FileOperationPage>(
    await app.invoke({ operation: 'files.operations', caseId }),
  );
  expect(history.items).toHaveLength(3);
  expect(history.items.every((r) => r.batch?.id === started.id && r.batch.total === 3)).toBe(true);
  expect(history.items.find((r) => r.nodeId === 'bad')?.errorCode).toBe('FILE_READ_FAILED');
});

it('stops the remainder on source change instead of reopening or retrying', async () => {
  let calls = 0;
  native.behavior = async () => {
    calls++;
    throw new AppError('SOURCE_CHANGED', 'changed source');
  };
  const started = data<TaskRecord>(
    await app.invoke({
      operation: 'files.batchHash',
      evidenceId: evidence.id,
      paths: ['first', 'second'],
    }),
  );
  expect(await terminal(started.id)).toMatchObject({
    state: 'failed',
    batch: { completed: 1, failed: 1, total: 2 },
  });
  expect(calls).toBe(1);
});

it('retains the selected prefix when the source changes during preflight', async () => {
  const context = native.context.bind(native);
  native.context = async (record, nodeId) => {
    if (nodeId === 'second') throw new AppError('SOURCE_CHANGED', 'source changed');
    return context(record, nodeId);
  };
  const batch = data<TaskRecord>(
    await app.invoke({
      operation: 'files.batchExport',
      evidenceId: evidence.id,
      paths: ['first', 'second'],
      destinationRoot: root,
    }),
  );
  const task = await terminal(batch.id);
  expect(task).toMatchObject({ state: 'failed', batch: { completed: 0, total: 2 } });
  const manifest = JSON.parse(await readFile(task.batch!.manifest!, 'utf8'));
  expect(manifest.items).toMatchObject([
    { state: 'not-started', selection: { node: { path: 'first' } } },
    { state: 'not-started', nodeId: 'second' },
  ]);
});

it('reserves the evidence across items and cancels the batch before explicit release', async () => {
  let entered!: () => void;
  const reached = new Promise<void>((resolve) => {
    entered = resolve;
  });
  native.behavior = (signal) =>
    new Promise((_resolve, reject) => {
      entered();
      const abort = () => reject(new AppError('TASK_CANCELLED', 'cancelled current item'));
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    });
  const started = data<TaskRecord>(
    await app.invoke({
      operation: 'files.batchHash',
      evidenceId: evidence.id,
      paths: ['first', 'second'],
    }),
  );
  await reached;
  expect(
    await app.invoke({ operation: 'files.hash', evidenceId: evidence.id, path: 'third' }),
  ).toMatchObject({ ok: false, error: { code: 'FILE_TASK_BUSY' } });
  expect(
    await app.invoke({ operation: 'files.batchHash', evidenceId: evidence.id, paths: ['third'] }),
  ).toMatchObject({ ok: false, error: { code: 'FILE_TASK_BUSY' } });
  expect(
    await app.invoke({ operation: 'evidence.closeNative', evidenceId: evidence.id }),
  ).toMatchObject({ ok: true });
  expect(await terminal(started.id)).toMatchObject({
    state: 'cancelled',
    batch: { completed: 1, cancelled: 1 },
  });
});

it('exports into a distinct folder, verifies outputs and writes every selected item into a manifest', async () => {
  const started = data<TaskRecord>(
    await app.invoke({
      operation: 'files.batchExport',
      evidenceId: evidence.id,
      paths: ['first', 'second'],
      destinationRoot: root,
    }),
  );
  const ended = await terminal(started.id);
  expect(ended).toMatchObject({ state: 'succeeded', batch: { completed: 2, succeeded: 2 } });
  const manifest = JSON.parse(
    await readFile(join(ended.batch!.destination!, 'manifest.json'), 'utf8'),
  );
  expect(manifest.items).toHaveLength(2);
  for (const item of manifest.items) {
    expect(item.operation.result.outputVerified).toBe(true);
    expect(item.operation.result.node.deleted).toBe(true);
    const output = await readFile(item.operation.destination);
    expect(createHash('sha256').update(output).digest('hex')).toBe(item.operation.result.sha256);
  }
  expect(manifest.items[0].operation.destination).not.toBe(manifest.items[1].operation.destination);
});

it('refuses an output parent inside evidence before creating a batch folder', async () => {
  const started = data<TaskRecord>(
    await app.invoke({
      operation: 'files.batchExport',
      evidenceId: evidence.id,
      paths: ['first'],
      destinationRoot: source,
    }),
  );
  expect(await terminal(started.id)).toMatchObject({ state: 'failed', batch: { completed: 0 } });
  expect(await readdir(source)).toEqual([]);
});

it('rejects view changes during a batch and stops if its session token is replaced', async () => {
  let generation = 'first';
  native.sessionToken = async () => generation;
  let calls = 0;
  native.behavior = async (_signal, result) => {
    expect(
      await app.invoke({ operation: 'bitlocker.select', evidenceId: evidence.id, partitionId: 0 }),
    ).toMatchObject({ ok: false, error: { code: 'FILE_TASK_BUSY' } });
    calls++;
    generation = 'replacement';
    return result;
  };
  const task = data<TaskRecord>(
    await app.invoke({
      operation: 'files.batchHash',
      evidenceId: evidence.id,
      paths: ['first', 'second'],
    }),
  );
  expect(await terminal(task.id)).toMatchObject({
    state: 'failed',
    batch: { completed: 1, succeeded: 1 },
  });
  expect(calls).toBe(1);
});

it('keeps confirmed final-item success if a late cancellation follows the commit', async () => {
  let entered!: () => void, finish!: () => void;
  const reached = new Promise<void>((resolve) => {
    entered = resolve;
  });
  native.behavior = (_signal, result) =>
    new Promise((resolve) => {
      finish = () => resolve(result);
      entered();
    });
  const task = data<TaskRecord>(
    await app.invoke({ operation: 'files.batchHash', evidenceId: evidence.id, paths: ['only'] }),
  );
  await reached;
  await app.invoke({ operation: 'tasks.cancel', taskId: task.id });
  finish();
  expect(await terminal(task.id)).toMatchObject({
    state: 'succeeded',
    batch: { completed: 1, succeeded: 1 },
  });
});

it('preserves exported files and SQLite results if the batch manifest cannot be saved', async () => {
  class FailingManifest extends BatchOutputAdapter {
    override async manifest(): Promise<string> {
      throw new Error('synthetic manifest write failure');
    }
  }
  await app.close();
  native = new ControlledNative(workspace, 'synthetic-only');
  app = await createApplication({
    dataRoot: workspace,
    repoRoot: resolve('.'),
    nativePort: native,
    batchOutputPort: new FailingManifest(),
  });
  const task = data<TaskRecord>(
    await app.invoke({
      operation: 'files.batchExport',
      evidenceId: evidence.id,
      paths: ['first', 'second'],
      destinationRoot: root,
    }),
  );
  const ended = await terminal(task.id);
  expect(ended).toMatchObject({ state: 'failed', batch: { succeeded: 2, completed: 2 } });
  expect(ended.error).toContain('清单保存失败');
  expect(await readdir(ended.batch!.destination!)).toHaveLength(2);
  const history = data<FileOperationPage>(
    await app.invoke({ operation: 'files.operations', caseId }),
  );
  expect(history.items).toHaveLength(2);
  expect(history.items.every((r) => r.state === 'succeeded' && r.result?.outputVerified)).toBe(
    true,
  );
});

it('preserves a conflicting output and continues exporting the following item', async () => {
  class ConflictingOutput extends BatchOutputAdapter {
    override async prepare(parent: string, batchId: string, sources: EvidenceRecord[]) {
      const folder = await super.prepare(parent, batchId, sources);
      await writeFile(this.destination(folder, 0, 'known.bin'), 'PREEXISTING', { flag: 'wx' });
      return folder;
    }
  }
  await app.close();
  native = new ControlledNative(workspace, 'synthetic-only');
  app = await createApplication({
    dataRoot: workspace,
    repoRoot: resolve('.'),
    nativePort: native,
    batchOutputPort: new ConflictingOutput(),
  });
  const task = data<TaskRecord>(
    await app.invoke({
      operation: 'files.batchExport',
      evidenceId: evidence.id,
      paths: ['first', 'second'],
      destinationRoot: root,
    }),
  );
  const ended = await terminal(task.id);
  expect(ended).toMatchObject({
    state: 'failed',
    batch: { completed: 2, succeeded: 1, failed: 1 },
  });
  const manifest = JSON.parse(
    await readFile(join(ended.batch!.destination!, 'manifest.json'), 'utf8'),
  );
  expect(await readFile(manifest.items[0].operation.destination, 'utf8')).toBe('PREEXISTING');
  expect(manifest.items[1].operation.result.outputVerified).toBe(true);
});

it('reports an exported item whose SQLite save failed instead of marking it unstarted', async () => {
  const save = vi
    .spyOn(SqliteWorkspaceRepository.prototype, 'insertFileOperation')
    .mockImplementationOnce(() => {
      throw new Error('synthetic SQLite save failure');
    });
  try {
    const task = data<TaskRecord>(
      await app.invoke({
        operation: 'files.batchExport',
        evidenceId: evidence.id,
        paths: ['first', 'second'],
        destinationRoot: root,
      }),
    );
    const ended = await terminal(task.id);
    expect(ended).toMatchObject({ state: 'failed', batch: { completed: 1, failed: 1, total: 2 } });
    const manifest = JSON.parse(await readFile(ended.batch!.manifest!, 'utf8'));
    expect(manifest.items[0]).toMatchObject({
      state: 'failed',
      historySaved: false,
      operation: { state: 'succeeded', result: { outputVerified: true } },
    });
    expect(await readFile(manifest.items[0].operation.destination)).toEqual(bytes);
    expect(manifest.items[1].state).toBe('not-started');
    expect(
      data<FileOperationPage>(await app.invoke({ operation: 'files.operations', caseId })).total,
    ).toBe(0);
  } finally {
    save.mockRestore();
  }
});

it.each([false, true])(
  'streams selection manifest with legacy=%s, retaining task kind and historical provenance',
  async (legacyManifest) => {
    const task = data<TaskRecord>(
      await app.invoke({
        operation: 'files.batchExport',
        evidenceId: evidence.id,
        paths: ['one', 'two'],
        destinationRoot: root,
        legacyManifest,
      }),
    );
    expect(task.journalKind).toBe('batch-export');
    expect(
      data<TaskRecord[]>(await app.invoke({ operation: 'tasks.list' })).find(
        (t) => t.id === task.id,
      )?.journalKind,
    ).toBe('batch-export');
    const ended = await terminal(task.id);
    const manifest = JSON.parse(await readFile(ended.batch!.manifest!, 'utf8'));
    const baseline = JSON.parse(await readFile('baseline.lock.json', 'utf8'));
    const op = manifest.items[0].operation;
    if (legacyManifest) {
      expect(manifest.formatVersion).toBeUndefined();
      expect(op.baseline).toEqual(baseline);
    } else {
      expect(manifest.formatVersion).toBe('2.0');
      expect(manifest.baseline).toEqual(baseline);
      expect(op.baselineRef).toBe('root');
      expect(op).not.toHaveProperty('baseline');
    }
    const summaries = data<FileOperationPage>(
      await app.invoke({ operation: 'files.operationSummaries', evidenceId: evidence.id }),
    );
    expect(summaries.total).toBe(2);
    expect(summaries.items[0]).not.toHaveProperty('baseline');
    expect(summaries.items[0]).not.toHaveProperty('context');
    expect(
      await app.invoke({ operation: 'files.operationDetail', id: op.id, evidenceId: evidence.id }),
    ).toMatchObject({ ok: true, data: { baseline } });
    const page = data<{ total: number; items: { index: number }[] }>(
      await app.invoke({
        operation: 'exports.items',
        id: task.id,
        evidenceId: evidence.id,
        page: 1,
        pageSize: 1,
      }),
    );
    expect(page.total).toBe(2);
    expect(page.items[0].index).toBe(1);
    expect(JSON.stringify(page)).not.toContain('localPatches');
    const other = data<CaseRecord>(await app.invoke({ operation: 'cases.create', name: 'Other' }));
    const foreign = data<EvidenceRecord>(
      await app.invoke({ operation: 'evidence.addNative', caseId: other.id, path: source }),
    );
    for (const [operation, id] of [
      ['files.operationDetail', op.id],
      ['exports.items', task.id],
    ]) {
      expect(await app.invoke({ operation, id, evidenceId: foreign.id })).toMatchObject({
        ok: false,
        error: { code: 'OPERATION_NOT_FOUND' },
      });
    }
  },
);
it('never publishes a truncated or conflicting manifest', async () => {
  const output = new BatchOutputAdapter();
  function* broken() {
    yield { index: 0 };
    throw new Error('synthetic ENOSPC');
  }
  await expect(output.manifest(root, { id: 'failed' }, [], { items: broken() })).rejects.toThrow(
    'synthetic ENOSPC',
  );
  expect(await readdir(root)).not.toContain('manifest.json');
  await writeFile(join(root, 'manifest.json'), 'previous');
  await expect(output.manifest(root, { id: 'conflict' }, [], { items: [] })).rejects.toMatchObject({
    code: 'OUTPUT_EXISTS',
  });
  expect(await readFile(join(root, 'manifest.json'), 'utf8')).toBe('previous');
  expect((await readdir(root)).filter((n) => n.startsWith('.mailuo-stream'))).toEqual([]);
});
it('invalidates delivery after detaching and restoring a source and refreshes counts without other cases', async () => {
  const snapshot = async () =>
    data<{ snapshotId: string }>(await app.invoke({ operation: 'delivery.prepare', caseId }))
      .snapshotId;
  const entry = async (snapshotId: string) =>
    app.invoke({
      operation: 'delivery.page',
      snapshotId,
      caseId,
      section: 'evidence',
      page: 0,
      pageSize: 10,
    });
  const old = await snapshot();
  expect(await entry(old)).toMatchObject({
    ok: true,
    data: { items: [{ data: { registrationStatus: '已登记', detachedAt: null } }] },
  });
  data(await app.invoke({ operation: 'evidence.detach', caseId, evidenceId: evidence.id }));
  expect((await entry(old)).ok).toBe(false);
  const detached = await snapshot();
  expect(await entry(detached)).toMatchObject({
    ok: true,
    data: {
      items: [
        {
          data: { registrationStatus: '已移除登记', detachedAt: expect.any(String) },
          reference: { encoding: 'sql-row-json-v2' },
        },
      ],
    },
  });
  const other = data<CaseRecord>(
    await app.invoke({ operation: 'cases.create', name: 'Other case' }),
  );
  expect(
    data<{ evidence: EvidenceRecord[] }>(
      await app.invoke({ operation: 'workspace.caseData', caseId: other.id }),
    ).evidence,
  ).toEqual([]);
  expect(
    data<{ counts: Record<string, number> }>(await app.invoke({ operation: 'workspace.cases' }))
      .counts[caseId] ?? 0,
  ).toBe(0);
  data(await app.invoke({ operation: 'evidence.addNative', caseId, path: source }));
  expect((await entry(detached)).ok).toBe(false);
  expect(await entry(await snapshot())).toMatchObject({
    ok: true,
    data: { items: [{ data: { registrationStatus: '已登记', detachedAt: null } }] },
  });
});
