/** Exact extracted candidate; only synthetic cases and a working copy. */
import assert from 'node:assert/strict';
import { cp, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron, expect } from 'playwright/test';
import type {
  AppRequest,
  CaseRecord,
  EvidenceRecord,
  FileOperationPage,
  FilePage,
  TaskRecord,
  TimelinePage,
  Workspace,
} from '@contracts';

const appRoot = resolve(process.argv[2]);
const run = resolve(process.argv[3]);
const source = join(run, 'shared-ntfs.img');
await cp('third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1', source);
const original = await readFile(source);
const workspace = join(run, 'workspace');
const env = { ...process.env, MAILUO_REPO_ROOT: appRoot, MAILUO_DATA_ROOT: workspace } as Record<
  string,
  string
>;
for (const key of ['MAILUO_LC_CLI', 'MAILUO_DEV_URL', 'ELECTRON_RUN_AS_NODE']) delete env[key];
const launch = () =>
  electron.launch({
    executablePath: join(appRoot, 'electron/electron.exe'),
    args: [appRoot, `--user-data-dir=${join(run, 'profile')}`],
    env,
  });
let desktop = await launch();
let page = await desktop.firstWindow();
const errors: string[] = [];
const observe = () => page.on('pageerror', (error) => errors.push(error.message));
observe();
async function invoke(request: AppRequest) {
  return page.evaluate((body) => window.mailuo!.invoke(body), request);
}
async function call<T>(request: AppRequest) {
  const result = await invoke(request);
  assert(result.ok, result.ok ? '' : JSON.stringify(result.error));
  return result.data as T;
}
async function finish(request: AppRequest) {
  const task = await call<TaskRecord>(request);
  await expect
    .poll(async () => {
      const current = (await call<Workspace>({ operation: 'workspace.get' })).tasks.find(
        (o) => o.id === task.id,
      );
      return current?.state === 'failed' ? current.error : current?.state;
    })
    .toBe('succeeded');
}
async function selectCase(name: string) {
  await page.locator('.case-switch').click();
  await page.locator('.case-picker').getByRole('button', { name, exact: true }).click();
}
async function state() {
  return call<Workspace>({ operation: 'workspace.get' });
}
try {
  async function seed(name: string) {
    const { id: caseId } = await call<CaseRecord>({ operation: 'cases.create', name });
    const evidence = await call<EvidenceRecord>({
      operation: 'evidence.addNative',
      caseId,
      path: source,
    });
    await call({
      operation: 'files.list',
      evidenceId: evidence.id,
      path: '',
      page: 0,
      pageSize: 100,
    });
    const ls = await call<FilePage>({
      operation: 'files.list',
      evidenceId: evidence.id,
      path: 'part:0',
      page: 0,
      pageSize: 100,
    });
    const file = ls.items.find((item) => item.name === '1000-bytes-file');
    assert(file);
    await finish({ operation: 'files.hash', evidenceId: evidence.id, path: file.path });
    return { caseId, evidenceId: evidence.id };
  }
  const a = await seed('Archive A');
  const b = await seed('Active B');
  assert.notEqual(a.evidenceId, b.evidenceId);
  const history = (c: typeof a) =>
    call<FileOperationPage>({ operation: 'files.operations', ...c, page: 0, pageSize: 10 });
  const oldA = await history(a),
    oldB = await history(b);
  assert.equal(oldA.total, 1);
  assert.equal(oldB.total, 1);
  await finish({ operation: 'timeline.build', evidenceId: a.evidenceId });
  const timeline = () =>
    call<TimelinePage>({
      operation: 'timeline.page',
      evidenceId: a.evidenceId,
      filter: {},
      page: 0,
      pageSize: 10,
    });
  const before = await timeline();
  await page.reload();
  await selectCase('Archive A');
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.getByRole('button', { name: '移除检材登记', exact: true }).click();
  await page.getByRole('button', { name: '确认移除登记', exact: true }).click();
  await expect(page.getByText('已移除登记（1）', { exact: true })).toBeVisible();
  const active = await invoke({
    operation: 'files.list',
    evidenceId: a.evidenceId,
    path: '',
    page: 0,
    pageSize: 10,
  });
  assert(!active.ok && active.error.code === 'EVIDENCE_DETACHED');
  assert.equal((await state()).evidence.find((o) => o.id === b.evidenceId)?.detachedAt, undefined);
  await call({
    operation: 'files.list',
    evidenceId: b.evidenceId,
    path: '',
    page: 0,
    pageSize: 10,
  });
  assert.deepEqual(await history(a), oldA);
  await page.getByRole('button', { name: '案件概览', exact: true }).click();
  await page.getByRole('button', { name: '归档案件', exact: true }).click();
  await page.getByRole('button', { name: '确认归档', exact: true }).click();
  await expect(page.getByText('已归档 · 只读摘要模式')).toBeVisible();
  await desktop.close();
  desktop = await launch();
  page = await desktop.firstWindow();
  observe();
  await expect(page.locator('.case-switch')).toContainText('Active B');
  await selectCase('Archive A');
  await expect(page.getByText('已归档 · 只读摘要模式')).toBeVisible();
  await expect(page.getByRole('button', { name: '检材分析', exact: true })).toBeDisabled();
  assert((await invoke({ operation: 'delivery.prepare', caseId: a.caseId })).ok);
  assert.deepEqual(await history(a), oldA);
  await page.screenshot({ path: join(run, 'archived-case.png') });
  await page.getByRole('button', { name: '恢复活动案件' }).click();
  await expect(page.getByRole('button', { name: '检材分析', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.getByText('已移除登记（1）', { exact: true }).click();
  await page.getByRole('button', { name: '恢复原登记' }).click();
  await expect(
    page.locator('.browser-sidebar .tree-item').filter({ hasText: 'shared-ntfs.img' }),
  ).toBeVisible();
  const final = await state();
  assert.equal(final.cases.find((o) => o.id === a.caseId)?.archivedAt, undefined);
  assert.equal(final.evidence.filter((o) => o.sourcePath === source).length, 2);
  assert.equal(final.evidence.find((o) => o.id === a.evidenceId)?.detachedAt, undefined);
  assert.deepEqual(await timeline(), before);
  assert.deepEqual(await history(a), oldA);
  assert.deepEqual(await history(b), oldB);
  assert.deepEqual(await readFile(source), original);
  const db = new DatabaseSync(join(workspace, 'workspace.sqlite'), { readOnly: true });
  let schemaVersion: number;
  try {
    schemaVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    assert([8, 9, 10, 11].includes(schemaVersion));
  } finally {
    db.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      passed: true,
      schemaVersion,
      samePathDifferentCases: true,
      detachedOnlyTarget: true,
      archivedAcrossRestart: true,
      readOnlyArchiveSummary: true,
      restoredOriginalEvidenceId: true,
      timelineAndOperationsPreserved: true,
      originalBytesUnchanged: true,
    }),
  );
} catch (error) {
  await page.screenshot({ path: join(run, 'failure.png') });
  throw error;
} finally {
  await desktop.close();
}
