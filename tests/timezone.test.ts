import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  requestSchema,
  timezoneStateSchema,
  type CaseRecord,
  type EvidenceRecord,
} from '@contracts';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import type { LovelyCarveSession } from '@adapters/lovelycarve';
import { modifiedTime, pageNodeDisplay } from '@adapters/native-timezone';
import { createApplication } from '@application';
import { AppError } from '@domain/errors';

const zone = { zone: '+05:45', source: 'session', warnings: [], extension: 1 };
const original = '2024-01-01T00:00:00+00:00';
const converted = '2024-01-01T05:45:00+05:45';
const timezone = (policy = 'auto') => ({
  effective: zone,
  policy,
  candidates: [],
  unresolvedVolumes: [],
  sessionDefault: policy === 'auto' ? null : policy,
});
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

it('validates LC20 request shape, defers semantic zone validation, and preserves native extensions', () => {
  const base = { operation: 'timezones.set', evidenceId: randomUUID() };
  for (const input of [
    'UTC',
    'auto',
    'evidence',
    'case',
    'Asia/Shanghai',
    '+05:45',
    '-00:00',
    'Mars/Olympus',
  ])
    expect(requestSchema.safeParse({ ...base, zone: input }).success).toBe(true);
  for (const input of ['', ' ', 'a\nb', 'a\u0000b', 'a\u200bb'])
    expect(requestSchema.safeParse({ ...base, zone: input }).success).toBe(false);
  expect(requestSchema.safeParse({ ...base, zone: 'UTC', scope: 'global' }).success).toBe(false);
  expect(requestSchema.safeParse({ operation: 'timezones.get', evidenceId: 'other' }).success).toBe(
    false,
  );
  expect(timezoneStateSchema.parse({ ...timezone(), extension: 'state' })).toMatchObject({
    extension: 'state',
    effective: { extension: 1 },
  });
});

it('keeps the original, native display and NTFS timestamp basis distinct', () => {
  const timestampsOriginal = {
    modified: original,
    modifiedSource: 'ntfs-mft-file-name',
    other: 'preserved',
  };
  const timestamps = { modified: converted };
  expect(
    modifiedTime({
      timestamps,
      timestampsOriginal,
      timestampDisplay: {
        timeZone: zone,
        unconvertedFields: [],
        unconvertedReason: null,
      },
    }),
  ).toMatchObject({
    modifiedAt: original,
    displayModifiedAt: converted,
    modifiedAtSource: 'ntfs-mft-file-name',
    timestampsOriginal,
  });
  expect(modifiedTime({ timestamps: { modified: original } })).toEqual({ modifiedAt: original });
});

it.each(['2024-01-01T00:00:00', '2024-01-01T00:00:00-00:00'])(
  'keeps unconverted source text %s without a display offset',
  (raw) => {
    const node = { timestamps: { modified: raw }, timestampUnconvertedFields: ['modified'] };
    const meta = pageNodeDisplay(node, { timeZones: [zone], unconvertedReason: '无已知 UTC 偏移' });
    expect(modifiedTime(node, meta)).toMatchObject({
      modifiedAt: raw,
      timestampUnconvertedFields: ['modified'],
      timestampDisplay: { unconvertedReason: '无已知 UTC 偏移' },
    });
    expect(modifiedTime(node, meta)).not.toHaveProperty('displayModifiedAt');
  },
);

