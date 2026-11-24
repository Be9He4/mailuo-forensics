import { createApplication } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import type { AppRequest, CaseRecord, TaskRecord } from '@contracts';
import {
  historyScanView,
  recoveryPreviewTooLarge,
} from '../apps/desktop/src/features/recovery-scan-view';
import { TaskService } from '@modules/tasks/src/service';
import { AppError } from '@domain/errors';
import { randomUUID } from 'node:crypto';
import {
  mkdtemp,
  mkdir,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
  readFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  badRegionsSchema,
  nativeSearchHistoryRow,
  recoveryHistoryRow,
  requestSchema,
  type EvidenceRecord,
} from '@contracts';
import { NativeRecovery } from '@adapters/native-recovery';
import { runNativeSearchHistory } from '@adapters/native-search-history';
import { csvOutputCheck } from '@adapters/csv-output-check';
import { checkedStreamTarget, verifiedStreamOutput } from '@adapters/stream-output';

const cleanupFailure = vi.hoisted(() => ({ enabled: false }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...real,
    rm: async (...args: Parameters<typeof real.rm>) => {
      if (cleanupFailure.enabled && basename(String(args[0])).startsWith('.mailuo-stream-'))
        throw new Error('test cleanup failure');
      return real.rm(...args);
    },
  };
});

const evidenceId = randomUUID();
const scanId = randomUUID();
const searchId = randomUUID();
const now = () => '2026-11-22T00:00:00Z';
const scanTask = randomUUID();
const large = '18446744073709551615';
const scan = (status = 'completed') => ({
  scanId,
  taskId: scanTask,
  imageId: 'image',
  status,
  signatures: true,
  scopeLabel: '整个镜像',
  bytesScanned: large,
  bytesTotal: large,
  currentOffset: large,
  signaturesFound: 1,
  artifactsFound: 1,
  truncated: false,
  vendorExtension: 'retained',
});
const writes = [
  { operation: 'searches.nativeHistory', limit: 500 },
  { operation: 'searches.export', searchId, destination: '/abs/export.csv', distinct: 'sha256' },
  { operation: 'searches.delete', searchId, confirmed: true },
  { operation: 'recovery.history' },
  { operation: 'recovery.pause', scanId },
  { operation: 'recovery.resume', scanId },
  { operation: 'recovery.delete', scanId, confirmed: true },
  { operation: 'evidence.badRegions' },
  {
    operation: 'evidence.exportRaw',
    destination: '/abs/image.raw',
    mode: 'source',
    readFaultPolicy: 'strict',
  },
];

