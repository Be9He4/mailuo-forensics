import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApplication, type Application } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import type {
  AppResponse,
  CaseRecord,
  EvidenceRecord,
  FilePage,
  Preview,
  Workspace,
} from '@contracts';
function data<T>(response: AppResponse): T {
  if (!response.ok) throw new Error(response.error.code + ': ' + response.error.message);
  return response.data as T;
}
describe('application native routing with synthetic protocol peer and real SQLite/files', () => {
  let root: string;
  let source: string;
  let app: Application;
  let caseId: string;
  let starts: number;
  async function application() {
    const dataRoot = join(root, 'workspace');
    await mkdir(dataRoot, { recursive: true });
    const nativePort = new NativeEvidenceAdapter(dataRoot, process.execPath, (executable, cwd) => {
      starts++;
      return new LovelyCarveSession(executable, {
        cwd,
        prefixArgs: [resolve('tests/fixtures/native-evidence-peer.mjs')],
        timeoutMs: 2000,
      });
    });
    return createApplication({ dataRoot, repoRoot: resolve('.'), nativePort });
  }
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'mailuo-native-routing-'));
    source = join(root, 'evidence');
    await mkdir(source);
    await writeFile(join(source, 'a.txt'), 'Known bytes\n中文\n');
    await writeFile(join(source, 'b.txt'), 'second');
    starts = 0;
    app = await application();
    caseId = data<CaseRecord>(
      await app.invoke({ operation: 'cases.create', name: 'Native synthetic' }),
    ).id;
  });
  afterEach(async () => {
    await app.close();
    await rm(root, { recursive: true, force: true });
  });
  async function add() {
    return data<EvidenceRecord>(
      await app.invoke({ operation: 'evidence.addNative', caseId, path: source }),
    );
  }
  it('routes opaque nodes and cursors, retains unknown metadata and compares exact range bytes', async () => {
    const evidence = await add();
    expect(evidence.kind).toBe('native');
    const first = data<FilePage>(
      await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '', pageSize: 1 }),
    );
    expect(first.total).toBeNull();
    expect(first.nextCursor).toBe('1');
    expect(first.items[0].native).toMatchObject({
      evidenceId: evidence.id,
      sourcePath: source,
      nodeId: 'opaque:a.txt',
    });
    expect(first.items[0].raw).toMatchObject({ future_field: 'preserved' });
    const second = data<FilePage>(
      await app.invoke({
        operation: 'files.list',
        evidenceId: evidence.id,
        path: '',
        page: 1,
        pageSize: 1,
        cursor: first.nextCursor,
      }),
    );
    expect(second.items[0].name).toBe('b.txt');
    expect(second.nextCursor).toBeNull();
    const actual = data<Preview>(
      await app.invoke({
        operation: 'files.preview',
        evidenceId: evidence.id,
        path: first.items[0].path,
        offset: '3',
        length: 7,
      }),
    );
    expect(actual.hex).toBe(
      (await readFile(join(source, 'a.txt'))).subarray(3, 10).toString('hex'),
    );
    expect(actual.raw).toMatchObject({ encoding: 'hex' });
    expect(starts).toBe(1);
  });
  it('persists only stable evidence identity and reopens a fresh session after restart or explicit release', async () => {
    const evidence = await add();
    await app.close();
    app = await application();
    expect(data<Workspace>(await app.invoke({ operation: 'workspace.get' })).evidence[0]).toEqual(
      evidence,
    );
    await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' });
    expect(starts).toBe(2);
    expect(
      await app.invoke({ operation: 'evidence.closeNative', evidenceId: evidence.id }),
    ).toMatchObject({ ok: true });
    expect(
      await app.invoke({
        operation: 'files.preview',
        evidenceId: evidence.id,
        path: 'opaque:a.txt',
      }),
    ).toMatchObject({ ok: false, error: { code: 'NODE_CONTEXT' } });
    expect(starts).toBe(3);
    await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' });
    expect(
      await app.invoke({
        operation: 'files.preview',
        evidenceId: evidence.id,
        path: 'opaque:a.txt',
      }),
    ).toMatchObject({ ok: true });
  });
  it('rejects unsafe sources, unknown nodes, oversized offsets, and native hash fallback', async () => {
    for (const path of [root, join(root, 'workspace')])
      expect(await app.invoke({ operation: 'evidence.addNative', caseId, path })).toMatchObject({
        ok: false,
        error: { code: 'WORKSPACE_OVERLAP' },
      });
    const evidence = await add();
    expect(
      await app.invoke({ operation: 'files.preview', evidenceId: evidence.id, path: '../outside' }),
    ).toMatchObject({ ok: false, error: { code: 'NODE_CONTEXT' } });
    await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' });
    expect(
      await app.invoke({
        operation: 'files.preview',
        evidenceId: evidence.id,
        path: 'opaque:a.txt',
        offset: '18446744073709551616',
      }),
    ).toMatchObject({ ok: false, error: { code: 'OFFSET_RANGE' } });
    const response = await app.invoke({
      operation: 'files.hash',
      evidenceId: evidence.id,
      path: 'opaque:a.txt',
    });
    const task = data<{ id: string }>(response);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(
      data<Workspace>(await app.invoke({ operation: 'workspace.get' })).tasks.find(
        (item) => item.id === task.id,
      ),
    ).toMatchObject({ state: 'failed' });
  });
  it('does not register failed opens and coalesces concurrent session startup', async () => {
    const bad = join(root, 'bad.img');
    await writeFile(bad, 'synthetic invalid');
    expect(await app.invoke({ operation: 'evidence.addNative', caseId, path: bad })).toMatchObject({
      ok: false,
      error: { code: 'syntheticError' },
    });
    expect(data<Workspace>(await app.invoke({ operation: 'workspace.get' })).evidence).toHaveLength(
      0,
    );
    const evidence = await add();
    await app.invoke({ operation: 'evidence.closeNative', evidenceId: evidence.id });
    const before = starts;
    const replies = await Promise.all(
      [1, 2].map(() => app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' })),
    );
    expect(replies.every((reply) => reply.ok)).toBe(true);
    expect(starts).toBe(before + 1);
  });
  it('keeps u64 sizes and offsets exact across native JSON and application JSON', async () => {
    await writeFile(join(source, 'huge.bin'), 'synthetic metadata fixture');
    const evidence = await add();
    const listing = data<FilePage>(
      await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' }),
    );
    expect(listing.items.find((item) => item.name === 'huge.bin')?.size).toBe('9007199254740999');
    const preview = data<Preview>(
      await app.invoke({
        operation: 'files.preview',
        evidenceId: evidence.id,
        path: 'opaque:huge.bin',
        offset: '9007199254740993',
        length: 6,
      }),
    );
    expect(preview.offset).toBe('9007199254740993');
    expect(preview.raw).toMatchObject({ receivedOffset: '9007199254740993' });
    expect(preview.text).toBe('ranges');
  });
  it('refuses short reads and malformed native data instead of publishing complete previews', async () => {
    for (const name of ['short.bin', 'malformed.bin'])
      await writeFile(join(source, name), 'known bytes');
    const evidence = await add();
    await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' });
    expect(
      await app.invoke({
        operation: 'files.preview',
        evidenceId: evidence.id,
        path: 'opaque:short.bin',
        length: 5,
      }),
    ).toMatchObject({ ok: false, error: { code: 'SHORT_READ' } });
    expect(
      await app.invoke({
        operation: 'files.preview',
        evidenceId: evidence.id,
        path: 'opaque:malformed.bin',
        length: 5,
      }),
    ).toMatchObject({ ok: false, error: { code: 'ENGINE_SCHEMA' } });
  });
  it('retains deletion independently of readability and keeps the raw flag', async () => {
    await writeFile(join(source, 'deleted.txt'), 'recoverable fixture');
    const evidence = await add();
    const listing = data<FilePage>(
      await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' }),
    );
    const deleted = listing.items.find((item) => item.name === 'deleted.txt')!;
    expect(deleted).toMatchObject({ deleted: true, readable: true, raw: { deleted: true } });
    expect(
      await app.invoke({ operation: 'files.preview', evidenceId: evidence.id, path: deleted.path }),
    ).toMatchObject({ ok: true });
  });
  it('rejects missing or mismatched opened identities without registering, then allows a correct retry', async () => {
    await app.close();
    let mode = 'missing';
    let closed = 0;
    const nativePort = new NativeEvidenceAdapter(
      join(root, 'workspace'),
      process.execPath,
      (executable, cwd) => {
        const peer = new LovelyCarveSession(executable, {
          cwd,
          prefixArgs: [resolve('tests/fixtures/native-evidence-peer.mjs')],
          timeoutMs: 2000,
        });
        const request = peer.request.bind(peer);
        const close = peer.close.bind(peer);
        peer.close = async () => {
          closed++;
          await close();
        };
        peer.request = async (command, args = {}) => {
          const response = (await request(command, args)) as Record<string, unknown>;
          if (command === 'images open') {
            if (mode === 'missing') delete response.sourceIdentity;
            else {
              const identity = response.sourceIdentity as {
                path: string;
                device: string;
                fileId: string;
              };
              if (mode === 'path') identity.path = join(root, 'outside');
              if (mode === 'fileId') identity.fileId = '0';
              if (mode === 'device') identity.device = '0';
              if (mode === 'extended' && process.platform === 'win32')
                identity.path = '\\\\?\\' + identity.path;
            }
          }
          return response;
        };
        return peer;
      },
    );
    app = await createApplication({
      dataRoot: join(root, 'workspace'),
      repoRoot: resolve('.'),
      nativePort,
    });
    for (mode of ['missing', 'path', 'device', 'fileId']) {
      expect(
        await app.invoke({ operation: 'evidence.addNative', caseId, path: source }),
      ).toMatchObject({
        ok: false,
        error: { code: mode === 'missing' ? 'ENGINE_IDENTITY_UNAVAILABLE' : 'SOURCE_CHANGED' },
      });
      expect(
        data<Workspace>(await app.invoke({ operation: 'workspace.get' })).evidence,
      ).toHaveLength(0);
    }
    expect(closed).toBe(4);
    mode = 'extended';
    const evidence = await add();
    expect(evidence.sourceFingerprint?.path).toBe(source);
    expect(
      await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' }),
    ).toMatchObject({ ok: true });
    await nativePort.release(evidence.id);
    mode = 'fileId';
    expect(
      await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' }),
    ).toMatchObject({ ok: false, error: { code: 'SOURCE_CHANGED' } });
    expect(
      data<Workspace>(await app.invoke({ operation: 'workspace.get' })).evidence[0]
        .sourceFingerprint,
    ).toEqual(evidence.sourceFingerprint);
    mode = 'extended';
    expect(
      await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' }),
    ).toMatchObject({ ok: true });
  });
  it('keeps registered file identity across restart and rejects a changed source without replacing the baseline', async () => {
    const file = join(root, 'synthetic.img');
    await writeFile(file, 'original fixture');
    const evidence = data<EvidenceRecord>(
      await app.invoke({ operation: 'evidence.addNative', caseId, path: file }),
    );
    expect(evidence.sourceFingerprint?.size).toBe('16');
    await app.close();
    app = await application();
    expect(await app.invoke({ operation: 'evidence.addNative', caseId, path: file })).toMatchObject(
      { ok: true },
    );
    await app.close();
    await writeFile(file, 'replacement with different size');
    app = await application();
    expect(await app.invoke({ operation: 'evidence.addNative', caseId, path: file })).toMatchObject(
      { ok: false, error: { code: 'SOURCE_CHANGED' } },
    );
    expect(
      data<Workspace>(await app.invoke({ operation: 'workspace.get' })).evidence[0]
        .sourceFingerprint,
    ).toEqual(evidence.sourceFingerprint);
  });
  it('establishes a missing legacy fingerprint once and retains its unverified history marker', async () => {
    const evidence = await add();
    await app.close();
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(join(root, 'workspace', 'workspace.sqlite'));
    db.prepare('UPDATE evidence SET sourceFingerprint=NULL WHERE id=?').run(evidence.id);
    db.close();
    app = await application();
    expect(
      await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' }),
    ).toMatchObject({ ok: true });
    const captured = data<Workspace>(await app.invoke({ operation: 'workspace.get' })).evidence[0]
      .sourceFingerprint;
    expect(captured).toMatchObject({ origin: 'legacy', kind: 'directory', path: source });
    await app.close();
    app = await application();
    await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' });
    expect(
      data<Workspace>(await app.invoke({ operation: 'workspace.get' })).evidence[0]
        .sourceFingerprint,
    ).toEqual(captured);
  });
  it('does not let the old failing request close the replacement session', async () => {
    const metadata = await stat(source, { bigint: true });
    const sessions: { closed: boolean; reject?: (error: Error) => void }[] = [];
    let started!: () => void;
    const reading = new Promise<void>((resolve) => {
      started = resolve;
    });
    const native = new NativeEvidenceAdapter(join(root, 'workspace'), 'synthetic-only', () => {
      const index = sessions.length;
      const state: { closed: boolean; reject?: (error: Error) => void } = { closed: false };
      sessions.push(state);
      return {
        async request(command: string) {
          if (state.closed) throw new Error('closed synthetic session');
          if (command === 'system get') return {};
          if (command === 'images open')
            return {
              id: `synthetic-${index}`,
              sourceIdentity: {
                path: source,
                device: String(metadata.dev),
                fileId: String(metadata.ino),
              },
            };
          if (index === 0)
            return new Promise((_resolve, reject) => {
              state.reject = reject;
              started();
            });
          return { items: [], nextCursor: null, truncated: false };
        },
        async close() {
          state.closed = true;
          state.reject?.(new Error('closed synthetic session'));
        },
      } as unknown as LovelyCarveSession;
    });
    const evidence: EvidenceRecord = {
      id: 'race',
      caseId,
      name: 'synthetic',
      sourcePath: source,
      kind: 'native',
      createdAt: '',
    };
    try {
      await native.open(evidence);
      const old = native.list(evidence, '', 0, 10).catch((error) => error);
      await reading;
      const releasing = native.release(evidence.id);
      const replacement = native.list(evidence, '', 0, 10);
      const [failure, , result] = await Promise.all([old, releasing, replacement]);
      expect(failure).toBeInstanceOf(Error);
      expect(result.items).toEqual([]);
      expect(sessions.map((session) => session.closed)).toEqual([true, false]);
      expect((await native.list(evidence, '', 0, 10)).items).toEqual([]);
    } finally {
      await native.close();
    }
  });
});
