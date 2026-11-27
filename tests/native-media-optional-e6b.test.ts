import { randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, rmdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@domain/errors';
import {
  nativeMediaLease,
  ocrScanResult,
  qrScanResult,
  recognitionBuild,
  requestSchema,
} from '@contracts';
import { NativeMediaLeases } from '@adapters/native-media';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import type { EvidenceRecord } from '@contracts';
import { runInspectTools } from '@adapters/native-inspect-tools';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { linkFileOrJunction } from './fixtures/file-link';

const evidenceId = randomUUID(),
  nodeId = 'opaque:node',
  leaseId = randomUUID();
const req = (operation: string, fields: object) =>
  requestSchema.safeParse({ operation, evidenceId, ...fields });
it('checks E6-B request bounds without converting file offsets to JS numbers', () => {
  expect(
    req('files.preview', { path: nodeId, offset: '9007199254740993', length: 65536 }),
  ).toMatchObject({
    success: true,
    data: { offset: '9007199254740993' },
  });
  for (const offset of [-1, '1e4', '-1', '1.5', ''])
    expect(req('files.preview', { path: nodeId, offset }).success).toBe(false);
  for (const length of [0, 65537, 1.5])
    expect(req('files.preview', { path: nodeId, length }).success).toBe(false);
  expect(req('files.nativeMediaCreate', { nodeId, ext: 'mp4' }).success).toBe(true);
  for (const ext of ['', '../x', 'wav\n', 'wav.exe', 'longer', '/bin'])
    expect(req('files.nativeMediaCreate', { nodeId, ext }).success).toBe(false);
  expect(req('files.nativeMediaCreate', { nodeId, path: '/tmp/fake' }).success).toBe(false);
  expect(req('files.nativeMediaRelease', { leaseId }).success).toBe(true);
  expect(req('files.nativeMediaRelease', { leaseId: '../x' }).success).toBe(false);
  expect(req('files.qrScan', { nodeId, expectedCount: 1 }).success).toBe(true);
  for (const expectedCount of [0, -1, 0.25, '1', 2 ** 32])
    expect(req('files.qrScan', { nodeId, expectedCount }).success).toBe(false);
  expect(req('files.ocrScan', { nodeId }).success).toBe(true);
  expect(req('files.ocrScan', { nodeId: 'x\0' }).success).toBe(false);
  expect(
    nativeMediaLease.safeParse({ leaseId, path: '/tmp/x', size: '18446744073709551615' }).success,
  ).toBe(true);
  expect(
    nativeMediaLease.safeParse({ leaseId, path: '/tmp/x', size: '18446744073709551616' }).success,
  ).toBe(false);
});

it('passes native disabled and model errors through, with no successful result', async () => {
  for (const [request, expectedCommand, message] of [
    [
      { operation: 'files.qrScan', expectedCount: 1 },
      'files qr-codes scan',
      '二维码识别未启用：请用 just build-full',
    ],
    [
      { operation: 'files.ocrScan' },
      'files ocr scan',
      '文字识别（OCR）未启用：请用 just build-full',
    ],
    [{ operation: 'files.ocrScan' }, 'files ocr scan', '找不到 OCR 模型'],
  ] as const) {
    const error = new AppError('internal', message);
    const send = vi.fn().mockRejectedValue(error);
    await expect(
      runInspectTools({ ...request, nodeId, evidenceId }, send, { imageId: 'x' }),
    ).rejects.toBe(error);
    expect(send.mock.calls[0]?.[0]).toBe(expectedCommand);
  }
});

it('validates enabled native DTOs, preserves fields, and distinguishes genuine empty from malformed', async () => {
  const qr = {
    width: 320,
    height: 240,
    attempts: 2,
    cancelled: false,
    detector: 'standard',
    codes: [
      {
        text: 'test',
        points: [
          [1, 2],
          [5, 6],
        ],
        transform: 'original',
      },
    ],
    nativeExtra: true,
  };
  const ocr = {
    width: 320,
    height: 240,
    count: 1,
    regions: [{ text: 'hello', confidence: 0.95, points: [[1.5, 4]] }],
  };
  const status = recognitionBuild.parse({ qrcode: false, ocr: true, ocrCuda: false });
  expect(status).toEqual({ qrcode: false, ocr: true, ocrCuda: false });
  expect(recognitionBuild.parse({})).toEqual({ qrcode: null, ocr: null, ocrCuda: null });
  expect(qrScanResult.parse({ ...qr, codes: [] }).codes).toEqual([]);
  expect(ocrScanResult.parse({ ...ocr, regions: [], count: 0 }).regions).toEqual([]);
  expect(qrScanResult.safeParse({ ...qr, width: 0 }).success).toBe(false);
  expect(
    qrScanResult.safeParse({ ...qr, codes: [{ ...qr.codes[0], points: [[0]] }] }).success,
  ).toBe(false);
  expect(ocrScanResult.safeParse({ ...ocr, count: 2 }).success).toBe(false);
  expect(
    ocrScanResult.safeParse({ ...ocr, regions: [{ ...ocr.regions[0], confidence: 2 }] }).success,
  ).toBe(false);
  await expect(
    runInspectTools(
      { operation: 'files.qrScan', nodeId, evidenceId, expectedCount: 1 },
      vi.fn().mockResolvedValue(qr),
      { imageId: 'img' },
    ),
  ).resolves.toEqual(qr);
  await expect(
    runInspectTools(
      { operation: 'files.ocrScan', nodeId, evidenceId },
      vi.fn().mockResolvedValue(ocr),
      { imageId: 'img' },
    ),
  ).resolves.toEqual(ocr);
  await expect(
    runInspectTools(
      { operation: 'files.ocrScan', nodeId, evidenceId },
      vi.fn().mockResolvedValue([]),
      { imageId: 'img' },
    ),
  ).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' });
});

describe('native media copy ownership', () => {
  let root: string, path: string, session: LovelyCarveSession, leases: NativeMediaLeases;
  const request = vi.fn(async (_cmd: string, _args: unknown) => null);
  const current = () => {};
  beforeEach(async () => {
    request.mockClear();
    root = await mkdtemp(join(tmpdir(), 'lc-e6b-'));
    const dir = join(root, randomUUID());
    await mkdir(dir);
    path = join(dir, 'copy.wav');
    await writeFile(path, '1234');
    session = { mediaScratchRoot: root, request } as unknown as LovelyCarveSession;
    leases = new NativeMediaLeases();
  });
  afterEach(() => rm(root, { recursive: true, force: true }));
  const create = () => leases.create(evidenceId, session, '4', async () => path, current);

  it('unlinks after last release, rejecting foreign, unknown or duplicate IDs without dispatch', async () => {
    const [a, b] = await Promise.all([create(), create()]);
    expect(a.leaseId).not.toBe(b.leaseId);
    for (const [owner, id] of [
      [randomUUID(), a.leaseId],
      [evidenceId, randomUUID()],
    ] as const)
      await expect(leases.release(owner, id)).rejects.toMatchObject({
        code: 'MEDIA_LEASE_NOT_FOUND',
      });
    expect(request).not.toHaveBeenCalled();
    await leases.release(evidenceId, a.leaseId);
    expect(await readFile(path, 'utf8')).toBe('1234');
    await leases.release(evidenceId, b.leaseId);
    await expect(access(path)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(leases.release(evidenceId, b.leaseId)).rejects.toMatchObject({
      code: 'MEDIA_LEASE_NOT_FOUND',
    });
    expect(request.mock.calls).toEqual([
      ['files media release', { taskId: a.leaseId }],
      ['files media release', { taskId: b.leaseId }],
    ]);
  });

  it('releases an unpublishable wrong-size copy and never unlinks a linked target', async () => {
    await expect(
      leases.create(evidenceId, session, '5', async () => path, current),
    ).rejects.toMatchObject({ code: 'MEDIA_SHORT_READ' });
    await expect(access(path)).rejects.toMatchObject({ code: 'ENOENT' });
    const outsideDir = join(root, 'source');
    const outside = join(outsideDir, 'copy.wav');
    await mkdir(outsideDir);
    await writeFile(outside, 'keep');
    await linkFileOrJunction(outside, path, async () => {
      await rmdir(dirname(path));
      await symlink(outsideDir, dirname(path), 'junction');
    });
    expect(await readFile(path, 'utf8')).toBe('keep');
    await expect(create()).rejects.toMatchObject({ code: 'MEDIA_SCRATCH_PATH' });
    expect(await readFile(outside, 'utf8')).toBe('keep');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('cleans a late materialization when the view changes before publication', async () => {
    let active = true,
      begin!: () => void,
      resume!: () => void;
    const started = new Promise<void>((r) => (begin = r));
    const ready = new Promise<void>((r) => (resume = r));
    const result = leases.create(
      evidenceId,
      session,
      '4',
      async () => {
        begin();
        await ready;
        return path;
      },
      () => {
        if (!active) throw new AppError('NATIVE_VIEW_CHANGED', 'view changed');
      },
    );
    const rejected = expect(result).rejects.toMatchObject({ code: 'NATIVE_VIEW_CHANGED' });
    await started;
    active = false;
    resume();
    await rejected;
    expect(request).toHaveBeenCalledOnce();
    await expect(access(path)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

it('removes its private temporary directory when the child exits abnormally', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lc-e6b-exit-'));
  // A test-only JSONL peer leaves a copy behind, then exits without cleanup.
  const peer = `
    const fs = require('node:fs');
    const rl = require('node:readline').createInterface({ input: process.stdin });
    rl.on('line', line => {
      const { id, command } = JSON.parse(line);
      if (command === 'force exit') process.exit(7);
      const copy = require('node:path').join(process.env.TMPDIR, 'copy.wav');
      fs.writeFileSync(copy, 'synthetic');
      console.log(JSON.stringify({ id, result: copy }));
    });
  `;
  const session = new LovelyCarveSession(process.execPath, {
    prefixArgs: ['-e', peer, '--'],
    privateTempRoot: root,
  });
  try {
    const copy = (await session.request('make copy')) as string;
    expect(await readFile(copy, 'utf8')).toBe('synthetic');
    await expect(session.request('force exit')).rejects.toMatchObject({ code: 'ENGINE_EXIT' });
    await expect(access(copy)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await session.close();
    await rm(root, { recursive: true, force: true });
  }
});

it('drops a successful recognition reply from a retired native session', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lc-e6b-scan-'));
  const workspace = join(root, 'workspace'),
    source = join(root, 'source.img');
  await mkdir(workspace);
  await writeFile(source, 'synthetic');
  let dispatch!: () => void, complete!: (value: unknown) => void;
  const admitted = new Promise<void>((done) => (dispatch = done));
  const late = new Promise<unknown>((done) => (complete = done));
  const session = {
    close: vi.fn(async () => {}),
    async request(command: string) {
      switch (command) {
        case 'system get':
          return { qrcode: false, ocr: true };
        case 'images open':
          return { id: 'old-image', partitions: [] };
        case 'files list':
          return {
            items: [
              {
                id: nodeId,
                name: 'image.png',
                kind: 'file',
                size: '4',
                deleted: false,
                timestamps: {},
              },
            ],
            nextCursor: null,
            truncated: false,
          };
        case 'files ocr scan':
          dispatch();
          return late;
        default:
          throw new Error(command);
      }
    },
  } as unknown as LovelyCarveSession;
  const adapter = new NativeEvidenceAdapter(workspace, 'test', () => session);
  try {
    const registered = await adapter.register(source);
    const evidence: EvidenceRecord = {
      id: evidenceId,
      caseId: randomUUID(),
      kind: 'native',
      name: registered.name,
      sourcePath: registered.root,
      sourceFingerprint: registered.sourceFingerprint,
      createdAt: '',
    };
    await adapter.list(evidence, '', 0, 20);
    const response = adapter.inspectTools(evidence, {
      operation: 'files.ocrScan',
      evidenceId,
      nodeId,
    });
    const rejected = expect(response).rejects.toMatchObject({ code: 'NATIVE_VIEW_CHANGED' });
    await admitted;
    await adapter.release(evidenceId);
    complete({ width: 10, height: 10, count: 0, regions: [] });
    await rejected;
  } finally {
    await adapter.close();
    await rm(root, { recursive: true, force: true });
  }
});
