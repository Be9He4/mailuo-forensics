import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  nativeMountResponses,
  requestSchema,
  type AppRequest,
  type CaseRecord,
  type EvidenceRecord,
  type TaskRecord,
} from '@contracts';
import { AppError } from '@domain/errors';
import { parseLosslessJson } from '@domain/json';
import {
  requireWindowsMounts,
  NativeMountSession,
  runMountDisk,
} from '@adapters/native-mount-disks';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { createApplication } from '@application';
import { WindowsMountService } from '../packages/application/src/windows-mounts';

const evidenceId = randomUUID();
const caseId = randomUUID();
const mountId = randomUUID();
const local = 'X:\\';
const view = {
  id: mountId,
  image_id: 'image-0',
  root_node_id: 'root',
  mount_point: local,
  running: true,
  share: null,
};
const share = {
  mount_id: mountId,
  share_name: 'LC_trial',
  local_path: local,
  unc_path: '\\\\test.invalid\\LC_trial',
  running: true,
};
const disk = {
  path: '\\\\.\\PhysicalDrive0',
  display: 'PhysicalDrive0',
  size_bytes: '18446744073709551615',
  sector_size: 4096,
  model: null,
  is_removable: false,
};
const wireDisk = {
  path: disk.path,
  display: disk.display,
  sizeBytes: disk.size_bytes,
  sectorSize: disk.sector_size,
  model: disk.model,
  isRemovable: disk.is_removable,
};
const wireShare = {
  mountId,
  shareName: share.share_name,
  localPath: share.local_path,
  uncPath: share.unc_path,
  running: true,
};
const wireView = {
  id: mountId,
  imageId: view.image_id,
  rootNodeId: view.root_node_id,
  mountPoint: local,
  running: true,
  share: null,
};
const commands = [
  ['disks.list', 'disks list', {}, [wireDisk], [{ ...disk, sector_size: '4096' }]],
  [
    'mounts.create',
    'mounts create',
    { imageId: 'image-0', nodeId: 'root', mountPoint: local },
    wireView,
    view,
  ],
  ['mounts.delete', 'mounts delete', { mountId }, null, null],
  ['mounts.list', 'mounts list', {}, [{ ...wireView, share: wireShare }], [{ ...view, share }]],
  ['mounts.share', 'mounts share', { mountId, shareName: 'LC_trial' }, wireShare, share],
  ['mounts.unshare', 'mounts unshare', { mountId }, null, null],
  ['mounts.pointsGet', 'mounts points get', {}, local, local],
  ['mounts.pointsList', 'mounts points list', {}, [local], [local]],
  [
    'mounts.pointsCreate',
    'mounts points create',
    { root: 'D:\\scratch', imageId: 'image-0', name: 'point' },
    'D:\\scratch\\image-0\\point',
    'D:\\scratch\\image-0\\point',
  ],
] as const;
const requests = [
  { operation: 'disks.list', confirmed: true },
  { operation: 'mounts.create', evidenceId, nodeId: 'root', mountPoint: local, confirmed: true },
  { operation: 'mounts.delete', evidenceId, mountId, confirmed: true },
  { operation: 'mounts.list', evidenceId },
  { operation: 'mounts.share', evidenceId, mountId, shareName: 'LC_trial', confirmed: true },
  { operation: 'mounts.unshare', evidenceId, mountId, confirmed: true },
  { operation: 'mounts.pointsGet', evidenceId },
  { operation: 'mounts.pointsList', evidenceId },
  {
    operation: 'mounts.pointsCreate',
    evidenceId,
    root: 'D:\\scratch',
    name: 'Point',
    confirmed: true,
  },
] as const satisfies readonly AppRequest[];
const create = requests[1];
const paths = { reserveRoot: vi.fn(), acceptFolder: vi.fn(), checkFolder: vi.fn() };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

it.each(requests)('checks request shape: $operation', (request) => {
  expect(requestSchema.parse(request)).toEqual(request);
  expect(requestSchema.safeParse({ ...request, engineCommand: 'arbitrary' }).success).toBe(false);
  if ('confirmed' in request)
    expect(requestSchema.safeParse({ ...request, confirmed: false }).success).toBe(false);
  if ('evidenceId' in request)
    expect(requestSchema.safeParse({ ...request, evidenceId: '../foreign' }).success).toBe(false);
  for (const key of ['name', 'root', 'nodeId', 'mountPoint', 'mountId'] as const)
    if (key in request)
      expect(requestSchema.safeParse({ ...request, [key]: '\0' }).success).toBe(false);
});

