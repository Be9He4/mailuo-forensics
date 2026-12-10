import {
  flatNonFileLabels,
  mactimeReceiptTask,
  showInitialPreviewRange,
} from '../apps/desktop/src/features/evidence/e2-browse-view';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractedStrings,
  flatPage,
  identification,
  mactimeSummary,
  nativeUnsigned,
  requestSchema,
  timelineBuckets,
  timelineRange,
  timelineTypes,
  type AppRequest,
  type CaseRecord,
  type EvidenceRecord,
  type TaskRecord,
} from '@contracts';
import { createApplication } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import type { LovelyCarveSession } from '@adapters/lovelycarve';
import { AppError } from '@domain/errors';
import { parseLosslessJson, stringifyLosslessJson } from '@domain/json';

const evidenceId = randomUUID();
const nodeId = 'ntfs:part:0:65';
const summary = { linesWritten: 1, bytesWritten: 6, cancelled: false };
const sample = {
  id: nodeId,
  name: 'test.txt',
  size: 6,
  kind: 'file',
  deleted: false,
  timestamps: {},
};
const magika = {
  label: 'txt',
  mimeType: 'text/plain',
  group: 'text',
  description: 'text',
  extensions: ['txt'],
  isText: true,
  score: 1,
  inferred: false,
  fileLen: 6,
};
const batch = { parentIds: ['part:0'] };
const operations = [
  { operation: 'files.flatList', parentId: '', allowAllFiles: true },
  { operation: 'files.extCounts', parentId: 'part:0' },
  { operation: 'files.emptyDirs', ...batch },
  { operation: 'files.childCounts', ...batch },
  { operation: 'files.ancestors', nodeId },
  { operation: 'files.lookup', rootId: 'part:0', path: 'folder/test.txt' },
  { operation: 'files.identify', nodeId },
  { operation: 'files.strings', nodeId, encoding: 'ascii' },
  { operation: 'files.mactimeExport', nodeId: '', destination: '/outside/test.body' },
  { operation: 'timeline.types' },
  { operation: 'timeline.buckets', filter: {} },
  { operation: 'timeline.range' },
] as const;

