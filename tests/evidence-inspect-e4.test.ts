import { TaskService } from '@modules/tasks/src/service';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { requestSchema, contentStat, evidenceInfo, type EvidenceRecord } from '@contracts';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { runInspectTools, type InspectSend } from '@adapters/native-inspect-tools';
import type { LovelyCarveSession } from '@adapters/lovelycarve';
import { AppError } from '@domain/errors';
import { parseLosslessJson, stringifyLosslessJson } from '@domain/json';

const evidenceId = randomUUID();
const scope = { evidenceId };
const nodeId = 'ext4:part:0:12';
const tuple = { volId: '0', metaAddr: '12', metaAddrHigh: '0' };
const operations = [
  { operation: 'evidence.info' },
  { operation: 'evidence.multiHash', algorithms: ['sha256'] },
  { operation: 'evidence.driveLetters' },
  { operation: 'engines.modules' },
  { operation: 'files.textPreview', nodeId },
  { operation: 'files.contentStat', nodeId },
  { operation: 'files.tree' },
  { operation: 'indexes.lookupMeta', query: tuple },
  { operation: 'indexes.delete', volumeKey: 'part:0', confirmed: true },
  { operation: 'ios.audit' },
  { operation: 'evidence.dockerStatus', rootId: 'root' },
  { operation: 'evidence.dockerBuild', rootId: 'root' },
];
it.each(operations)('validates the exact request scope for $operation', (operation) => {
  const standalone = operation.operation === 'engines.modules';
  expect(requestSchema.safeParse(standalone ? operation : { ...operation, ...scope }).success).toBe(
    true,
  );
  expect(requestSchema.safeParse({ ...operation, evidenceId: 'bad' }).success).toBe(false);
  if (!standalone) expect(requestSchema.safeParse(operation).success).toBe(false);
  else expect(requestSchema.safeParse({ ...operation, ...scope }).success).toBe(false);
});
it('rejects ambiguous algorithms, invalid policies and paths, and destructive calls without confirmation', () => {
  const reject = (op: number, fields: object) =>
    expect(requestSchema.safeParse({ ...operations[op], ...scope, ...fields }).success).toBe(false);
  for (const algorithms of [[], ['sha1', 'sha1'], ['blake3']]) reject(1, { algorithms });
  reject(1, { readFaultPolicy: 'ignore' });
  reject(4, { maxBytes: 2097153 });
  reject(4, { maxBytes: 0 });
  for (const depth of [0, 17]) reject(6, { depth });
  reject(6, { limit: 5001 });
  for (const path of ['../b', 'a/../b', '/etc', 'C:/x', 'a\\b', 'x\0']) reject(6, { path });
  for (const confirmed of [undefined, false, 'true']) reject(8, { confirmed });
  expect(requestSchema.parse({ ...operations[6], ...scope })).toMatchObject({
    depth: 2,
    limit: 500,
  });
  expect(requestSchema.parse({ ...operations[4], ...scope })).toMatchObject({ maxBytes: 262144 });
  reject(7, { query: { ...tuple, metaAddr: '0' } });
  reject(7, { query: { ...tuple, metaAddr: '9223372036854775808' } });
  reject(7, { query: { ...tuple, metaAddr: Number.MAX_SAFE_INTEGER + 1 } });
});
it('preserves exact raw u64s and sends signed MetaAddr as JSON integers', async () => {
  const big = '18446744073709551615';
  const info = {
    id: 'img',
    path: 'fixture',
    sourceFormat: 'raw',
    sizeBytes: parseLosslessJson(big),
    sectorSize: 512,
    partitions: [{ id: 0, kind: 'ext4', startLba: '0', lengthLba: big, extra: 1 }],
    extra: 'kept',
  };
  expect(evidenceInfo.parse(info)).toMatchObject({
    sizeBytes: big,
    extra: 'kept',
    partitions: [{ lengthLba: big, extra: 1 }],
  });
  expect(evidenceInfo.safeParse({ ...info, sizeBytes: Number(big) }).success).toBe(false);
  expect(
    contentStat.parse({
      nodeId,
      size: big,
      inode: big,
      mode: null,
      mime: 'text/plain',
      magicHex: null,
      entropy: null,
      dataRuns: [{ logicalOffset: big, physicalOffset: big, length: 1, extra: true }],
    }).dataRuns[0],
  ).toMatchObject({ logicalOffset: big, physicalOffset: big, length: '1', extra: true });
  const send = vi.fn<InspectSend>(async () => nodeId);
  await runInspectTools(
    {
      operation: 'indexes.lookupMeta',
      ...scope,
      query: { ...tuple, metaAddrHigh: '-9223372036854775808' },
    },
    send,
    { imageId: 'signed' },
  );
  expect(stringifyLosslessJson(send.mock.calls[0]![1])).toContain(
    '"metaAddrHigh":-9223372036854775808',
  );
  expect(send.mock.calls[0]![2]).toEqual({ includeImage: false });
});
it('suppresses a strict result reporting read faults; only confirmed index deletion sets force', async () => {
  const send = vi.fn<InspectSend>(async () => ({
    md5: null,
    sha1: null,
    sha256: 'a'.repeat(64),
    sm3: null,
    badRegions: [{ offset: 0, len: 512 }],
    syntheticBytes: 512,
    readFaultsDetected: true,
  }));
  const req = {
    operation: 'evidence.multiHash' as const,
    ...scope,
    algorithms: ['sha256' as const],
    readFaultPolicy: 'strict' as const,
  };
  await expect(runInspectTools(req, send, { imageId: 'img' })).rejects.toMatchObject({
    code: 'IMAGE_HASH_READ_FAULT',
  });
  await expect(
    runInspectTools({ ...req, readFaultPolicy: 'zeroFillAndReport' }, send, { imageId: 'img' }),
  ).resolves.toMatchObject({ syntheticBytes: '512', readFaultsDetected: true });
  expect(send.mock.calls[0]![2]).not.toHaveProperty('force');
  const drop = vi.fn<InspectSend>(async () => null);
  await runInspectTools(
    { operation: 'indexes.delete', ...scope, volumeKey: 'part:0', confirmed: true },
    drop,
    { imageId: 'img' },
  );
  expect(drop).toHaveBeenCalledWith('indexes delete', { volumeKey: 'part:0' }, { force: true });
});
it('guards absence, lock and node scope, and retains the session on native analysis errors', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-e4-'));
  const src = join(root, 'fixture'),
    dataRoot = join(root, 'work');
  await writeFile(src, 'synthetic');
  await mkdir(dataRoot);
  const close = vi.fn(async () => {});
  let dir = '';
  let locked = true;
  let snapshot: { id: string; status: string }[] = [];
  const fake = {
    close,
    request: vi.fn(async (cmd: string, args: Record<string, unknown> = {}) => {
      switch (cmd) {
        case 'system get':
          return {};
        case 'images open':
          return { id: 'img', partitions: [] };
        case 'files list':
          return {
            items: [
              {
                id: nodeId,
                name: 'synthetic',
                kind: 'file',
                size: '4',
                deleted: false,
                timestamps: {},
              },
            ],
            nextCursor: null,
            truncated: false,
          };
        case 'cases create':
          dir = String(args.dir);
          return {};
        case 'cases get':
          return { id: 'case', dir, locked, createdAt: '', updatedAt: '' };
        case 'tasks list':
          return snapshot;
        case 'images drive-letters list':
          return { assignments: [], ambiguous: false };
        case 'files text get':
          return { text: 'abc', encoding: 'GBK', fromBom: false, hadErrors: false };
        case 'ios-backups audit':
          throw new AppError('invalidInput', 'not folder evidence');
        case 'files docker get':
          throw new AppError('invalidInput', 'not a Docker container');
        default:
          throw new Error(cmd);
      }
    }),
  };
  const adapter = new NativeEvidenceAdapter(
    dataRoot,
    'test',
    () => fake as unknown as LovelyCarveSession,
  );
  try {
    const fp = await adapter.register(src);
    const e: EvidenceRecord = {
      id: evidenceId,
      caseId: randomUUID(),
      name: fp.name,
      sourcePath: fp.root,
      kind: 'native',
      sourceFingerprint: fp.sourceFingerprint,
      createdAt: '',
    };
    const drop = {
      operation: 'indexes.delete',
      ...scope,
      volumeKey: 'part:0',
      confirmed: true,
    } as const;
    await expect(adapter.inspectTools(e, drop)).rejects.toMatchObject({ code: 'CASE_NOT_OPEN' });
    await adapter.open(e);
    await expect(
      adapter.inspectTools(e, { operation: 'indexes.lookupMeta', ...scope, query: tuple }),
    ).rejects.toMatchObject({ code: 'CASE_NOT_OPEN' });
    const driveLetters = { operation: 'evidence.driveLetters', ...scope } as const;
    await expect(adapter.inspectTools(e, driveLetters)).resolves.toMatchObject({
      ambiguous: false,
    });
    await adapter.openCase(e);
    await expect(adapter.inspectTools(e, drop)).rejects.toMatchObject({ code: 'CASE_LOCKED' });
    fake.request.mockClear();
    await expect(adapter.inspectTools(e, driveLetters)).rejects.toMatchObject({
      code: 'CASE_LOCKED',
    });
    expect(fake.request).not.toHaveBeenCalledWith(
      'images drive-letters list',
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
    locked = false;
    for (const status of ['queued', 'running', 'cancelling']) {
      snapshot = [{ id: 'snapshot:img:part:0', status }];
      await expect(adapter.inspectTools(e, drop)).rejects.toMatchObject({ code: 'CASE_BUSY' });
    }
    expect(fake.request.mock.calls.some(([cmd]) => cmd === 'indexes delete')).toBe(false);
    await expect(
      adapter.inspectTools(e, { operation: 'files.contentStat', ...scope, nodeId }),
    ).rejects.toMatchObject({ code: 'NODE_CONTEXT' });
    await adapter.list(e, '', 0, 30);
    await expect(
      adapter.inspectTools(e, { operation: 'ios.audit', ...scope }),
    ).rejects.toMatchObject({ code: 'invalidInput' });
    await expect(
      adapter.inspectTools(e, { operation: 'evidence.dockerStatus', ...scope, rootId: 'root' }),
    ).rejects.toMatchObject({ code: 'invalidInput' });
    await expect(
      adapter.inspectTools(e, { operation: 'files.textPreview', ...scope, nodeId, maxBytes: 3 }),
    ).resolves.toMatchObject({ text: 'abc', truncated: true });
    expect(close).not.toHaveBeenCalled();
  } finally {
    await adapter.close();
    await rm(root, { recursive: true, force: true });
  }
});

it('drains a noncancellable image hash before closing its case resources', async () => {
  const service = new TaskService(randomUUID, () => new Date().toISOString());
  const caseId = randomUUID();
  let finish!: () => void;
  const running = new Promise<void>((ready) => {
    finish = ready;
  });
  const task = service.start(
    '整盘多算法哈希',
    async (signal) => {
      await running;
      signal.throwIfAborted();
      return 'completed';
    },
    caseId,
    true,
    evidenceId,
    { cancellable: false },
  );
  let drained = false;
  const close = service.cancelCase(caseId).then(() => {
    drained = true;
  });
  try {
    await Promise.resolve();
    expect(drained).toBe(false);
    expect(service.get(task.id)?.state).toBe('running');
    expect(() => service.cancel(task.id)).toThrow('当前任务不支持取消');
  } finally {
    finish();
    await close;
  }
  expect(service.get(task.id)).toMatchObject({ state: 'succeeded', result: 'completed' });
});
