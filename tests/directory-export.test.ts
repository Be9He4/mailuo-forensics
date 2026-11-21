/** Controlled native double: lifecycle/fault semantics plus real SQLite and output files. */
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { createApplication, type Application } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { DirectoryOutputAdapter } from '@adapters/directory-output';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { AppError } from '@domain/errors';
import type { EvidenceRecord, FileRecord, FilePage, NativeFileResult } from '@contracts';
const node = (name: string, path: string, kind: FileRecord['kind'] = 'file'): FileRecord => ({
  name,
  path,
  kind,
  size: '4',
  modifiedAt: '',
  readable: true,
  deleted: path === 'deleted',
  raw: { original: true },
});
class Controlled extends NativeEvidenceAdapter {
  token = 'one';
  pages = new Map<string, FilePage>();
  failures = new Set<string>();
  hold?: () => Promise<void>;
  override async open() {}
  override async sessionToken() {
    return this.token;
  }
  override async release() {
    this.token = 'released';
  }
  override async list(
    e: EvidenceRecord,
    id: string,
    page: number,
    size: number,
    cursor?: string | null,
  ) {
    if (this.hold) await this.hold();
    const value = this.pages.get(id + (cursor ?? ''));
    if (!value) throw new AppError('READ_FAILED', 'controlled subdirectory failure');
    return {
      ...value,
      items: value.items.map((n) => ({
        ...n,
        native: {
          engine: 'lovelycarve' as const,
          evidenceId: e.id,
          imageId: 'controlled',
          nodeId: n.path,
          sourcePath: e.sourcePath,
        },
      })),
    };
  }
  override async context(e: EvidenceRecord, id: string) {
    const n = [...this.pages.values()].flatMap((p) => p.items).find((n) => n.path === id)!;
    return {
      node: n,
      source: {
        engine: 'lovelycarve' as const,
        evidenceId: e.id,
        imageId: 'controlled',
        nodeId: id,
        sourcePath: e.sourcePath,
      },
      engine: { controlled: true },
    };
  }
  override async export(
    e: EvidenceRecord,
    id: string,
    destination: string,
  ): Promise<NativeFileResult> {
    if (this.failures.has(id)) throw new AppError('READ_FAILED', 'unreadable controlled file');
    const context = await this.context(e, id);
    await writeFile(destination, 'DATA', { flag: 'wx' });
    return {
      ...context,
      sha256: createHash('sha256').update('DATA').digest('hex'),
      bytes: '4',
      outputVerified: true,
      destination,
      readFaults: {},
    };
  }
}
const page = (items: FileRecord[], extra: Partial<FilePage> = {}): FilePage => ({
  items,
  path: '',
  page: 0,
  pageSize: 500,
  total: null,
  ...extra,
});
let root: string, app: Application, native: Controlled, e: EvidenceRecord;
async function invoke(operation: string, args: any = {}): Promise<any> {
  const r = await app.invoke({ operation, ...args } as any);
  if (!r.ok) throw new Error(r.error.message);
  return r.data;
}
async function wait(id: string) {
  let t: any;
  await expect
    .poll(async () => {
      t = (await invoke('workspace.get')).tasks.find((t: any) => t.id === id);
      return t.state;
    })
    .toMatch(/^(succeeded|failed|cancelled)$/);
  return t;
}
async function start() {
  return invoke('files.exportDirectory', { evidenceId: e.id, path: '', destinationRoot: root });
}
async function result(id: string) {
  return (await invoke('evidence.operations', { evidenceId: e.id })).items.find(
    (r: any) => r.id === id,
  ).result;
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mailuo-directory-unit-'));
  await mkdir(join(root, 'source'));
  native = new Controlled(join(root, 'workspace'), 'controlled-unit-only');
  app = await createApplication({
    dataRoot: join(root, 'workspace'),
    repoRoot: resolve('.'),
    nativePort: native,
  });
  const c = await invoke('cases.create', { name: 'Controlled recursive export unit' });
  e = await invoke('evidence.addNative', { caseId: c.id, path: join(root, 'source') });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await app.close();
  await rm(root, { recursive: true, force: true });
});
it('preserves names/empty dirs/deleted metadata and maps unsafe or colliding names across pages', async () => {
  native.pages.set(
    '',
    page([node('a:b', 'one'), node('empty', 'empty', 'directory'), node('CON.txt', 'con')], {
      nextCursor: 'next',
    }),
  );
  native.pages.set('next', page([node('a?b', 'deleted'), node('A_B', 'three')]));
  native.pages.set('empty', page([]));
  const t = await wait((await start()).id);
  expect(t.state).toBe('succeeded');
  const r = await result(t.id);
  expect(r.enumerationComplete).toBe(true);
  expect(r.total).toBe(4);
  expect(r.items.map((i: any) => i.relativePath)).toEqual([
    'contents/a_b',
    'contents/_CON.txt',
    'contents/a_b~2',
    'contents/A_B~3',
  ]);
  expect(r.items[2].operation.context.node.deleted).toBe(true);
  expect(r.items[2].selection.node.raw).toEqual({ original: true });
  expect(await readdir(join(r.destination, 'contents', 'empty'))).toEqual([]);
});
it('continues other subdirectories and files after unreadable file and subdirectory failures', async () => {
  native.pages.set(
    '',
    page([
      node('bad', 'bad', 'directory'),
      node('good', 'good', 'directory'),
      node('broken', 'broken'),
    ]),
  );
  native.pages.set('good', page([node('readable-deleted', 'deleted')]));
  native.failures.add('broken');
  const t = await wait((await start()).id);
  const r = await result(t.id);
  expect(t.state).toBe('failed');
  expect(r.enumerationComplete).toBe(false);
  expect(r.succeeded).toBe(1);
  expect(r.failed).toBe(1);
  expect(r.issues).toHaveLength(1);
});
it('records truncated enumeration as incomplete even when discovered files export', async () => {
  native.pages.set('', page([node('visible', 'one')], { truncated: true }));
  const t = await wait((await start()).id);
  const r = await result(t.id);
  expect(t.state).toBe('failed');
  expect(r.enumerationComplete).toBe(false);
  expect(r.succeeded).toBe(1);
});
it('does not follow links or cross partition nodes', async () => {
  native.pages.set(
    '',
    page([
      node('link', 'link', 'symlink'),
      node('partition', 'part:0', 'directory'),
      node('ok', 'ok'),
    ]),
  );
  const t = await wait((await start()).id);
  const r = await result(t.id);
  expect(r.issues).toHaveLength(2);
  expect(r.total).toBe(1);
  expect(r.succeeded).toBe(1);
  expect(t.state).toBe('failed');
});
it('stops a replaced session before exporting discovered files', async () => {
  native.pages.set('', page([node('one', 'one')]));
  const list = native.list.bind(native);
  vi.spyOn(native, 'list').mockImplementation(async (...args) => {
    const p = await list(...args);
    native.token = 'two';
    return p;
  });
  const t = await wait((await start()).id);
  expect(t.state).toBe('failed');
  expect(t.batch.completed).toBe(0);
  expect(t.error).toMatch(/会话/);
});
it('cancels enumeration and persists a terminal manifest without starting file exports', async () => {
  native.pages.set('', page([node('one', 'one')]));
  let resolveHold!: () => void;
  native.hold = () =>
    new Promise<void>((resolve) => {
      resolveHold = resolve;
    });
  const t = await start();
  await expect.poll(() => !!resolveHold).toBe(true);
  await invoke('tasks.cancel', { taskId: t.id });
  resolveHold();
  const done = await wait(t.id);
  expect(done.state).toBe('cancelled');
  expect(done.batch.completed).toBe(0);
  expect((await result(t.id)).state).toBe('cancelled');
});
it('retains completed output and stops when file history save fails', async () => {
  native.pages.set('', page([node('one', 'one'), node('two', 'two')]));
  vi.spyOn(SqliteWorkspaceRepository.prototype, 'insertFileOperation').mockImplementation(() => {
    throw new Error('controlled sqlite failure');
  });
  const t = await wait((await start()).id);
  const r = await result(t.id);
  expect(t.state).toBe('failed');
  expect(r.items[0].historySaved).toBe(false);
  expect(r.items[1].state).toBe('not-started');
  expect(await readFile(r.items[0].operation.destination, 'utf8')).toBe('DATA');
});
it('retains history when manifest writing fails', async () => {
  native.pages.set('', page([]));
  vi.spyOn(DirectoryOutputAdapter.prototype, 'manifest').mockRejectedValue(
    new Error('controlled manifest failure'),
  );
  const t = await wait((await start()).id);
  expect(t.state).toBe('failed');
  expect(t.error).toMatch(/清单/);
  expect((await result(t.id)).state).toBe('failed');
});
it('retains a successful empty directory operation across restart', async () => {
  native.pages.set('', page([]));
  const t = await wait((await start()).id);
  expect(t.state).toBe('succeeded');
  await app.close();
  app = await createApplication({
    dataRoot: join(root, 'workspace'),
    repoRoot: resolve('.'),
    nativePort: native,
  });
  const r = await result(t.id);
  expect(r.total).toBe(0);
  expect(r.directories).toHaveLength(1);
  expect(r.enumerationComplete).toBe(true);
});
