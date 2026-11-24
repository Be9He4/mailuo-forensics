import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createApplication } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { runCaseFacts } from '@adapters/native-case-facts';
import type { LovelyCarveSession } from '@adapters/lovelycarve';
import {
  caseFactsWrites,
  derivedNodeLimit,
  fileMultiDigest,
  requestSchema,
  type AppRequest,
  type CaseFactsRequest,
  type CaseRecord,
  type EvidenceRecord,
} from '@contracts';
import { AppError } from '@domain/errors';
import { parseLosslessJson, stringifyLosslessJson } from '@domain/json';

const id = randomUUID(),
  nodeId = 'ntfs:part:0:17';
const md5 = 'a'.repeat(32);
const report = {
  label: 'txt',
  mimeType: 'text/plain',
  group: 'text',
  description: 'Text',
  extensions: ['txt'],
  isText: true,
  score: 1,
  inferred: false,
  fileLen: '2',
};
const all = { evidenceId: id },
  nodeIds = [nodeId];
const requests: CaseFactsRequest[] = [
  { operation: 'files.multiHash', ...all, nodeId, algos: ['md5'] },
  { operation: 'evidence.digestsList', ...all },
  { operation: 'evidence.digestsGet', ...all, nodeIds },
  { operation: 'evidence.digestsSave', ...all, entries: { [nodeId]: { md5 } } },
  { operation: 'evidence.fileTypesList', ...all },
  { operation: 'evidence.fileTypesGet', ...all, nodeIds },
  { operation: 'evidence.fileTypesSave', ...all, entries: { [nodeId]: report } },
  { operation: 'evidence.tagsList', ...all },
  { operation: 'evidence.tagsGet', ...all, nodeIds },
  { operation: 'evidence.tagsEdit', ...all, upserts: { [nodeId]: 'review' }, deleteNodeIds: [] },
  { operation: 'evidence.tagsReplace', ...all, entries: {}, confirmed: true },
  { operation: 'cases.nativeOptionsList', ...all, prefix: 'test.' },
  { operation: 'cases.nativeOptionsSave', ...all, entries: [{ key: 'test.1', value: '' }] },
];
const reads = requests.filter((req) => !caseFactsWrites.some((name) => name === req.operation));
const writes = requests.filter((req) => !reads.includes(req));

it.each(requests)('validates scope and fields for $operation', (req) => {
  expect(requestSchema.safeParse(req).success).toBe(true);
  expect(requestSchema.safeParse({ ...req, evidenceId: 'insecure-uuid' }).success).toBe(false);
  expect(requestSchema.safeParse({ ...req, command: 'arbitrary' }).success).toBe(false);
});
it('bounds node queries, selected algorithms and destructive writes', () => {
  for (const algos of [[], ['blake3'], ['md5', 'md5']])
    expect(requestSchema.safeParse({ ...requests[0], algos }).success).toBe(false);
  for (const operation of ['evidence.digestsGet', 'evidence.fileTypesGet', 'evidence.tagsGet']) {
    const current = { ...all, operation };
    for (const nodeIds of [[], [''], ['nul\0id'], Array(derivedNodeLimit + 1).fill(nodeId)])
      expect(requestSchema.safeParse({ ...current, nodeIds }).success).toBe(false);
    expect(
      requestSchema.safeParse({ ...current, nodeIds: Array(derivedNodeLimit).fill(nodeId) })
        .success,
    ).toBe(true);
  }
  const over = Object.fromEntries(
    Array.from({ length: derivedNodeLimit + 1 }, (_, i) => [String(i), 'x']),
  );
  const replace = { operation: 'evidence.tagsReplace', ...all, entries: {} };
  for (const confirmed of [undefined, false, 'true'])
    expect(requestSchema.safeParse({ ...replace, confirmed }).success).toBe(false);
  expect(requestSchema.safeParse({ ...replace, confirmed: true, entries: over }).success).toBe(
    false,
  );
  expect(
    requestSchema.safeParse({
      operation: 'evidence.tagsEdit',
      ...all,
      upserts: { [nodeId]: 'x' },
      deleteNodeIds: Array(derivedNodeLimit).fill(nodeId),
    }).success,
  ).toBe(false);
  for (const operation of [
    'evidence.digestsSave',
    'evidence.fileTypesSave',
    'cases.nativeOptionsSave',
  ])
    for (const entries of [{}, []])
      expect(requestSchema.safeParse({ operation, ...all, entries }).success).toBe(false);
});

