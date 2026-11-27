import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  analysisPageSchema,
  pluginListSchema,
  requestSchema,
  type EvidenceRecord,
  type PluginAnalysisRequest,
} from '@contracts';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { pluginSessionEnv, runPluginAnalysis } from '@adapters/native-plugins-analysis';
import { nativeCasePath } from '@adapters/native-search';
import { AppError } from '@domain/errors';
import { parseLosslessJson } from '@domain/json';
import { forensicsView } from '../apps/desktop/src/features/evidence/forensics-view';

const evidenceId = '272af1c1-beee-4ad1-bb4d-1ed8ee51e22d';
const large = '9223372036854775807';
const page = { operation: 'analysis.records', evidenceId, runId: 'run', recordType: 'linux.user' };

describe('LC16/LC17 contracts', () => {
  it('preserves i64 task IDs, rejects rounded or out-of-range input', () => {
    const base = { operation: 'plugins.taskStart', evidenceId };
    expect(requestSchema.parse({ ...base, taskId: large })).toMatchObject({ taskId: large });
    expect(requestSchema.parse({ ...base, taskId: 42 })).toMatchObject({ taskId: '42' });
    for (const taskId of [Number(large), '9223372036854775808', '1e3', '12\n', -1, 1.5])
      expect(requestSchema.safeParse({ ...base, taskId }).success).toBe(false);
  });

  it('bounds pagination without converting a large skip through Number', () => {
    expect(requestSchema.parse(page)).toMatchObject({ skip: '0', limit: '100' });
    expect(requestSchema.parse({ ...page, skip: large, limit: 500 })).toMatchObject({
      skip: large,
      limit: '500',
    });
    for (const params of [
      { skip: -1 },
      { limit: '501' },
      { limit: '0' },
      { limit: 1.5 },
      { limit: '1\n' },
    ])
      expect(requestSchema.safeParse({ ...page, ...params }).success).toBe(false);
  });

  it('requires explicit deletion confirmation and only accepts a path without NUL', () => {
    for (const unsafe of [
      { operation: 'plugins.uninstall', evidenceId, pluginId: 'sample' },
      { operation: 'plugins.taskDelete', evidenceId, taskId: '1', confirmed: false },
      { operation: 'plugins.install', evidenceId, archive: '/file\0.lcpkg' },
    ])
      expect(requestSchema.safeParse(unsafe).success).toBe(false);
  });

  it('accepts JSON options and post-actions only in their actual shapes', () => {
    const task = { operation: 'plugins.taskCreate', evidenceId, function: 'plugin/function' };
    expect(requestSchema.safeParse({ ...task, options: { nested: [true, 2, 'x'] } }).success).toBe(
      true,
    );
    for (const options of [[], 'x', null, { offset: Number(large) }, { bad: () => 0 }])
      expect(requestSchema.safeParse({ ...task, options }).success).toBe(false);
    const action = { operation: 'plugins.setPostActions', evidenceId };
    for (const actionsJson of ['n', '{}', '[{}]'])
      expect(requestSchema.safeParse({ ...action, actionsJson }).success).toBe(false);
    expect(
      requestSchema.safeParse({ ...action, actionsJson: '[{"action":"notify","params":{}}]' })
        .success,
    ).toBe(true);
  });

  it('preserves u64 wire values, legacy, raw fields and custom record columns', () => {
    const max = '18446744073709551615';
    const raw =
      parseLosslessJson(`{"total":${max},"columns":[],"items":[{"recordId":"r","runId":"run",
      "imageId":"image","recordType":"schema.type","title":"legacy","legacy":true,
      "values":{"custom":${max}},"sources":[{"offset":${max},"length":5,"path":"p"}],"native":true}]}`);
    const data = analysisPageSchema.parse(raw);
    expect(data.total).toBe(max);
    expect(data.items[0]).toMatchObject({
      legacy: true,
      values: { custom: max },
      sources: [{ offset: max, length: '5', path: 'p' }],
      native: true,
    });
    expect(
      pluginListSchema.safeParse({
        packages: [],
        rejected: [{ directory: 'x' }],
        installDirectory: null,
      }).success,
    ).toBe(false);
  });

  it('encodes exact pagination into the native invocation', async () => {
    const send = vi.fn(async (..._params: unknown[]) => ({ total: 0, columns: [], items: [] }));
    await runPluginAnalysis(
      send,
      { ...page, operation: 'analysis.records', skip: large, limit: '1' } as PluginAnalysisRequest,
      '/unused',
      'image',
    );
    expect(send).toHaveBeenCalledWith(
      'analysis records list',
      expect.objectContaining({ skip: BigInt(large), limit: 1n }),
    );
  });
});

