/** Two owned cases; exercise rename in the production UI and compare the persisted rows. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron, expect } from 'playwright/test';
import type {
  AppRequest,
  CaseRecord,
  CaseRuntime,
  EvidenceRecord,
  FilePage,
  TaskRecord,
  Workspace,
} from '@contracts';

const appRoot = resolve(process.argv[2] ?? '.');
const run = await mkdtemp(resolve('.work/case-rename-'));
const workspace = join(run, 'workspace');
const env = {
  ...process.env,
  MAILUO_REPO_ROOT: appRoot,
  MAILUO_DATA_ROOT: workspace,
  MAILUO_LC_CLI:
    process.env.MAILUO_LC_CLI ??
    resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
} as Record<string, string>;
for (const key of ['MAILUO_DEV_URL', 'ELECTRON_RUN_AS_NODE']) delete env[key];
const launch = () =>
  electron.launch({ args: [appRoot, `--user-data-dir=${join(run, 'profile')}`], env });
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
    .poll(
      async () =>
        (await call<Workspace>({ operation: 'workspace.get' })).tasks.find(
          (row) => row.id === task.id,
        )?.state,
    )
    .toBe('succeeded');
}
function rows() {
  const db = new DatabaseSync(join(workspace, 'workspace.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, 10);
    return {
      cases: db.prepare('SELECT * FROM cases ORDER BY id').all().map((row) => ({ ...row })),
      evidence: db.prepare('SELECT * FROM evidence ORDER BY id').all(),
      history: db.prepare('SELECT * FROM file_operations ORDER BY id').all(),
    };
  } finally {
    db.close();
  }
}
try {
  const seed = async (name: string) => {
    const c = await call<CaseRecord>({ operation: 'cases.create', name });
    const src = join(run, name);
    await mkdir(src);
    await writeFile(join(src, 'sample.txt'), name, { flag: 'wx' });
    const e = await call<EvidenceRecord>({
      operation: 'evidence.addNative',
      caseId: c.id,
      path: src,
    });
    await call({ operation: 'cases.nativeOpen', caseId: c.id, evidenceId: e.id });
    const list = (path: string) =>
      call<FilePage>({
        operation: 'files.list',
        evidenceId: e.id,
        path,
        page: 0,
        pageSize: 20,
      });
    const root = await list('');
    const partition = root.items.find((item) => item.kind === 'directory');
    const items = partition ? (await list(partition.path)).items : root.items;
    const file = items.find((item) => item.name === 'sample.txt');
    assert(file);
    await finish({ operation: 'files.hash', evidenceId: e.id, path: file.path });
    return { c, e, src };
  };
  const a = await seed('CASE-A');
  const b = await seed('CASE-B');
  const before = rows();
  assert.equal(before.history.length, 2);
  const originalRuntime = await call<CaseRuntime>({ operation: 'cases.runtime', caseId: a.c.id });
  assert(originalRuntime.native[0]?.nativeCaseId);
  const invalid = await invoke({ operation: 'cases.rename', caseId: a.c.id, name: ' ' });
  assert(!invalid.ok && invalid.error.code === 'INVALID_REQUEST');
  await page.reload();
  const menu = page.locator('.case-switch');
  await menu.click();
  await page.locator('.case-picker').getByRole('button', { name: 'CASE-A', exact: true }).click();
  await menu.click();
  await page.getByRole('button', { name: '重命名当前案件' }).click();
  await expect(page.getByLabel('案件名称')).toHaveValue('CASE-A');
  await page.getByLabel('案件名称').fill('  A · 已改名  ');
  await page.getByRole('button', { name: '保存名称' }).click();
  await expect(menu).toContainText('A · 已改名');
  await finish({ operation: 'cases.close', caseId: a.c.id });
  const closed = await call<CaseRuntime>({ operation: 'cases.runtime', caseId: a.c.id });
  assert.equal(closed.state, 'closed');
  const rejected = await invoke({
    operation: 'cases.rename',
    caseId: a.c.id,
    name: '关闭时不得改名',
  });
  assert(!rejected.ok && rejected.error.code === 'CASE_CLOSED');
  await call({ operation: 'cases.open', caseId: a.c.id });
  await call({ operation: 'cases.nativeOpen', caseId: a.c.id, evidenceId: a.e.id });
  await call({ operation: 'files.list', evidenceId: a.e.id, path: '', page: 0, pageSize: 20 });
  const reopened = await call<CaseRuntime>({ operation: 'cases.runtime', caseId: a.c.id });
  assert.equal(reopened.native[0].nativeCaseId, originalRuntime.native[0].nativeCaseId);
  await desktop.close();
  desktop = await launch();
  page = await desktop.firstWindow();
  observe();
  await page.locator('.case-switch').click();
  await expect(
    page.locator('.case-picker').getByRole('button', { name: 'A · 已改名', exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('.case-picker').getByRole('button', { name: 'CASE-B', exact: true }),
  ).toBeVisible();
  const after = rows();
  assert.deepEqual(after, {
    ...before,
    cases: before.cases.map((c) => (c.id === a.c.id ? { ...c, name: 'A · 已改名' } : c)),
  });
  for (const obj of [a, b])
    assert.equal(await readFile(join(obj.src, 'sample.txt'), 'utf8'), obj.c.name);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      passed: true,
      gate: 'P1-04',
      scenario: 'rename-close-reopen',
      schemaVersion: 10,
      cases: 2,
      unchangedFileOperations: 2,
      nativeCaseIdPreserved: true,
      persistedAfterRestart: true,
      rejectedBlankAndClosed: true,
    }),
  );
} catch (error) {
  await page.screenshot({ path: join(run, 'failure.png') });
  throw error;
} finally {
  await desktop.close();
}