const hash = {
  md5,
  sha1: null,
  sha256: null,
  sm3: null,
  bytesHashed: 2,
  truncated: false,
  readFaultsDetected: false,
  syntheticBytes: 0,
  badRegions: [],
};
it('preserves unsigned transport fields and extensions without rounding in either direction', async () => {
  const max = '18446744073709551615';
  expect(
    fileMultiDigest.parse({
      ...hash,
      bytesHashed: parseLosslessJson(max),
      extension: 'kept',
      badRegions: [{ offset: max, len: 2, extension: 'region' }],
    }),
  ).toMatchObject({
    bytesHashed: max,
    extension: 'kept',
    badRegions: [{ offset: max, len: '2', extension: 'region' }],
  });
  expect(fileMultiDigest.safeParse({ ...hash, bytesHashed: Number(max) }).success).toBe(false);
  const entries = { [nodeId]: { ...report, fileLen: max, modelExtension: 'kept' } };
  const send = vi.fn(async (_cmd: string, _args: Record<string, unknown>) => true);
  await runCaseFacts(send, { ...all, operation: 'evidence.fileTypesSave', entries });
  expect(stringifyLosslessJson(send.mock.calls[0]![1])).toContain(`"file_len":${max}`);
  expect(send.mock.calls[0]![1]).toMatchObject({
    entries: { [nodeId]: { mime_type: 'text/plain', is_text: true, modelExtension: 'kept' } },
  });
  expect(
    requestSchema.safeParse({
      ...all,
      operation: 'evidence.fileTypesSave',
      entries: { [nodeId]: { ...report, fileLen: Number(max) } },
    }).success,
  ).toBe(false);
});

it('uses the CLI confirmation envelope, case-level args, and refuses false write results', async () => {
  const send = vi.fn(async () => true);
  await runCaseFacts(send, {
    ...all,
    operation: 'evidence.tagsReplace',
    entries: {},
    confirmed: true,
  });
  expect(send).toHaveBeenCalledWith('images tags update', { entries: {} }, { force: true });
  const options = [{ key: 'e3.test', value: 'on', vendorExtension: 'new' }];
  const list = vi.fn(async () => options);
  await expect(
    runCaseFacts(list, { ...all, operation: 'cases.nativeOptionsList', prefix: 'e3.' }),
  ).resolves.toEqual(options);
  expect(list).toHaveBeenCalledWith(
    'cases options list',
    { prefix: 'e3.' },
    { includeImage: false },
  );
  for (const req of writes)
    await expect(runCaseFacts(async () => false, req)).rejects.toMatchObject({
      code: req.operation === 'cases.nativeOptionsSave' ? 'ENGINE_SCHEMA' : 'CASE_FACTS_NOT_SAVED',
    });
});

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'e3-facts-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'source'),
    workspace = join(root, 'work');
  await writeFile(source, 'synthetic');
  let dir = '',
    locked = false,
    registered = true,
    businessError = false;
  const file = {
    id: nodeId,
    kind: 'file',
    name: 'note.txt',
    size: 2,
    deleted: false,
    timestamps: {},
  };
  const ask = vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    switch (command) {
      case 'system get':
        return {};
      case 'images open':
        return {
          id: 'image',
          partitions: [
            { id: 0, kind: 'ntfs', startLba: 0, lengthLba: 10 },
            { id: 1, kind: 'bitlocker', startLba: 10, lengthLba: 10 },
            { id: 2, kind: 'ntfs', startLba: 20, lengthLba: 10 },
          ],
        };
      case 'bitlocker get':
        return { locked: true };
      case 'bitlocker metadata get':
        return {};
      case 'files list':
        return {
          items: [file, { ...file, id: 'ntfs:part:0:18', kind: 'dir' }],
          truncated: false,
          nextCursor: null,
        };
      case 'cases create':
        dir = String(args.dir);
        return {};
      case 'cases get':
        return { id, dir, locked, createdAt: '', updatedAt: '' };
      case 'cases evidence list':
        return registered ? [{ imageId: 'image' }] : [];
      case 'images tags list':
      case 'images tags get':
      case 'images digests get':
      case 'images file-types get':
        return {};
      case 'images tags edit':
        return true;
      case 'files get':
        throw new AppError('notFound', 'orphaned node');

      case 'files hash':
        if (businessError) throw new AppError('invalidInput', 'native hash refusal');
        return hash;
      default:
        throw Error(command);
    }
  });
  const close = vi.fn(async () => {});
  const adapter = new NativeEvidenceAdapter(
    workspace,
    'test',
    () => ({ request: ask, close }) as unknown as LovelyCarveSession,
  );
  const app = await createApplication({
    dataRoot: workspace,
    repoRoot: resolve('.'),
    nativePort: adapter,
  });
  cleanup.push(() => app.close());
  async function call<T = unknown>(req: AppRequest): Promise<T> {
    const r = await app.invoke(req);
    if (!r.ok) throw new AppError(r.error.code, r.error.message);
    return r.data as T;
  }
  const { id: caseId } = await call<CaseRecord>({ operation: 'cases.create', name: 'E3 fixture' });
  const evidence = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId,
    path: source,
  });
  const list = () =>
    call({ operation: 'files.list', evidenceId: evidence.id, path: '', page: 0, pageSize: 100 });
  return {
    adapter,
    evidence,
    ask,
    close,
    list,
    call,
    open: () => call({ operation: 'cases.nativeOpen', caseId, evidenceId: evidence.id }),
    locked: () => {
      locked = true;
    },
    unregister: () => {
      registered = false;
    },
    refuse: () => {
      businessError = true;
    },
  };
}