describe('E1 native request and receipt boundaries', () => {
  it.each(writes)('$operation validates evidence scope', (request) => {
    expect(requestSchema.safeParse({ ...request, evidenceId }).success).toBe(true);
    expect(requestSchema.safeParse({ ...request, evidenceId: 'not-a-uuid' }).success).toBe(false);
  });
  it.each([undefined, false, 'true'] as const)(
    'cannot dispatch destructive confirmation %s',
    (confirmed) => {
      for (const request of writes.filter((r) => r.operation.endsWith('.delete')))
        expect(requestSchema.safeParse({ ...request, evidenceId, confirmed }).success).toBe(false);
    },
  );
  it('rejects unsupported policy, distinct and limits but leaves legacy search history unchanged', () => {
    expect(
      requestSchema.safeParse({ operation: 'searches.nativeHistory', evidenceId, limit: 501 })
        .success,
    ).toBe(false);
    expect(requestSchema.safeParse({ ...writes[1], evidenceId, distinct: 'boolean' }).success).toBe(
      false,
    );
    expect(
      requestSchema.safeParse({ ...writes[8], evidenceId, readFaultPolicy: 'ignore' }).success,
    ).toBe(false);
    expect(requestSchema.parse({ operation: 'searches.history', evidenceId })).toEqual({
      operation: 'searches.history',
      evidenceId,
    });
  });
  it('preserves exact u64 fields and unknown response fields', () => {
    expect(recoveryHistoryRow.parse(scan())).toMatchObject({
      bytesScanned: large,
      artifactsFound: '1',
      vendorExtension: 'retained',
    });
    expect(
      badRegionsSchema.parse({
        badRegions: [{ offset: large, len: 1, flag: 'unknown' }],
        syntheticBytes: 1,
        readFaultsDetected: true,
      }),
    ).toMatchObject({
      badRegions: [{ offset: large, len: '1', flag: 'unknown' }],
      syntheticBytes: '1',
    });
    const search = {
      searchId,
      imageId: 'image',
      keywords: ['x'],
      regexes: [],
      status: 'success',
      filesTotal: 0,
      filesScanned: 0,
      matchedFileCount: 0,
      totalMatches: large,
      recordCount: large,
      readErrors: 0,
    };
    expect(nativeSearchHistoryRow.parse(search).totalMatches).toBe(large);
    expect(
      nativeSearchHistoryRow.safeParse({ ...search, totalMatches: Number(large) }).success,
    ).toBe(false);
  });
  it('passes force only on confirmed destructive native envelopes', async () => {
    const send = vi.fn(async (command: string, ..._args: unknown[]) =>
      command === 'searches list' ? [] : true,
    );
    await runNativeSearchHistory(
      send,
      { operation: 'searches.nativeHistory', evidenceId },
      'image',
    );
    await runNativeSearchHistory(
      send,
      { operation: 'searches.delete', evidenceId, searchId, confirmed: true },
      'image',
    );
    expect(send.mock.calls[0]).toEqual(['searches list', { limit: undefined }]);
    expect(send.mock.calls[1]).toEqual(['searches delete', { searchId }, undefined, true]);
  });
  it('keeps a paused scan running under its own task, then completes and deletes only its ID', async () => {
    let status = 'running';
    const send = vi.fn(async (c: string, _args?: unknown, _timeout?: unknown, _force?: unknown) => {
      if (c === 'carve formats list') return [{ id: 'png', label: 'PNG' }];
      if (c === 'carve scans create') return { scanId, taskId: scanTask };
      if (c === 'carve scans get') return scan(status);
      if (c === 'carve scans pause') return scan((status = 'paused'));
      if (c === 'carve scans resume') return scan((status = 'running'));
      if (c === 'carve scans delete') return null;
      throw new Error(c);
    });
    const recovery = new NativeRecovery(send, 'image', tmpdir(), evidenceId);
    const progress = vi.fn();
    const running = recovery.scan(
      { operation: 'recovery.scan', evidenceId, mode: 'signature', formats: ['png'] },
      new AbortController().signal,
      progress,
    );
    await vi.waitFor(() =>
      expect(progress).toHaveBeenCalledWith(large, large, { scanId, status: 'running' }),
    );
    await expect(recovery.control('pause', randomUUID())).rejects.toMatchObject({
      code: 'RECOVERY_SESSION',
    });
    await expect(recovery.control('pause', scanId)).resolves.toMatchObject({ status: 'paused' });
    await vi.waitFor(() =>
      expect(progress).toHaveBeenCalledWith(large, large, { scanId, status: 'paused' }),
    );
    await expect(recovery.control('resume', scanId)).resolves.toMatchObject({ status: 'running' });
    status = 'completed';
    await expect(running).resolves.toMatchObject({ scanId, total: 1 });
    await delay(0);
    await recovery.remove(scanId, true);
    expect(send).toHaveBeenLastCalledWith('carve scans delete', { scanId }, undefined, true);
  });
});

let root: string | undefined;
afterEach(async () => {
  cleanupFailure.enabled = false;
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});
async function fixture() {
  root = await mkdtemp(join(tmpdir(), 'e1-exports-'));
  const [evidence, workspace, output] = ['evidence', 'workspace', 'output'].map((n) =>
    join(root!, n),
  );
  await Promise.all([evidence, workspace, output].map((p) => mkdir(p)));
  const sources = [{ sourcePath: evidence } as EvidenceRecord];
  return { evidence, workspace, output, target: join(output, 'out'), sources };
}
const noop = async () => {};