describe('E2 transport', () => {
  it.each(operations)('validates evidence scope for $operation', (request) => {
    expect(requestSchema.safeParse({ ...request, evidenceId }).success).toBe(true);
    expect(requestSchema.safeParse({ ...request, evidenceId: 'invalid' }).success).toBe(false);
  });

  it('bounds flat filters, skipping, page sizes and directory batches', () => {
    const ok = operations[0];
    for (const invalid of [
      { allowAllFiles: false },
      { limit: 0 },
      { limit: 501 },
      { skip: -1 },
      { skip: 5000001 },
      { sort: 'host' },
      { filter: { sizeGe: Number.MAX_SAFE_INTEGER + 1 } },
      { filter: { sizeMod: { divisor: '1', remainder: '18446744073709551616' } } },
    ])
      expect(requestSchema.safeParse({ ...ok, ...invalid, evidenceId }).success).toBe(false);
    expect(
      requestSchema.safeParse({
        ...ok,
        evidenceId,
        limit: 500,
        filter: { sizeGe: '18446744073709551615' },
      }).success,
    ).toBe(true);
    for (const op of operations.slice(2, 4))
      for (const parentIds of [[], [''], Array(501).fill('part:0')])
        expect(requestSchema.safeParse({ ...op, parentIds, evidenceId }).success).toBe(false);
  });

  it('only accepts root-relative evidence paths', () => {
    for (const path of [
      '../outside',
      'sub/../../outside',
      '/etc/passwd',
      'C:/host',
      'a\\b',
      'nul\0file',
    ])
      expect(requestSchema.safeParse({ ...operations[5], evidenceId, path }).success).toBe(false);
  });

  it('bounds string windows and preserves an exact u64 offset', () => {
    const ok = { ...operations[7], evidenceId };
    const max = '18446744073709551615';
    expect(requestSchema.parse({ ...ok, offset: max })).toMatchObject({
      offset: max,
      length: '1048576',
    });
    for (const invalid of [
      { encoding: 'utf-32' },
      { minLength: 0 },
      { minLength: 4097 },
      { offset: Number(max) },
      { offset: '18446744073709551616' },
      { length: '0' },
      { length: '1048577' },
      { limit: 10001 },
      { limit: 0 },
    ])
      expect(requestSchema.safeParse({ ...ok, ...invalid }).success).toBe(false);
    for (const encoding of ['ascii', 'utf-8', 'utf-16le', 'utf-16be'])
      expect(requestSchema.safeParse({ ...ok, encoding }).success).toBe(true);
  });

  it('validates time selection and preserves native signed endpoints/null and exact counts', () => {
    const ok = { ...operations[10], evidenceId };
    for (const invalid of [
      { unit: 'week' },
      { offset: -1 },
      { offset: 10000001 },
      { limit: 501 },
      { limit: 0 },
      { filter: { start: 2, end: 1 } },
    ])
      expect(requestSchema.safeParse({ ...ok, ...invalid }).success).toBe(false);
    expect(timelineRange.parse(null)).toBeNull();
    expect(timelineRange.parse({ startTime: -4000, endTime: 0, provenance: 'native' })).toEqual({
      startTime: -4000,
      endTime: 0,
      provenance: 'native',
    });
    const count = '18446744073709551615';
    expect(timelineBuckets.parse([{ dateStr: '1970-01-01', count, extra: true }])[0]).toMatchObject(
      { count, extra: true },
    );
    expect(
      timelineTypes.parse([
        { fromApp: 'USN', types: [{ dataType: 3, dataTypeName: 'USN', count }] },
      ])[0].types[0].count,
    ).toBe(count);
  });

  it('retains unknown raw fields while normalizing known exact unsigned fields', () => {
    const max = '18446744073709551615';
    expect(nativeUnsigned.parse(parseLosslessJson(max))).toBe(max);
    expect(nativeUnsigned.safeParse(Number(max)).success).toBe(false);
    expect(identification.parse({ ...magika, fileLen: max, vendorField: 'model' })).toMatchObject({
      fileLen: max,
      vendorField: 'model',
    });
    expect(
      flatPage.parse({
        items: [{ node: { ...sample, inode: max, generation: 'retained' }, path: 'test.txt' }],
        total: max,
        truncated: true,
      }).items[0].node,
    ).toMatchObject({ inode: max, generation: 'retained' });
    const strings = extractedStrings.parse({
      encoding: 'ascii',
      bytesRead: 12,
      size: max,
      offset: max,
      taskId: 'job',
      truncated: true,
      strings: [{ offset: max, text: 'right here', truncated: true, extension: 'yes' }],
      readFaults: {
        syntheticBytes: max,
        readFaultsDetected: true,
        badRegions: [{ offset: max, len: 1 }],
      },
    });
    expect(strings.strings[0]).toMatchObject({ offset: max, extension: 'yes', truncated: true });
    expect(strings.readFaults.badRegions[0]).toMatchObject({ offset: max, len: '1' });
    expect(mactimeSummary.parse({ ...summary, bytesWritten: max }).bytesWritten).toBe(max);
  });
});

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'lc08-lc12-e2-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'sample.ntfs'),
    workspace = join(root, 'workspace'),
    output = join(root, 'output');
  await mkdir(output);
  await writeFile(source, 'fixture');
  let hook: ((operation: string, args: Record<string, unknown>) => Promise<unknown>) | undefined;
  const fake = {
    close: vi.fn(async () => {}),
    async request(
      command: string,
      args: Record<string, unknown> = {},
      _timeout?: number,
      ctx?: { assertCurrent?: () => void },
    ) {
      ctx?.assertCurrent?.();
      switch (command) {
        case 'system get':
          return {};
        case 'bitlocker get':
          return { locked: true };
        case 'bitlocker metadata get':
          return {};
        case 'images open':
          return {
            id: 'image',
            partitions: [
              { id: 0, kind: 'ntfs', startLba: 0, lengthLba: 10 },
              { id: 1, kind: 'bitlocker', startLba: 10, lengthLba: 10 },
            ],
          };
        case 'files list':
          return { items: [sample], nextCursor: null, truncated: false };
        case 'files identify':
          return hook ? hook(command, args) : magika;
        case 'files strings list':
          return hook!(command, args);
        case 'files timeline export':
          return hook!(command, args);
        case 'files lookup':
          throw new AppError('notFound', 'source path missing');
        default:
          throw new Error(command);
      }
    },
  };
  const adapter = new NativeEvidenceAdapter(
    workspace,
    'fixture',
    () => fake as unknown as LovelyCarveSession,
  );
  const app = await createApplication({
    dataRoot: workspace,
    repoRoot: resolve('.'),
    nativePort: adapter,
  });
  cleanup.push(() => app.close());
  async function call<T>(request: AppRequest): Promise<T> {
    const result = await app.invoke(request);
    if (!result.ok) throw new AppError(result.error.code, result.error.message);
    return result.data as T;
  }
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'synthetic E2',
  });
  const e = await call<EvidenceRecord>({ operation: 'evidence.addNative', caseId, path: source });
  const list = (path = '') =>
    call({ operation: 'files.list', evidenceId: e.id, path, page: 0, pageSize: 100 });
  await list();
  const destination = join(output, 'out.body');
  const request = {
    operation: 'files.mactimeExport',
    evidenceId: e.id,
    nodeId: 'part:0',
    destination,
  } as const;
  const wait = async (task: TaskRecord): Promise<TaskRecord> => {
    let terminal = task;
    await vi.waitFor(async () => {
      terminal = await call({ operation: 'tasks.get', taskId: task.id });
      expect(['queued', 'running', 'cancelling']).not.toContain(terminal.state);
    });
    return terminal;
  };
  return {
    app,
    adapter,
    e,
    caseId,
    fake,
    call,
    list,
    wait,
    request,
    source,
    workspace,
    output,
    intercept: (f: typeof hook) => {
      hook = f;
    },
  };
}

