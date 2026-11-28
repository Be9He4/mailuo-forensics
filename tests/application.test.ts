import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createApplication, type Application } from '@application';
import type {
  AppResponse,
  CaseRecord,
  EvidenceRecord,
  FilePage,
  Preview,
  TaskRecord,
  Workspace,
} from '@contracts';

function data<T>(response: AppResponse): T {
  if (!response.ok) throw new Error(response.error.code + ': ' + response.error.message);
  return response.data as T;
}
describe('real filesystem and SQLite application workflows', () => {
  let root: string;
  let app: Application;
  let source: string;
  let caseId: string;
  let evidenceId: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'mailuo-test-'));
    source = join(root, 'evidence');
    await mkdir(source);
    await writeFile(join(source, '中文.txt'), Buffer.from('电子证据\nsecond line\n'));
    await mkdir(join(source, 'nested'));
    await writeFile(join(source, 'empty.bin'), Buffer.alloc(0));
    app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
    caseId = data<CaseRecord>(
      await app.invoke({ operation: 'cases.create', name: '合成验证案件' }),
    ).id;
    evidenceId = data<EvidenceRecord>(
      await app.invoke({ operation: 'evidence.addDirectory', caseId, path: source }),
    ).id;
  });
  afterEach(async () => {
    await app.close();
    await rm(root, { recursive: true, force: true });
  });
  it('persists cases and source identity across restart, paginates without changing evidence', async () => {
    const before = await readFile(join(source, '中文.txt'));
    const page = data<FilePage>(
      await app.invoke({ operation: 'files.list', evidenceId, path: '', page: 0, pageSize: 2 }),
    );
    expect(page.total).toBe(3);
    expect(page.items).toHaveLength(2);
    expect(page.items[0].kind).toBe('directory');
    await app.close();
    app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
    const state = data<Workspace>(await app.invoke({ operation: 'workspace.get' }));
    expect(state.cases[0].id).toBe(caseId);
    expect(state.evidence[0].id).toBe(evidenceId);
    expect(await readFile(join(source, '中文.txt'))).toEqual(before);
    expect(state.capabilities).toHaveLength(153);
  });
  it('returns byte-accurate bounded preview, preserves size strings, and handles empty EOF', async () => {
    const original = await readFile(join(source, '中文.txt'));
    const preview = data<Preview>(
      await app.invoke({
        operation: 'files.preview',
        evidenceId,
        path: '中文.txt',
        offset: '3',
        length: 5,
      }),
    );
    expect(preview.hex).toBe(original.subarray(3, 8).toString('hex'));
    expect(preview.size).toBe(String(original.length));
    expect(preview.truncated).toBe(true);
    const empty = data<Preview>(
      await app.invoke({
        operation: 'files.preview',
        evidenceId,
        path: 'empty.bin',
        offset: '0',
        length: 5,
      }),
    );
    expect(empty.bytesRead).toBe(0);
    expect(empty.hex).toBe('');
    const invalid = await app.invoke({
      operation: 'files.preview',
      evidenceId,
      path: '中文.txt',
      offset: '9007199254740993',
      length: 5,
    });
    expect(invalid).toMatchObject({ ok: false, error: { code: 'OFFSET_RANGE' } });
  });
  it('rejects traversal, overlapping workspace roots, and invalid requests', async () => {
    for (const path of ['../outside', '/etc/passwd', 'C:\\Windows\\system.ini', '..\\outside']) {
      expect(
        await app.invoke({ operation: 'files.preview', evidenceId, path, offset: '0', length: 32 }),
      ).toMatchObject({ ok: false, error: { code: 'UNSAFE_PATH' } });
    }
    expect(
      await app.invoke({ operation: 'evidence.addDirectory', caseId, path: root }),
    ).toMatchObject({ ok: false, error: { code: 'WORKSPACE_OVERLAP' } });
    expect(await app.invoke({ operation: 'cases.create', name: '  ' })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_REQUEST' },
    });
    expect(await app.invoke({ operation: 'response.killProcess', pid: 1 })).toMatchObject({
      ok: false,
      error: { code: 'WI_RESPONSE_MODE_FORBIDDEN' },
    });
  });
  it.skipIf(process.platform === 'win32')(
    'blocks POSIX symlink traversal; Windows reparse behavior requires separate validation',
    async () => {
      await symlink(join(root, 'workspace'), join(source, 'escape'));
      expect(
        await app.invoke({
          operation: 'files.list',
          evidenceId,
          path: 'escape',
          page: 0,
          pageSize: 100,
        }),
      ).toMatchObject({ ok: false, error: { code: 'SYMLINK_BLOCKED' } });
    },
  );
  it('refuses to downgrade a future database schema without modifying it', async () => {
    const future = join(root, 'future');
    await mkdir(future);
    const database = new DatabaseSync(join(future, 'workspace.sqlite'));
    database.exec('PRAGMA user_version=999');
    database.close();
    await expect(createApplication({ dataRoot: future, repoRoot: resolve('.') })).rejects.toThrow(
      '拒绝降级写入',
    );
    const check = new DatabaseSync(join(future, 'workspace.sqlite'));
    expect(check.prepare('PRAGMA user_version').get()?.user_version).toBe(999);
    check.close();
  });
  it('streams a real SHA-256 task with a known independent digest', async () => {
    const original = await readFile(join(source, '中文.txt'));
    const task = data<TaskRecord>(
      await app.invoke({ operation: 'files.hash', evidenceId, path: '中文.txt' }),
    );
    let finished: TaskRecord | undefined;
    for (let i = 0; i < 100; i++) {
      finished = data<Workspace>(await app.invoke({ operation: 'workspace.get' })).tasks.find(
        (item) => item.id === task.id,
      );
      if (finished?.state === 'succeeded' || finished?.state === 'failed') break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(finished?.state).toBe('succeeded');
    expect(finished?.result).toBe(createHash('sha256').update(original).digest('hex'));
    expect(finished?.progress).toBe(String(original.length));
  });
  it('retains imported report original time, unknown fields and exact source hash; scopes reports to cases', async () => {
    const report = {
      tool: 'LovelyWinInspect test-only synthetic fixture',
      started: '2026-10-01T08:00:00+08:00',
      finished: '2026-10-01T08:01:00+08:00',
      lookback_days: 7,
      host: { hostname: 'SYNTHETIC-HOST', timezone: 'Asia/Shanghai' },
      processes: [{ pid: 42, name: 'synthetic.exe' }],
      connections: [],
      persistence: [],
      accounts: [],
      group_members: [],
      sessions: [],
      events: [],
      log_gaps: ['synthetic missing audit'],
      files: [],
      baseline: [],
      findings: [],
      timeline: [],
      stages: [],
      errors: [],
      future_field: { precise: '9007199254740993' },
    };
    const raw = '\uFEFF' + JSON.stringify(report, null, 2);
    const file = join(root, 'report.json');
    await writeFile(file, raw);
    const record = data<{ id: string; sha256: string; finished: string }>(
      await app.invoke({ operation: 'acquisition.import', caseId, path: file }),
    );
    expect(record.sha256).toBe(createHash('sha256').update(raw).digest('hex'));
    expect(record.finished).toBe(report.finished);
    expect(
      data<{ report: unknown }>(
        await app.invoke({ operation: 'acquisition.get', caseId, reportId: record.id }),
      ).report,
    ).toEqual(report);
    const other = data<CaseRecord>(
      await app.invoke({ operation: 'cases.create', name: '另一案件' }),
    );
    expect(
      await app.invoke({ operation: 'acquisition.get', caseId: other.id, reportId: record.id }),
    ).toMatchObject({ ok: false, error: { code: 'REPORT_NOT_FOUND' } });
    await writeFile(file, '{"not":"a report"}');
    expect(await app.invoke({ operation: 'acquisition.import', caseId, path: file })).toMatchObject(
      { ok: false, error: { code: 'REPORT_SCHEMA' } },
    );
  });
});