it.each(commands)(
  'maps %s, validates the reply and preserves native errors',
  async (op, cmd, args, raw, expected) => {
    const send = vi.fn().mockResolvedValue(raw);
    expect(await runMountDisk({ request: send }, op, args)).toEqual(expected);
    expect(send).toHaveBeenCalledWith(
      cmd,
      args,
      undefined,
      op === 'mounts.delete'
        ? { force: true, assertCurrent: undefined }
        : { assertCurrent: undefined },
    );
    send.mockResolvedValueOnce({ unexpected: true });
    await expect(runMountDisk({ request: send }, op, args)).rejects.toMatchObject({
      code: 'ENGINE_SCHEMA',
    });
    const refusal = new AppError('permissionDenied', '原生拒绝访问 / Dokany 不可用');
    send.mockRejectedValueOnce(refusal);
    await expect(runMountDisk({ request: send }, op, args)).rejects.toBe(refusal);
  },
);

it('decodes full u64 and u32 source fields without trusting rounded Numbers', () => {
  const line = JSON.stringify([wireDisk]).replace('"18446744073709551615"', '18446744073709551615');
  expect(nativeMountResponses['disks.list'].parse(parseLosslessJson(line))).toEqual([
    { ...disk, sector_size: '4096' },
  ]);
  for (const invalid of [Number.MAX_SAFE_INTEGER + 1, '-1', '1e5', '18446744073709551616'])
    expect(
      nativeMountResponses['disks.list'].safeParse([{ ...wireDisk, sizeBytes: invalid }]).success,
    ).toBe(false);
  expect(
    nativeMountResponses['disks.list'].safeParse([{ ...wireDisk, sectorSize: '4294967296' }])
      .success,
  ).toBe(false);
  expect(() => requireWindowsMounts('linux')).toThrow(
    expect.objectContaining({ code: 'PLATFORM_UNSUPPORTED' }),
  );
});

it('does not admit external paths or unknown IDs and passes a confirmed share name through', async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce([local])
    .mockResolvedValueOnce(wireView)
    .mockResolvedValueOnce(wireShare)
    .mockResolvedValueOnce(null);
  const mounts = new NativeMountSession({ request: send });
  const current = () => {};
  await expect(
    mounts.invoke({ ...create, mountPoint: 'C:\\outside' }, 'image-0', current, paths),
  ).rejects.toMatchObject({ code: 'MOUNT_POINT_UNOWNED' });
  await expect(mounts.invoke(requests[4], 'image-0', current, paths)).rejects.toMatchObject({
    code: 'MOUNT_NOT_OWNED',
  });
  expect(send).not.toHaveBeenCalled();
  await mounts.invoke(create, 'image-0', current, paths);
  await expect(mounts.invoke(requests[4], 'image-0', current, paths)).resolves.toEqual(share);
  await mounts.close();
  expect(send.mock.calls.map(([cmd, args]) => [cmd, args])).toEqual([
    ['mounts points list', {}],
    ['mounts create', { imageId: 'image-0', nodeId: 'root', mountPoint: local }],
    ['mounts share', { mountId, shareName: 'LC_trial' }],
    ['mounts delete', { mountId }],
  ]);
});

it('rolls back a successful mount arriving from a superseded view', async () => {
  const entered = deferred<void>();
  const reply = deferred<unknown>();
  const send = vi
    .fn()
    .mockResolvedValueOnce([local])
    .mockImplementationOnce(() => {
      entered.resolve();
      return reply.promise;
    })
    .mockResolvedValueOnce(null);
  const mounts = new NativeMountSession({ request: send });
  let current = true;
  const pending = mounts.invoke(
    create,
    'image-0',
    () => {
      if (!current) throw new AppError('NATIVE_VIEW_CHANGED', '视图已切换');
    },
    paths,
  );
  const rejected = expect(pending).rejects.toMatchObject({ code: 'NATIVE_VIEW_CHANGED' });
  await entered.promise;
  current = false;
  reply.resolve(wireView);
  await rejected;
  await mounts.close();
  expect(send.mock.calls.map(([cmd]) => cmd)).toEqual([
    'mounts points list',
    'mounts create',
    'mounts delete',
  ]);
});