it('forwards exact JSON integers; rejects unknown nodes and preserves the session on business errors', async () => {
  const h = await setup();
  const identify = { operation: 'files.identify', evidenceId: h.e.id, nodeId } as const;
  await expect(h.call({ ...identify, nodeId: '/etc/passwd' })).rejects.toMatchObject({
    code: 'NODE_CONTEXT',
  });
  await expect(h.call({ ...identify, operation: 'files.ancestors' })).rejects.toMatchObject({
    code: 'CASE_NOT_OPEN',
  });
  await expect(h.call({ operation: 'timeline.range', evidenceId: h.e.id })).rejects.toMatchObject({
    code: 'CASE_NOT_OPEN',
  });
  await expect(
    h.call({ operation: 'files.lookup', evidenceId: h.e.id, rootId: 'part:0', path: 'missing' }),
  ).rejects.toMatchObject({ code: 'notFound' });
  await expect(h.call(identify)).resolves.toMatchObject({ fileLen: '6' });
  h.intercept(async (_command, args) => {
    expect(stringifyLosslessJson(args)).toContain('"offset":18446744073709551615');
    expect(args.length).toBe(128n);
    throw new AppError('invalidInput', 'offset beyond file size');
  });
  await expect(
    h.call({
      ...identify,
      operation: 'files.strings',
      encoding: 'ascii',
      offset: '18446744073709551615',
      length: '128',
      minLength: 4,
      limit: 20,
    }),
  ).rejects.toMatchObject({ code: 'invalidInput' });
  expect(h.fake.close).not.toHaveBeenCalled();
  await expect(h.list()).resolves.toMatchObject({
    items: [expect.objectContaining({ name: sample.name })],
  });
});