it('rejects all 12 case operations before open, and refuses writes only when locked', async () => {
  const h = await setup();
  for (const req of requests.slice(1))
    await expect(h.call({ ...req, evidenceId: h.evidence.id })).rejects.toMatchObject({
      code: 'CASE_NOT_OPEN',
    });
  expect(
    h.ask.mock.calls.some(([cmd]) => /images (digests|tags|file-types)|cases options/.test(cmd)),
  ).toBe(false);
  await h.open();
  h.locked();
  for (const req of writes)
    await expect(h.call({ ...req, evidenceId: h.evidence.id })).rejects.toMatchObject({
      code: 'CASE_LOCKED',
    });
  const tags = { operation: 'evidence.tagsList', evidenceId: h.evidence.id } as const;
  await expect(h.call(tags)).resolves.toEqual({});
  h.unregister();
  await expect(h.call(tags)).rejects.toMatchObject({ code: 'CASE_NOT_OPEN' });
  expect(h.close).not.toHaveBeenCalled();
});

it('rejects non-files and cross-volume nodes, while native business errors preserve the session', async () => {
  const h = await setup();
  await h.open();
  await h.list();
  const req = {
    operation: 'files.multiHash',
    evidenceId: h.evidence.id,
    nodeId,
    algos: ['md5'],
  } satisfies AppRequest;
  await expect(h.call({ ...req, nodeId: 'ntfs:part:0:18' })).rejects.toMatchObject({
    code: 'NODE_CONTEXT',
  });
  h.refuse();
  await expect(h.call(req)).rejects.toMatchObject({ code: 'invalidInput' });
  await expect(h.list()).resolves.toMatchObject({ items: expect.any(Array) });
  expect(h.close).not.toHaveBeenCalled();
  await h.adapter.bitlockerSelect(h.evidence, 2);
  await h.list(); // Even a cached node from another volume cannot be used.
  for (const request of [
    req,
    ...requests.filter(
      (r) => 'nodeIds' in r || caseFactsWrites.slice(0, 3).some((op) => op === r.operation),
    ),
  ])
    await expect(h.call({ ...request, evidenceId: h.evidence.id })).rejects.toMatchObject({
      code: 'NODE_CONTEXT',
    });
});

it('queries unenumerated nodes in one batch and removes orphaned tags without live metadata', async () => {
  const h = await setup();
  await h.open();
  const evidenceId = h.evidence.id;
  const orphan = 'ntfs:part:0:99999';
  const nodeIds = Array.from({ length: 5_000 }, (_, i) => `ntfs:part:0:${20_000 + i}`);
  for (const [operation, cmd] of [
    ['evidence.digestsGet', 'images digests get'],
    ['evidence.fileTypesGet', 'images file-types get'],
    ['evidence.tagsGet', 'images tags get'],
  ] as const) {
    await expect(h.call({ operation, evidenceId, nodeIds })).resolves.toEqual({});
    expect(h.ask.mock.calls.filter(([command]) => command === cmd).map(([, args]) => args)).toEqual(
      [{ imageId: 'image', nodeIds }],
    );
  }
  await expect(
    h.call({ operation: 'evidence.tagsEdit', evidenceId, upserts: {}, deleteNodeIds: [orphan] }),
  ).resolves.toBe(true);
  expect(h.ask.mock.calls.some(([cmd]) => cmd === 'files get')).toBe(false);
  await expect(
    h.call({
      operation: 'evidence.tagsEdit',
      evidenceId,
      upserts: { [orphan]: 'new' },
      deleteNodeIds: [],
    }),
  ).rejects.toMatchObject({ code: 'notFound' });
  expect(h.close).not.toHaveBeenCalled();
});
