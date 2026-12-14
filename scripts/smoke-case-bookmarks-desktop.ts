import { openInspectorTab } from './workbench-navigation';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, type Locator } from 'playwright/test';
import type {
  AppRequest,
  CaseBookmark,
  CaseRecord,
  EvidenceRecord,
  FilePage,
  TaskRecord,
  Workspace,
} from '@contracts';

const prefix = join(tmpdir(), 'mailuo-bookmarks-');
const appRoot = process.argv[2] ? resolve(process.argv[2]) : undefined;
const run = process.argv[3] ? resolve(process.argv[3]) : undefined;
assert(
  (appRoot && run) || (!appRoot && !run),
  'Supply both the extracted application and output directory',
);
const root = await mkdtemp(prefix);
const source = join(root, 'fixture');
const primary = join(source, 'first.txt');
await mkdir(source);
await writeFile(primary, 'FIRST_FILE_ORACLE');
await writeFile(join(source, 'search.txt'), 'SEARCH_FILE_ORACLE');
const env: Record<string, string> = {
  ...process.env,
  MAILUO_DATA_ROOT: join(root, 'workspace'),
  MAILUO_LC_CLI:
    process.env.MAILUO_LC_CLI ??
    resolve(
      'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli' +
        (process.platform === 'win32' ? '.exe' : ''),
    ),
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_REPO_ROOT;
if (appRoot) {
  env.MAILUO_REPO_ROOT = appRoot;
  delete env.MAILUO_LC_CLI;
}
delete env.MAILUO_DEV_URL;
const launch = () =>
  electron.launch({
    executablePath: appRoot && join(appRoot, 'electron/electron.exe'),
    args: [appRoot ?? resolve('.'), `--user-data-dir=${join(root, 'profile')}`],
    env,
  });
let app: Awaited<ReturnType<typeof launch>> | undefined;
try {
  app = await launch();
  let page = await app.firstWindow();
  const errors: string[] = [];
  const watchErrors = () => page.on('pageerror', (error) => errors.push(error.message));
  watchErrors();
  const invoke = (request: AppRequest) => page.evaluate((r) => window.mailuo!.invoke(r), request);
  async function call<T>(request: AppRequest) {
    const result = await invoke(request);
    assert(result.ok, JSON.stringify(result));
    return result.data as T;
  }
  async function denied(request: AppRequest, code: string) {
    const result = await invoke(request);
    assert(!result.ok, JSON.stringify(result));
    assert.equal(result.error.code, code);
  }
  const { id: otherId } = await call<CaseRecord>({ operation: 'cases.create', name: '另一案件' });
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: '案件书签桌面',
  });
  const { id: evidenceId } = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId,
    path: source,
  });
  if (appRoot) {
    const pending = [''];
    let sourcePath: string | undefined;
    while (pending.length && !sourcePath) {
      const { items } = await call<FilePage>({
        operation: 'files.list',
        evidenceId,
        path: pending.shift()!,
        page: 0,
        pageSize: 100,
      });
      sourcePath = items.find((file) => file.name === 'first.txt')?.path;
      pending.push(...items.filter((file) => file.kind === 'directory').map((file) => file.path));
    }
    assert(sourcePath);
    const task = await call<TaskRecord>({ operation: 'files.hash', evidenceId, path: sourcePath });
    await expect
      .poll(
        async () =>
          (await call<Workspace>({ operation: 'workspace.get' })).tasks.find(
            (entry) => entry.id === task.id,
          )?.state,
      )
      .toBe('succeeded');
    await app.close();
    const workspace = join(root, 'workspace');
    const dbPath = join(workspace, 'workspace.sqlite');
    const v8 = new DatabaseSync(dbPath);
    const snapshot = (db: DatabaseSync) => ({
      cases: db.prepare('SELECT * FROM cases ORDER BY id').all(),
      evidence: db.prepare('SELECT * FROM evidence ORDER BY id').all(),
      history: db.prepare('SELECT * FROM file_operations ORDER BY id').all(),
    });
    const before = snapshot(v8);
    assert.equal(before.history.length, 1);
    const currentSchema = v8.prepare('PRAGMA user_version').get()?.user_version;
    assert(appRoot ? [9, 10, 11].includes(Number(currentSchema)) : currentSchema === 11);
    if (Number(currentSchema) >= 10) v8.exec('DROP TABLE task_runs');
    v8.exec('DROP TABLE case_bookmarks; PRAGMA user_version=8');
    v8.close();
    app = await launch();
    page = await app.firstWindow();
    watchErrors();
    const backups = (await readdir(workspace)).filter((n) => n.startsWith('workspace.v8-backup-'));
    assert.equal(backups.length, 1);
    const backup = new DatabaseSync(join(workspace, backups[0]), { readOnly: true });
    const migrated = new DatabaseSync(dbPath, { readOnly: true });
    try {
      assert.equal(backup.prepare('PRAGMA user_version').get()?.user_version, 8);
      assert.equal(migrated.prepare('PRAGMA user_version').get()?.user_version, currentSchema);
      assert.deepEqual(snapshot(backup), before);
      assert.deepEqual(snapshot(migrated), before);
    } finally {
      backup.close();
      migrated.close();
    }
  } else {
    await page.reload();
  }
  const overview = () => page.getByRole('button', { name: '案件概览', exact: true }).click();
  const bookPanel = () => page.getByRole('region', { name: '案件书签', exact: true });
  const list = () => call<CaseBookmark[]>({ operation: 'bookmarks.list', caseId });
  const item = (name: string) => bookPanel().getByRole('listitem').filter({ hasText: name });
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  const table = page.locator('.file-table-wrap');
  const first = table.getByRole('row').filter({ hasText: 'first.txt' });
  await table.locator('tbody tr').first().waitFor();
  if (!(await first.count()))
    await table.getByRole('row').filter({ hasText: '文件夹' }).first().click();
  await first.click();
  const preview = page.locator('.preview-panel');
  async function save(container: Locator, note: string) {
    await container.getByRole('button', { name: '添加书签', exact: true }).click();
    await container.getByLabel('书签备注', { exact: true }).fill(note);
    await container.getByRole('button', { name: '保存书签', exact: true }).click();
    await expect(container.getByText('已收藏 · 到案件概览查看', { exact: true })).toBeVisible();
  }
  await openInspectorTab(page, '属性与时间');
  await save(preview, '保留原备注');
  await save(preview, '重复收藏不覆盖');
  const search = page.getByRole('region', { name: '原生检材搜索' });
  await search.getByLabel('搜索关键词').fill('search');
  await search.getByRole('button', { name: '搜索', exact: true }).click();
  await save(search.getByRole('row').filter({ hasText: 'search.txt' }), '由搜索添加');
  await expect(preview.locator('.preview-title-row strong')).toHaveText('first.txt');
  const saved = await list();
  assert.equal(saved.length, 2);
  const bookmark = saved.find((entry) => entry.file.name === 'first.txt')!;
  assert.equal(bookmark.note, '保留原备注');
  assert.deepEqual(await call({ operation: 'bookmarks.list', caseId: otherId }), []);
  await denied(
    { operation: 'bookmarks.locate', caseId: otherId, evidenceId, bookmarkId: bookmark.id },
    'CASE_EVIDENCE',
  );
  await denied(
    { operation: 'bookmarks.remove', caseId: otherId, bookmarkId: bookmark.id },
    'BOOKMARK_NOT_FOUND',
  );

  await app.close();
  app = await launch();
  page = await app.firstWindow();
  watchErrors();
  await expect(item('first.txt').getByText('保留原备注', { exact: true })).toBeVisible();
  await expect(item('search.txt').getByText('由搜索添加', { exact: true })).toBeVisible();
  await bookPanel().screenshot({ path: join(run ?? 'artifacts', 'case-bookmarks-desktop.png') });
  await item('first.txt').getByRole('button', { name: '定位原文件' }).click();
  await expect(
    page.locator('.preview-panel').getByText('FIRST_FILE_ORACLE', { exact: true }),
  ).toBeVisible();
  await overview();
  await item('first.txt').getByRole('button', { name: '编辑备注' }).click();
  await item('first.txt').getByLabel('编辑书签备注').fill('编辑后的备注');
  await item('first.txt').getByRole('button', { name: '保存备注' }).click();
  await expect(item('first.txt').getByText('编辑后的备注', { exact: true })).toBeVisible();
  await item('search.txt').getByRole('button', { name: '移除书签', exact: true }).click();
  await item('search.txt').getByRole('button', { name: '确认移除书签', exact: true }).click();
  await expect(item('search.txt')).toHaveCount(0);

  await call({ operation: 'evidence.detach', caseId, evidenceId });
  await page.reload();
  await expect(item('first.txt').getByText(/检材已移除登记/)).toBeVisible();
  await expect(item('first.txt').getByRole('button', { name: '定位原文件' })).toBeDisabled();
  await denied(
    { operation: 'bookmarks.locate', caseId, evidenceId, bookmarkId: bookmark.id },
    'EVIDENCE_DETACHED',
  );
  const restored = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId,
    path: source,
  });
  assert.equal(restored.id, evidenceId);
  await page.reload();
  await rename(primary, join(source, 'old.txt'));
  await writeFile(primary, 'OTHER_FILE_ORACLE');
  await item('first.txt').getByRole('button', { name: '定位原文件' }).click();
  await expect(bookPanel().getByRole('alert')).toContainText('BOOKMARK_SOURCE_CHANGED');
  await expect(item('first.txt').getByText('编辑后的备注', { exact: true })).toBeVisible();
  await call({ operation: 'cases.archive', caseId });
  await page.reload();
  await page.locator('.case-switch').click();
  await page
    .locator('.case-picker')
    .getByRole('button', { name: '案件书签桌面', exact: true })
    .click();
  await expect(item('first.txt').getByRole('button', { name: '编辑备注' })).toBeDisabled();
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      passed: true,
      v8Migration: Boolean(appRoot),
      restart: true,
      duplicatePreservesNote: true,
      crossCaseDenied: true,
      replacedSourceDenied: true,
      detachedRetainsBookmark: true,
      archivedReadOnly: true,
    }),
  );
} finally {
  await app?.close();
  assert(root.startsWith(prefix));
  await rm(root, { recursive: true, force: true });
}