describe('mount path policy', () => {
  let root: string, source: string, workspace: string, allowed: string;
  let policy: WindowsMountService['paths'];
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'lc-e6c-path-'));
    source = join(root, 'evidence');
    workspace = join(root, 'workspace');
    allowed = join(root, 'allowed');
    await Promise.all([source, workspace, allowed].map((p) => mkdir(p)));
    policy = new WindowsMountService({}, [workspace], () => [
      {
        id: evidenceId,
        caseId,
        kind: 'directory',
        sourcePath: source,
        createdAt: '',
        name: 'source',
        sourceFingerprint: null,
        detachedAt: 'already detached',
      },
    ]).paths;
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('rejects evidence, workspace, device names and traversal before any write', async () => {
    await expect(policy.reserveRoot(source, 'point')).rejects.toMatchObject({
      code: 'EVIDENCE_WRITE',
    });
    await expect(policy.reserveRoot(join(source, 'nested'), 'point')).rejects.toMatchObject({
      code: 'EVIDENCE_WRITE',
    });
    await expect(policy.reserveRoot(workspace, 'point')).rejects.toMatchObject({
      code: 'MOUNT_WORKSPACE_OVERLAP',
    });
    for (const name of ['../point', 'COM1.txt', 'LPT¹', 'x.', 'x ', 'x:y', 'a\\b'])
      await expect(policy.reserveRoot(allowed, name)).rejects.toMatchObject({
        code: 'MOUNT_PATH_UNSAFE',
      });
    expect(await readdir(source)).toEqual([]);
    expect(await readdir(workspace)).toEqual([]);
    expect(await readdir(allowed)).toEqual([]);
  });

  it('rejects junction aliases and folder replacement; accepts a fresh isolated subtree', async () => {
    await mkdir(join(source, 'inside'));
    const alias = join(allowed, 'alias');
    await symlink(source, alias, 'junction');
    await expect(policy.reserveRoot(join(alias, 'inside'), 'point')).rejects.toMatchObject({
      code: 'EVIDENCE_WRITE',
    });
    const reserved = await policy.reserveRoot(allowed, 'point');
    const folder = join(reserved, 'point');
    await mkdir(folder);
    await expect(policy.acceptFolder(reserved, folder)).resolves.toBeUndefined();
    await expect(policy.checkFolder(folder)).resolves.toBeUndefined();
    await writeFile(join(folder, 'occupied.txt'), 'existing');
    await expect(policy.checkFolder(folder)).rejects.toMatchObject({
      code: 'MOUNT_PATH_NOT_EMPTY',
    });
    await expect(policy.acceptFolder(reserved, alias)).rejects.toMatchObject({
      code: 'MOUNT_PATH_UNSAFE',
    });
  });
});