describe('verified staged output', () => {
  it('rejects evidence and workspace aliases, relative and control paths, and dangling symlink targets', async () => {
    const f = await fixture();
    for (const [path, code] of [
      [f.evidence, 'EVIDENCE_WRITE'],
      [f.workspace, 'WORKSPACE_WRITE'],
    ]) {
      const alias = join(f.output, code);
      await symlink(path, alias, 'junction');
      await expect(
        checkedStreamTarget(join(alias, 'out'), f.workspace, f.sources),
      ).rejects.toMatchObject({ code });
    }
    for (const path of ['relative', f.target + '\n'])
      await expect(checkedStreamTarget(path, f.workspace, f.sources)).rejects.toMatchObject({
        code: 'UNSAFE_PATH',
      });
    if (process.platform !== 'win32') {
      await symlink(join(f.output, 'missing'), f.target);
      await expect(checkedStreamTarget(f.target, f.workspace, f.sources)).rejects.toMatchObject({
        code: 'OUTPUT_EXISTS',
      });
    }
  });
  it('rejects byte-count mismatch and discards the private staging file', async () => {
    const f = await fixture();
    await expect(
      verifiedStreamOutput(
        f.target,
        async (staged) => {
          await writeFile(staged, 'raw');
          return '4';
        },
        noop,
        now,
      ),
    ).rejects.toMatchObject({ code: 'OUTPUT_VERIFICATION' });
    expect(await readdir(f.output)).toEqual([]);
  });
  it('does not overwrite a target created after the final boundary check', async () => {
    const f = await fixture();
    let checks = 0;
    await expect(
      verifiedStreamOutput(
        f.target,
        async (staged) => {
          await writeFile(staged, 'raw');
          return '3';
        },
        async () => {
          if (++checks === 2) await writeFile(f.target, 'other');
        },
        now,
      ),
    ).rejects.toMatchObject({ code: 'OUTPUT_EXISTS' });
    expect(await readFile(f.target, 'utf8')).toBe('other');
    expect(await readdir(f.output)).toEqual(['out']);
  });
  it.skipIf(process.platform !== 'linux')(
    'rejects replacement of the parent and cleans staging in the moved directory',
    async () => {
      const f = await fixture();
      const moved = f.output + '-moved';
      let checks = 0;
      await expect(
        verifiedStreamOutput(
          f.target,
          async (staged) => {
            await writeFile(staged, 'raw');
            return '3';
          },
          async () => {
            if (++checks === 2) {
              await rename(f.output, moved);
              await mkdir(f.output);
            }
          },
          now,
        ),
      ).rejects.toMatchObject({ code: 'UNSAFE_PATH' });
      expect(await readdir(moved)).toEqual([]);
      expect(await readdir(f.output)).toEqual([]);
    },
  );
  it('rejects cancellation after writing and before publication', async () => {
    const f = await fixture();
    const abort = new AbortController();
    await expect(
      verifiedStreamOutput(
        f.target,
        async (staged) => {
          await writeFile(staged, 'raw');
          abort.abort();
          return '3';
        },
        noop,
        now,
        undefined,
        abort.signal,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(await readdir(f.output)).toEqual([]);
  });
  it('compares logical CSV records rather than counting line breaks inside quotes', async () => {
    const f = await fixture();
    const csv = '\uFEFFname,context\r\nrow,"multi\r\nline ""quoted"""\r\n';
    const receipt = await verifiedStreamOutput(
      f.target,
      async (staged) => {
        await writeFile(staged, csv);
      },
      noop,
      now,
      csvOutputCheck(() => '1'),
    );
    expect(receipt.bytes).toBe(String(Buffer.byteLength(csv)));
    const rejected = f.target + '.bad';
    await expect(
      verifiedStreamOutput(
        rejected,
        async (staged) => {
          await writeFile(staged, csv);
        },
        noop,
        now,
        csvOutputCheck(() => '2'),
      ),
    ).rejects.toMatchObject({ code: 'OUTPUT_VERIFICATION' });
    expect(await readdir(f.output)).toEqual(['out']);
  });
});

it.each(['SOURCE_CHANGED', 'OUTPUT_CLEANUP'])('retains %s after cancellation', async (code) => {
  const tasks = new TaskService(randomUUID, now);
  let reject!: (reason: unknown) => void;
  const work = new Promise<string>((_, fail) => {
    reject = fail;
  });
  const task = tasks.start('export', () => work);
  tasks.cancel(task.id);
  reject(new AppError(code, 'real problem'));
  await tasks.completion(task.id);
  expect(tasks.get(task.id)).toMatchObject({
    state: 'failed',
    errorCode: code,
    error: 'real problem',
  });
});

it('treats only the actual abort as clean cancellation and reports generic refusal', async () => {
  const tasks = new TaskService(randomUUID, now);
  const stop = (signal: AbortSignal) => delay(100, 'not used', { signal });
  const task = tasks.start('export', stop);
  tasks.cancel(task.id);
  await tasks.completion(task.id);
  expect(tasks.get(task.id)).toMatchObject({ state: 'cancelled' });
  expect(tasks.get(task.id)?.error).toBeUndefined();
  const blocked = tasks.start('CSV', async () => 'ok', undefined, true, undefined, {
    cancellable: false,
  });
  expect(() => tasks.cancel(blocked.id)).toThrow('当前任务不支持取消');
  await tasks.completion(blocked.id);
});

it('retains cached scan warnings and partition; preview follows the viewed scan mode', () => {
  const row = recoveryHistoryRow.parse({ ...scan(), signatures: false, truncated: true });
  const cached = {
    scanId,
    mode: 'ntfs' as const,
    partition: 7,
    warnings: ['readFaults', '卷读取错误'],
  };
  expect(historyScanView(row, cached)).toEqual(cached);
  expect(recoveryPreviewTooLarge(cached, '1048576')).toBe(false);
  expect(recoveryPreviewTooLarge(cached, '1048577')).toBe(true);
  expect(recoveryPreviewTooLarge({ ...cached, mode: 'signature' }, '1048577')).toBe(false);
  expect(historyScanView(row, { ...cached, scanId: randomUUID() }).warnings).toHaveLength(1);
});

it('keeps the primary error and reports the residual stage if cleanup also fails', async () => {
  const f = await fixture();
  cleanupFailure.enabled = true;
  await expect(
    verifiedStreamOutput(
      f.target,
      async () => {
        throw new AppError('SOURCE_CHANGED', 'source changed');
      },
      noop,
      now,
    ),
  ).rejects.toMatchObject({
    code: 'SOURCE_CHANGED',
    message: expect.stringMatching(/source changed.*mailuo-stream-.*test cleanup failure/),
  });
});

it('reports that publication succeeded if releasing the stage fails', async () => {
  const f = await fixture();
  cleanupFailure.enabled = true;
  await expect(
    verifiedStreamOutput(
      f.target,
      async (stage) => {
        await writeFile(stage, 'ok');
        return '2';
      },
      noop,
      now,
    ),
  ).rejects.toMatchObject({
    code: 'OUTPUT_CLEANUP',
    message: expect.stringContaining(`目标文件已发布到 ${f.target}`),
  });
  expect(await readFile(f.target, 'utf8')).toBe('ok');
  expect((await readdir(f.output)).some((name) => name.startsWith('.mailuo-stream-'))).toBe(true);
});

it('does not treat an abort with failed cleanup as a clean cancellation', async () => {
  const f = await fixture();
  const tasks = new TaskService(randomUUID, now);
  cleanupFailure.enabled = true;
  let running!: () => void;
  const staged = new Promise<void>((ready) => {
    running = ready;
  });
  const task = tasks.start('export', async (signal) => {
    await verifiedStreamOutput(
      f.target,
      async (stage) => {
        await writeFile(stage, 'ok');
        running();
        return delay(2000, '2', { signal });
      },
      noop,
      now,
      undefined,
      signal,
    );
    return '';
  });
  await staged;
  tasks.cancel(task.id);
  await tasks.completion(task.id);
  expect(tasks.get(task.id)).toMatchObject({ state: 'failed', errorCode: 'OUTPUT_CLEANUP' });
  expect((await readdir(f.output)).includes('out')).toBe(false);
});

it.each(['searches.export', 'evidence.exportRaw'] as const)(
  '%s holds the evidence permit until the writer and verification finish',
  async (operation) => {
    const root = await mkdtemp(join(tmpdir(), 'export-lifecycle-'));
    const source = join(root, 'source.img');
    const destination = join(root, 'export.out');
    const workspace = join(root, 'workspace');
    await writeFile(source, 'synthetic');
    let release!: () => void, entered!: () => void;
    const parked = new Promise<void>((done) => {
      release = done;
    });
    const started = new Promise<void>((done) => {
      entered = done;
    });
    const native = new NativeEvidenceAdapter(workspace, 'unused');
    vi.spyOn(native, 'open').mockResolvedValue(undefined);
    vi.spyOn(native, 'sessionToken').mockResolvedValue('view');
    vi.spyOn(native, 'list').mockResolvedValue({
      items: [],
      total: 0,
      path: '',
      page: 0,
      pageSize: 20,
      truncated: false,
      nextCursor: null,
    });
    vi.spyOn(native, 'nativeExport').mockImplementation(async (_, request) => {
      if (!('destination' in request)) throw new Error('Expected export');
      entered();
      await parked;
      const content = operation === 'evidence.exportRaw' ? 'data' : '\ufeffheader\r\nrow\r\n';
      await writeFile(request.destination, content);
      return operation === 'evidence.exportRaw'
        ? { bytesWritten: '4', readFaultsDetected: false, syntheticBytes: '0', badRegions: [] }
        : { outputPath: request.destination, recordCount: '1' };
    });
    const app = await createApplication({
      dataRoot: workspace,
      repoRoot: process.cwd(),
      nativePort: native,
    });
    try {
      async function call<T>(req: AppRequest) {
        const r = await app.invoke(req);
        if (!r.ok) throw new AppError(r.error.code, r.error.message);
        return r.data as T;
      }
      const { id: caseId } = await call<CaseRecord>({
        operation: 'cases.create',
        name: 'export lifecycle',
      });
      const { id: evidenceId } = await call<EvidenceRecord>({
        operation: 'evidence.addNative',
        caseId,
        path: source,
      });
      const task = await call<TaskRecord>(
        operation === 'searches.export'
          ? { operation, evidenceId, destination, searchId }
          : { operation, evidenceId, destination },
      );
      await started;
      const read = {
        operation: 'files.list',
        evidenceId,
        path: '',
        page: 0,
        pageSize: 20,
      } as const;
      await expect(call(read)).rejects.toMatchObject({ code: 'CASE_BUSY' });
      await expect(call({ operation: 'tasks.get', taskId: task.id })).resolves.toMatchObject({
        state: 'running',
      });
      if (operation === 'evidence.exportRaw') {
        await call({ operation: 'tasks.cancel', taskId: task.id });
        await expect(call(read)).rejects.toMatchObject({ code: 'CASE_BUSY' });
      } else {
        await expect(call({ operation: 'tasks.cancel', taskId: task.id })).rejects.toMatchObject({
          code: 'TASK_NOT_CANCELLABLE',
        });
      }
      release();
      await vi.waitFor(async () => {
        expect(await call({ operation: 'tasks.get', taskId: task.id })).toMatchObject({
          state: operation === 'evidence.exportRaw' ? 'cancelled' : 'succeeded',
        });
        await expect(call(read)).resolves.toMatchObject({ items: [] });
      });
      if (operation === 'evidence.exportRaw')
        await expect(readFile(destination)).rejects.toMatchObject({ code: 'ENOENT' });
      else expect(await readFile(destination, 'utf8')).toBe('\ufeffheader\r\nrow\r\n');
    } finally {
      release();
      await app.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);
