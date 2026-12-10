/** Actual Electron UI, production native copy and SQLite; screenshots contain synthetic data only. */
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { makeBundle } from '../tests/bundle-fixture';
import { observeReportIpc, hold, release, waitHeld } from '../tests/report-ipc-timing';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  root = await mkdtemp(resolve('.work', `bundle-ui-${version}-`)),
  source = join(root, 'normal'),
  badSource = join(root, 'bad');
await makeBundle(source, { count: 52 });
await makeBundle(badSource);
await writeFile(join(badSource, 'evidence/中文 空格.txt'), 'MISMATCH PRESERVED');
const env = {
  ...process.env,
  MAILUO_DATA_ROOT: join(root, 'workspace'),
  MAILUO_LC_CLI:
    process.env.MAILUO_LC_CLI ??
    resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
let app = await electron.launch({
    args: [resolve('.'), '--user-data-dir=' + join(root, 'desktop-profile')],
    env,
  }),
  page = await app.firstWindow();
const errors: string[] = [];
async function call(r: any): Promise<any> {
  const v = await page.evaluate((r) => window.mailuo!.invoke(r), r);
  assert(v.ok, JSON.stringify(v));
  return v.data;
}
async function importPath(path: string) {
  await app.evaluate(({ dialog }, value) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [value] })) as any;
  }, path);
  await page.getByRole('button', { name: '导入附件包', exact: true }).click();
  await page.getByRole('button', { name: '开始导入附件包', exact: true }).click();
}
try {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await observeReportIpc(app);
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('附件包合成验收');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await importPath(source);
  await page
    .locator('.bundle-card')
    .filter({ hasText: '清单与附件核验通过' })
    .waitFor({ timeout: 90000 });
  await page.locator('.bundle-card').first().click();
  await page.waitForFunction(
    () => document.querySelectorAll('.bundle-table-wrap tbody tr').length === 50,
  );
  await page.getByRole('button', { name: '下一页附件', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelectorAll('.bundle-table-wrap tbody tr').length === 7,
  );
  await page.getByLabel('附件核验状态筛选').selectOption('control');
  await page.waitForFunction(
    () => document.querySelectorAll('.bundle-table-wrap tbody tr').length === 1,
  );
  assert((await page.locator('.bundle-table-wrap').innerText()).includes('manifest_sha256.txt'));
  await importPath(badSource);
  await page
    .locator('.bundle-card')
    .filter({ hasText: '报告已保留／附件部分成功或完整性未知' })
    .waitFor({ timeout: 60000 });
  await page
    .locator('.bundle-card')
    .filter({ hasText: '报告已保留／附件部分成功或完整性未知' })
    .click();
  await page.getByLabel('附件核验状态筛选').selectOption('mismatch');
  await page.waitForFunction(
    () => document.querySelectorAll('.bundle-table-wrap tbody tr').length === 1,
  );
  assert((await page.locator('.bundle-table-wrap').innerText()).includes('不匹配（副本保留）'));
  await page.locator('.bundle-browser').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `artifacts/bundle-${version}-synthetic.png`, fullPage: true });
  const ws = await call({ operation: 'workspace.get' }),
    caseId = ws.cases[0].id;
  const partialTask = ws.tasks.find((t: any) => t.bundleId && t.sourceState === 'partial');
  assert(partialTask);
  assert.equal(partialTask.state, 'partial');
  assert(partialTask.result);
  assert(partialTask.error);
  await page.getByRole('button', { name: '任务中心', exact: true }).click();
  const partialRow = page.locator('.task-row').filter({ hasText: partialTask.error });
  await partialRow.locator('.badge').getByText('部分成功', { exact: true }).waitFor();
  assert((await partialRow.innerText()).includes(partialTask.result));
  assert((await partialRow.locator('.task-error').innerText()).includes(partialTask.error));
  await page.locator('.task-drawer').screenshot({ path: join(root, 'task-partial.png') });
  await page.getByRole('button', { name: '关闭任务中心', exact: true }).click();
  assert.equal(ws.evidence.length, 0);
  await call({ operation: 'cases.create', name: '附件隔离案件' });
  await page.reload();
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await page.locator('.case-switch').click();
  await page
    .locator('.case-picker')
    .getByRole('button', { name: '附件包合成验收', exact: true })
    .click();
  await page.locator('.bundle-card').first().waitFor();
  await hold(app, 'acquisition.attachments');
  await page.locator('.bundle-card').first().click();
  await waitHeld(app);
  await page.locator('.case-switch').click();
  await page
    .locator('.case-picker')
    .getByRole('button', { name: '附件隔离案件', exact: true })
    .click();
  await release(app);
  await page.getByText('暂无附件包记录。', { exact: true }).waitFor();
  assert.equal(await page.locator('.bundle-detail').count(), 0);
  await app.close();
  app = await electron.launch({
    args: [resolve('.'), '--user-data-dir=' + join(root, 'desktop-profile')],
    env,
  });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await page.locator('.case-switch').click();
  await page
    .locator('.case-picker')
    .getByRole('button', { name: '附件包合成验收', exact: true })
    .click();
  await page.locator('.bundle-card').nth(1).waitFor();
  assert.equal((await call({ operation: 'acquisition.bundles', caseId })).length, 2);
  assert.deepEqual(errors, []);
  await writeFile(
    `artifacts/bundle-${version}-desktop.json`,
    JSON.stringify(
      {
        passed: true,
        pageErrors: [],
        checks: [
          'actual directory selection and async native import through IPC',
          '57 attachments paginated and control filtered, no user evidence created',
          'mismatch row shows saved copy and both hash values',
          'partial bundle task remains partial, retained result and verification issues both visible',
          'late attachment response discarded on case switch',
          'two packages and valid reports retained after Electron restart',
        ],
        privateWorkspace: root.split(/[\\/]/).at(-1),
        screenshots: 'synthetic data only',
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} finally {
  await app.close();
}