describe.skipIf(process.platform !== 'win32')(
  'workspace lifecycle with an inert native fixture',
  () => {
    let root: string, source: string, workspace: string;
    let app: Awaited<ReturnType<typeof createApplication>>;
    let native: NativeEvidenceAdapter;
    let owner: EvidenceRecord;
    const send = vi.fn<LovelyCarveSession['request']>();
    const nativeClose = vi.fn(async () => {});
    let held:
      | {
          entered: ReturnType<typeof deferred<void>>;
          response: ReturnType<typeof deferred<unknown>>;
        }
      | undefined;
    let closeFault: AppError | undefined;
    const nativeReplies = [wireView, { ...wireView, id: 'second-mount' }];
    let nextMount = 0;
    beforeEach(async () => {
      root = await mkdtemp(join(tmpdir(), 'lc-e6c-lifecycle-'));
      workspace = join(root, 'workspace');
      source = join(root, 'file.img');
      await writeFile(source, 'inert fixture; this file is not read by a native binary');
      nativeClose.mockClear();
      held = undefined;
      closeFault = undefined;
      nextMount = 0;
      send.mockReset().mockImplementation(async (command, args, _timeout, context) => {
        context?.assertCurrent?.();
        if (command === 'system get') return {};
        if (command === 'images open') return { id: 'image-0', partitions: [] };
        if (command === 'mounts points list') return [local];
        if (command === 'mounts create') {
          if (held) {
            held.entered.resolve();
            return held.response.promise;
          }
          return nativeReplies[nextMount++];
        }
        if (command === 'mounts delete') {
          if (args?.mountId === mountId && closeFault) throw closeFault;
          return null;
        }
        if (command === 'mounts list' || command === 'disks list') return [];
        throw new Error('Unexpected CLI command ' + command);
      });
      native = new NativeEvidenceAdapter(
        workspace,
        'not-a-real-cli',
        () => ({ request: send, close: nativeClose }) as unknown as LovelyCarveSession,
      );
      app = await createApplication({
        dataRoot: workspace,
        repoRoot: resolve('.'),
        nativePort: native,
      });
      const created = await call<CaseRecord>({ operation: 'cases.create', name: 'mounts' });
      owner = await call<EvidenceRecord>({
        operation: 'evidence.addNative',
        caseId: created.id,
        path: source,
      });
    });
    afterEach(async () => {
      held?.response.resolve(wireView);
      await app?.close().catch(() => undefined);
      await rm(root, { recursive: true, force: true });
    });
    async function call<T>(request: AppRequest): Promise<T> {
      const result = await app.invoke(request);
      if (!result.ok) throw new AppError(result.error.code, result.error.message);
      return result.data as T;
    }
    const make = () => call({ ...create, evidenceId: owner.id });

    it('enumerates disks only on explicit valid request and treats native empty as inconclusive', async () => {
      expect(send.mock.calls.map(([command]) => command)).not.toContain('disks list');
      const invalid = await app.invoke({ operation: 'disks.list', confirmed: false });
      expect(invalid).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST' } });
      expect(send.mock.calls.map(([command]) => command)).not.toContain('disks list');
      await expect(call(requests[0])).rejects.toMatchObject({
        code: 'DISK_ENUMERATION_INCONCLUSIVE',
      });
      expect(send.mock.calls.filter(([command]) => command === 'disks list')).toHaveLength(1);
    });

    it('discards a late create receipt and unmounts before closing its process on evidence release', async () => {
      held = { entered: deferred(), response: deferred() };
      const pending = make();
      const rejected = expect(pending).rejects.toMatchObject({ code: 'NATIVE_VIEW_CHANGED' });
      await held.entered.promise;
      const retired = deferred<void>();
      const release = native.release.bind(native);
      const spy = vi.spyOn(native, 'release').mockImplementation((id) => {
        const finishing = release(id);
        retired.resolve();
        return finishing;
      });
      const releasing = call({ operation: 'evidence.closeNative', evidenceId: owner.id });
      await retired.promise;
      await expect(call({ operation: 'mounts.list', evidenceId: owner.id })).rejects.toMatchObject({
        code: 'ENGINE_SESSION_CLOSED',
      });
      held.response.resolve(wireView);
      await Promise.all([rejected, releasing]);
      spy.mockRestore();
      expect(send.mock.calls.map(([op]) => op).slice(-2)).toEqual([
        'mounts create',
        'mounts delete',
      ]);
      expect(nativeClose.mock.invocationCallOrder[0]).toBeGreaterThan(
        send.mock.invocationCallOrder.at(-1)!,
      );
    });

    it('cleans on case close and waits for task completion', async () => {
      await make();
      const task = await call<TaskRecord>({ operation: 'cases.close', caseId: owner.caseId });
      await vi.waitFor(async () => {
        expect(await call({ operation: 'tasks.get', taskId: task.id })).toMatchObject({
          state: 'succeeded',
        });
      });
      expect(send.mock.calls.find(([op]) => op === 'mounts delete')?.[1]).toEqual({ mountId });
    });

    it('attempts all cleanup on exit, writes its reason, and still closes the engine on failure', async () => {
      await make();
      await make();
      closeFault = new AppError('permissionDenied', 'SMB access denied');
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await expect(app.close()).rejects.toMatchObject({ code: 'MOUNT_CLEANUP_FAILED' });
        expect(
          send.mock.calls.filter(([op]) => op === 'mounts delete').map(([, args]) => args),
        ).toEqual([{ mountId }, { mountId: 'second-mount' }]);
        expect(nativeClose).toHaveBeenCalledTimes(1);
        expect(
          JSON.parse((await readFile(join(workspace, 'mount-cleanup.jsonl'), 'utf8')).trim()),
        ).toMatchObject({
          evidenceId: owner.id,
          message: expect.stringContaining('permissionDenied · SMB access denied'),
        });
      } finally {
        error.mockRestore();
      }
    });
  },
);