it('drops a late identification after viewEpoch changes without releasing the live session', async () => {
  const h = await setup();
  let finish!: (raw: unknown) => void;
  let entered!: () => void;
  const called = new Promise<void>((ready) => {
    entered = ready;
  });
  h.intercept(async () => {
    entered();
    return new Promise((done) => {
      finish = done;
    });
  });
  const old = h.app.invoke({ operation: 'files.identify', evidenceId: h.e.id, nodeId });
  await called;
  await h.adapter.bitlockerSelect(h.e, 1);
  finish(magika);
  await expect(old).resolves.toMatchObject({ ok: false, error: { code: 'NATIVE_VIEW_CHANGED' } });
  expect(h.fake.close).not.toHaveBeenCalled();
  await expect(h.adapter.sessionToken(h.e.id, { bindView: true })).resolves.toEqual(
    expect.any(String),
  );
});

it('rejects existing, evidence and workspace targets then rejects mismatched bytes', async () => {
  const h = await setup();
  const existing = join(h.output, 'existing.body');
  await writeFile(existing, 'keep');
  const nativeWrite = vi.fn(async (_command, args) => {
    await writeFile(String(args.destination), 'mactime');
    return summary;
  });
  h.intercept(nativeWrite);
  for (const [destination, code] of [
    [existing, 'OUTPUT_EXISTS'],
    [h.source, 'EVIDENCE_WRITE'],
    [join(h.workspace, 'out.body'), 'WORKSPACE_WRITE'],
  ])
    await expect(h.call({ ...h.request, destination })).rejects.toMatchObject({ code });
  expect(nativeWrite).not.toHaveBeenCalled();
  expect(await readFile(existing, 'utf8')).toBe('keep');
  const task = await h.call<TaskRecord>(h.request);
  expect(task.cancellable).toBe(task.state === 'queued');
  expect(await h.wait(task)).toMatchObject({ state: 'failed', errorCode: 'OUTPUT_VERIFICATION' });
  expect(await readdir(h.output)).toEqual(['existing.body']);
});

it.skipIf(process.platform !== 'linux')(
  'guards the work until terminal and refuses replaced output parents',
  async () => {
    const h = await setup();
    let resume!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>((ready) => {
      resume = ready;
    });
    const started = new Promise<void>((ready) => {
      entered = ready;
    });
    h.intercept(async (_command, args) => {
      await writeFile(String(args.destination), 'body1\n');
      entered();
      await blocked;
      return summary;
    });
    const task = await h.call<TaskRecord>(h.request);
    await started;
    try {
      await expect(
        h.call({
          operation: 'cases.nativeLock',
          evidenceId: h.e.id,
          caseId: h.caseId,
          locked: true,
        }),
      ).rejects.toMatchObject({ code: 'CASE_BUSY' });
      await expect(
        h.call({ operation: 'bitlocker.select', evidenceId: h.e.id, partitionId: 1 }),
      ).rejects.toMatchObject({ code: 'CASE_BUSY' });
      await expect(h.call({ operation: 'tasks.cancel', taskId: task.id })).rejects.toMatchObject({
        code: 'TASK_NOT_CANCELLABLE',
      });
      await rename(h.output, h.output + '-moved');
      await mkdir(h.output);
    } finally {
      resume();
    }
    expect(await h.wait(task)).toMatchObject({ state: 'failed', errorCode: 'UNSAFE_PATH' });
    expect(await readdir(h.output)).toEqual([]);
    expect(await readdir(h.output + '-moved')).toEqual([]);
    await expect(h.list()).resolves.toMatchObject({ items: expect.any(Array) });
  },
);

it('keeps non-file kinds, preview ranges and mactime receipts scoped to their source', () => {
  expect(flatNonFileLabels).toEqual({ symlink: '符号链接', unallocated: '未分配', dir: '目录' });
  for (const mode of ['identify', 'strings']) expect(showInitialPreviewRange(mode)).toBe(false);
  for (const mode of ['text', 'hex']) expect(showInitialPreviewRange(mode)).toBe(true);
  const receipt = {
    id: randomUUID(),
    journalKind: 'mactime-export',
    state: 'succeeded',
  } as TaskRecord;
  expect(mactimeReceiptTask([receipt])).toBeUndefined();
  expect(mactimeReceiptTask([receipt], randomUUID())).toBeUndefined();
  expect(mactimeReceiptTask([receipt], receipt.id)).toBe(receipt);
});