describe('plugin session boundaries', () => {
  let root: string;
  let workspace: string;
  let evidence: EvidenceRecord;
  let adapter: NativeEvidenceAdapter;
  let locked: boolean;
  let respond: (command: string) => Promise<unknown>;
  const close = vi.fn(async () => {});
  let request: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'mailuo-lc17-'));
    workspace = join(root, 'workspace');
    const image = join(root, 'sample.img');
    await mkdir(workspace);
    await writeFile(image, 'synthetic');
    const info = await stat(image, { bigint: true });
    locked = false;
    close.mockClear();
    respond = async (command) => {
      switch (command) {
        case 'system get':
          return {};
        case 'images open':
          return {
            id: 'image',
            sourceIdentity: { path: image, device: String(info.dev), fileId: String(info.ino) },
          };
        case 'cases create':
          return null;
        case 'cases get':
          return {
            id: 'native-case',
            dir: nativeCasePath(workspace, evidence),
            locked,
            createdAt: '',
            updatedAt: '',
          };
        case 'analysis tree get':
          return [];
        case 'plugins list':
          return { packages: [], rejected: [], installDirectory: null };
        case 'plugins create':
          throw new AppError('invalidInput', 'broken package');
        default:
          throw new Error(command);
      }
    };
    request = vi.fn((command: string) => respond(command));
    adapter = new NativeEvidenceAdapter(
      workspace,
      'fixture',
      () => ({ close, request }) as unknown as LovelyCarveSession,
    );
    evidence = {
      ...(await adapter.register(image)),
      sourcePath: image,
      id: evidenceId,
      caseId: evidenceId,
      kind: 'native',
      createdAt: '',
    };
    await adapter.open(evidence);
  });

  afterEach(async () => {
    await adapter.close();
    await rm(root, { recursive: true, force: true });
  });

  it('rejects an absent case before touching analysis tree, then returns a real empty tree', async () => {
    await expect(
      adapter.pluginAnalysis(evidence, { operation: 'analysis.tree', evidenceId }),
    ).rejects.toMatchObject({ code: 'CASE_NOT_OPEN' });
    expect(request.mock.calls.some(([c]) => c === 'analysis tree get')).toBe(false);
    await adapter.openCase(evidence);
    await expect(
      adapter.pluginAnalysis(evidence, { operation: 'analysis.tree', evidenceId }),
    ).resolves.toEqual([]);
  });

  it('refuses all case mutations on a locked case but permits result reads', async () => {
    await adapter.openCase(evidence);
    locked = true;
    for (const action of [
      { operation: 'plugins.taskCreate', function: 'a/b' },
      { operation: 'plugins.taskCancel', taskId: '1' },
      { operation: 'plugins.taskStart', taskId: '1' },
      { operation: 'plugins.taskRestart', taskId: '1' },
      { operation: 'plugins.taskDelete', taskId: '1', confirmed: true },
      { operation: 'plugins.setPostActions', actionsJson: '[]' },
      { operation: 'evidence.detectPlatform' },
    ])
      await expect(
        adapter.pluginAnalysis(evidence, { ...action, evidenceId } as PluginAnalysisRequest),
      ).rejects.toMatchObject({ code: 'CASE_LOCKED' });
    expect(request.mock.calls.some(([c]) => String(c).startsWith('plugins '))).toBe(false);
    await expect(
      adapter.pluginAnalysis(evidence, { operation: 'analysis.tree', evidenceId }),
    ).resolves.toEqual([]);
  });

  it('keeps the session after a native invalid package error', async () => {
    const archive = join(root, 'broken.lcpkg');
    await writeFile(archive, 'broken');
    const base = respond;
    respond = (c) =>
      c === 'plugins list'
        ? Promise.resolve({
            packages: [],
            rejected: [],
            installDirectory: join(workspace, 'native-plugins/app.lovelycarve/plugins'),
          })
        : base(c);
    const old = await adapter.sessionToken(evidenceId);
    await expect(
      adapter.pluginAnalysis(evidence, { operation: 'plugins.install', evidenceId, archive }),
    ).rejects.toMatchObject({ code: 'invalidInput', message: 'broken package' });
    expect(close).not.toHaveBeenCalled();
    expect(await adapter.sessionToken(evidenceId)).toBe(old);
  });

  it('refuses non-native and released contexts', async () => {
    const action = { operation: 'plugins.list', evidenceId } as const;
    await expect(
      adapter.pluginAnalysis({ ...evidence, kind: 'directory' }, action),
    ).rejects.toMatchObject({ code: 'NOT_NATIVE' });
    await adapter.release(evidenceId);
    await expect(adapter.pluginAnalysis(evidence, action)).rejects.toMatchObject({
      code: 'ENGINE_SESSION_CLOSED',
    });
  });

  for (const boundary of ['release', 'change-view'] as const) {
    it(`drops a late native result after ${boundary}`, async () => {
      const base = respond;
      let resolve!: (value: unknown) => void;
      let seen!: () => void;
      const started = new Promise<void>((r) => {
        seen = r;
      });
      const delayed = new Promise<unknown>((r) => {
        resolve = r;
      });
      respond = async (c) => {
        if (c === 'plugins list') {
          seen();
          return delayed;
        }
        return base(c);
      };
      const result = adapter.pluginAnalysis(evidence, { operation: 'plugins.list', evidenceId });
      const rejected = expect(result).rejects.toMatchObject({ code: 'NATIVE_VIEW_CHANGED' });
      await started;
      if (boundary === 'release') await adapter.release(evidenceId);
      else await adapter.iosView(evidence, 'original');
      resolve({ packages: [], rejected: [], installDirectory: null });
      await rejected;
    });
  }

  it('rejects plugin writes outside the isolated native package root, including symlinks', async () => {
    const archive = join(root, 'plugin.lcpkg');
    await writeFile(archive, 'test');
    const entry = { packages: [], rejected: [], installDirectory: join(root, 'real-user/plugins') };
    const base = respond;
    respond = (c) => (c === 'plugins list' ? Promise.resolve(entry) : base(c));
    const action = { evidenceId, operation: 'plugins.install', archive } as const;
    await expect(adapter.pluginAnalysis(evidence, action)).rejects.toMatchObject({
      code: 'PLUGIN_INSTALL_ROOT',
    });
    await symlink(root, join(workspace, 'native-plugins'), 'junction');
    entry.installDirectory = join(workspace, 'native-plugins/app.lovelycarve/plugins');
    await expect(adapter.pluginAnalysis(evidence, action)).rejects.toMatchObject({
      code: 'PLUGIN_INSTALL_ROOT',
    });
    await expect(
      adapter.pluginAnalysis(evidence, { ...action, archive: 'relative.lcpkg' }),
    ).rejects.toMatchObject({ code: 'PLUGIN_ARCHIVE' });
    expect(request.mock.calls.some(([c]) => c === 'plugins create')).toBe(false);
    expect(pluginSessionEnv(workspace).XDG_DATA_HOME).toBe(join(workspace, 'native-plugins'));
    if (process.platform === 'win32')
      expect(pluginSessionEnv(workspace).LOVELYCARVE_CLI_DATA_HOME).toBe(
        join(workspace, 'native-plugins'),
      );
  });
});