it('resolves mixed-volume timezone indexes without guessing on malformed pages', () => {
  const first = { ...zone, zone: 'Asia/Shanghai', volumeKey: 'part:0' };
  const second = { ...zone, zone: 'America/New_York', volumeKey: 'part:1' };
  const page = { timeZones: [first, second], unconvertedReason: '保留原值' };
  const node = { timestamps: { modified: converted } };
  expect(pageNodeDisplay({ ...node, timestampTimeZone: 1 }, page)?.timeZone).toEqual(second);
  expect(pageNodeDisplay({ ...node, timestampTimeZone: 0 }, page)?.timeZone).toEqual(first);
  expect(() => pageNodeDisplay(node, page)).toThrow(/时区索引/);
  expect(() => pageNodeDisplay({ ...node, timestampTimeZone: 2 }, page)).toThrow(/时区索引/);
});

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-lc20-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'source');
  const workspace = join(root, 'workspace');
  await mkdir(workspace);
  await mkdir(dir);
  const target = join(dir, 'a.txt');
  await writeFile(target, 'abc');
  await utimes(target, new Date(original), new Date(original));
  const fs = await stat(dir, { bigint: true });
  const nodeId = 'folder:612e747874';
  let policy = 'auto';
  let holdGet: (() => Promise<unknown>) | undefined;
  const fake = {
    close: vi.fn(async () => {}),
    async request(
      command: string,
      args?: Record<string, string>,
      _timeout?: number,
      ctx?: { timezone?: string; assertCurrent?: () => void },
    ) {
      ctx?.assertCurrent?.();
      switch (command) {
        case 'system get':
          return {};
        case 'images open':
          return {
            id: 'image',
            sourceIdentity: { path: dir, device: String(fs.dev), fileId: String(fs.ino) },
          };
        case 'timezones get':
          if (ctx?.timezone === 'case') throw new AppError('invalidInput', '案件未设置显示时区');
          return holdGet ? holdGet() : timezone(policy);
        case 'timezones set':
          if (['-00:00', 'Mars/Olympus'].includes(args!.zone))
            throw new AppError('invalidInput', '无效时区');
          policy = args!.zone;
          return { zone: policy, scope: args!.scope, saved: true };
        case 'files get':
          return {
            id: nodeId,
            path: '/a.txt',
            name: 'a.txt',
            size: 3,
            deleted: false,
            kind: 'file',
            indexOnly: false,
            timestamps: { modified: policy === 'auto' ? original : converted },
            ...(policy === 'auto' ? {} : { timestampsOriginal: { modified: original } }),
            timestampDisplay: { timeZone: zone, unconvertedFields: [], unconvertedReason: null },
          };
        case 'files read':
          return { encoding: 'hex', data: '616263' };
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
  const c = await app.invoke({ operation: 'cases.create', name: 'Timezones' });
  if (!c.ok) throw new Error(c.error.message);
  const caseId = (c.data as CaseRecord).id;
  const add = async (kind: 'Native' | 'Directory') => {
    const result = await app.invoke({ operation: 'evidence.add' + kind, caseId, path: dir });
    if (!result.ok) throw new Error(result.error.message);
    return result.data as EvidenceRecord;
  };
  return {
    add,
    app,
    adapter,
    fake,
    caseId,
    nodeId,
    hold: (f: typeof holdGet) => {
      holdGet = f;
    },
  };
}

it('rejects logical directories and released native sessions without reopening them', async () => {
  const { add, app, adapter, fake } = await setup();
  const dir = await add('Directory');
  expect(await app.invoke({ operation: 'timezones.get', evidenceId: dir.id })).toMatchObject({
    ok: false,
    error: { code: 'NOT_NATIVE' },
  });
  // Register in a separate fresh harness so the same path has only one adapter identity per case.
  const other = await setup();
  const native = await other.add('Native');
  await other.adapter.release(native.id);
  expect(
    await other.app.invoke({ operation: 'timezones.get', evidenceId: native.id }),
  ).toMatchObject({ ok: false, error: { code: 'ENGINE_SESSION_CLOSED' } });
  expect(
    await other.app.invoke({ operation: 'timezones.set', evidenceId: native.id, zone: 'UTC' }),
  ).toMatchObject({ ok: false, error: { code: 'ENGINE_SESSION_CLOSED' } });
  expect(other.fake.close).toHaveBeenCalledTimes(1);
  expect(fake.close).not.toHaveBeenCalled();
  await expect(adapter.timezonesGet(native)).rejects.toMatchObject({
    code: 'ENGINE_SESSION_CLOSED',
  });
});

it('isolates native validation errors and preserves bookmark identity after switching display', async () => {
  const { add, app, adapter, fake, nodeId } = await setup();
  const e = await add('Native');
  const previous = await adapter.bookmarkFile(e, nodeId);
  for (const bad of ['-00:00', 'Mars/Olympus', 'case'])
    expect(
      await app.invoke({ operation: 'timezones.set', evidenceId: e.id, zone: bad }),
    ).toMatchObject({ ok: false, error: { code: 'invalidInput' } });
  expect(await adapter.timezonesGet(e)).toMatchObject({ policy: 'auto' });
  expect(fake.close).not.toHaveBeenCalled();
  expect(
    await app.invoke({ operation: 'timezones.set', evidenceId: e.id, zone: '+05:45' }),
  ).toMatchObject({ ok: true });
  const after = await adapter.bookmarkFile(e, nodeId, previous.file);
  expect(after.file).toEqual(previous.file);
  expect(after.node).toMatchObject({ modifiedAt: original, displayModifiedAt: converted });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((ready) => {
    resolve = ready;
  });
  return { promise, resolve };
}

it('drops a native timezone reply that arrives after release', async () => {
  const { add, adapter, hold } = await setup();
  const e = await add('Native');
  const entered = deferred<void>();
  const response = deferred<unknown>();
  hold(() => {
    entered.resolve();
    return response.promise;
  });
  const read = adapter.timezonesGet(e);
  const stale = expect(read).rejects.toMatchObject({ code: 'NATIVE_VIEW_CHANGED' });
  await entered.promise;
  await adapter.release(e.id);
  response.resolve(timezone());
  await stale;
});