it('writes force only in the explicitly confirmed JSONL envelope', async () => {
  const session = new LovelyCarveSession(process.execPath, {
    prefixArgs: [resolve('tests/plugin-jsonl-peer.mjs')],
    requireV3: true,
  });
  try {
    const root = await mkdtemp(join(tmpdir(), 'mailuo-force-plugin-'));
    try {
      const send = async (
        command: string,
        args = {},
        _includeImage?: boolean,
        ctx?: { force?: boolean },
      ) => {
        const echo = (await session.request(command, args, undefined, ctx)) as Record<
          string,
          unknown
        >;
        if (command === 'plugins list') {
          expect(echo).not.toHaveProperty('force');
          return {
            packages: [],
            rejected: [],
            installDirectory: join(root, 'native-plugins/app.lovelycarve/plugins'),
          };
        }
        expect(echo.force).toBe(true);
        expect(echo).toMatchObject({ args: { pluginId: 'sample' } });
        return null;
      };
      await runPluginAnalysis(
        send,
        { operation: 'plugins.uninstall', evidenceId, pluginId: 'sample', confirmed: true },
        root,
        'image',
      );
      const plain = await session.request('plugins restart', { pluginId: 'sample' });
      expect(plain).not.toHaveProperty('force');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  } finally {
    await session.close();
  }
});

it('ignores a response from a superseded or unmounted analysis view', () => {
  const view = forensicsView();
  const first = view.begin();
  const next = view.begin();
  expect(first()).toBe(false);
  expect(next()).toBe(true);
  view.close();
  expect(next()).toBe(false);
});

it('scopes task lookup before issuing a confirmed deletion with the exact i64', async () => {
  const job = {
    id: large,
    name: 'plugin/function',
    displayName: 'Analyzer',
    evidenceId: 1,
    status: 'cancel',
    progress: 0,
    params: {},
    result: null,
    info: {},
  };
  const view = {
    id: `plugin:${large}`,
    imageId: 'other',
    source: 'plugin',
    status: 'cancel',
    cancelling: false,
    automatic: false,
    error: null,
    job,
    progress: null,
    actions: ['remove'],
  };
  const action = {
    evidenceId,
    operation: 'plugins.taskDelete',
    confirmed: true,
    taskId: large,
  } as const;
  const send = vi.fn(
    async (command: string, _args?: unknown, _image?: boolean, _context?: unknown) =>
      command === 'tasks get' ? view : job,
  );
  await expect(runPluginAnalysis(send, action, '/unused', 'image')).rejects.toMatchObject({
    code: 'PLUGIN_TASK_NOT_FOUND',
  });
  expect(send.mock.calls).toEqual([['tasks get', { taskId: `plugin:${large}` }, false]]);
  view.imageId = 'image';
  await expect(runPluginAnalysis(send, action, '/unused', 'image')).resolves.toMatchObject({
    id: large,
  });
  expect(send).toHaveBeenLastCalledWith('plugins tasks delete', { taskId: BigInt(large) }, false, {
    force: true,
  });
});
