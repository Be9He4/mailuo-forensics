import { observeReportIpc, requests } from '../tests/report-ipc-timing';
import { chooseEvidenceEntry, openDockTab } from './workbench-navigation';
/** Windows Electron, actual bridge and resident CLI; owned fixtures only. */
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const root = await mkdtemp(join(tmpdir(), 'mailuo-dir-ui-'));
const resultRoot = process.platform === 'win32' ? 'artifacts' : root;
const source = join(root, 'source');
await mkdir(join(source, 'nested', 'empty'), { recursive: true });
await writeFile(join(source, 'nested', 'inside.txt'), 'REAL_DIRECTORY_UI');
const env = {
  ...process.env,
  MAILUO_DATA_ROOT: join(root, 'workspace'),
  MAILUO_LC_CLI:
    process.env.MAILUO_LC_CLI ??
    resolve(
      'third-party/LovelyCarve/src-tauri/target/debug',
      process.platform === 'win32' ? 'lovelycarve-cli.exe' : 'lovelycarve-cli',
    ),
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
let app = await electron.launch({
  args: [resolve('.'), '--user-data-dir=' + join(root, 'desktop-profile')],
  env,
});
let page = await app.firstWindow();
const errors: string[] = [];
const invoke = async (request: any): Promise<any> => {
  const r = await page.evaluate((r) => window.mailuo!.invoke(r), request);
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
try {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as any;
  }, source);
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('目录导出桌面验收');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await chooseEvidenceEntry(page, '打开原生检材');
  await page.getByRole('button', { name: '登记检材', exact: true }).click();
  for (let depth = 0; depth < 4; depth++) {
    await page.locator('tbody tr').first().waitFor();
    if (await page.getByRole('cell', { name: 'nested', exact: true }).count()) {
      await page.getByRole('cell', { name: 'nested', exact: true }).click();
      break;
    }
    await page
      .locator('tbody tr')
      .filter({ has: page.getByRole('cell', { name: '文件夹', exact: true }) })
      .first()
      .click();
  }
  await page.getByRole('cell', { name: 'inside.txt', exact: true }).waitFor();
  await page.getByRole('button', { name: '更多目录操作' }).click();
  await page.getByLabel('目录导出父目录').fill(root);
  const legacy = page.getByRole('checkbox', { name: /旧版清单/ });
  await legacy.check();
  assert(await legacy.isChecked());
  await legacy.uncheck();
  await page.screenshot({ path: join(root, 'settings.png') });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '导出当前目录', exact: true }).click();
  let t: any;
  for (let i = 0; i < 600; i++) {
    t = (await invoke({ operation: 'workspace.get' })).tasks.find(
      (t: any) => t.title === '递归核验导出目录',
    );
    if (t && !['running', 'cancelling'].includes(t.state)) break;
    await page.waitForTimeout(50);
  }
  assert.equal(t.state, 'succeeded', JSON.stringify(t));
  assert.equal(t.batch.total, 1);
  assert.equal(t.journalKind, 'directory-export');
  const manifest = JSON.parse(await readFile(t.batch.manifest, 'utf8'));
  const item = manifest.result.items[0];
  assert.equal(item.operation.baselineRef, 'root');
  assert.equal(item.relativePath, 'contents/inside.txt');
  assert.equal(
    createHash('sha256')
      .update(await readFile(item.operation.destination))
      .digest('hex'),
    item.operation.result.sha256,
  );
  assert.deepEqual(await readdir(join(t.batch.destination, 'contents', 'empty')), []);
  await openDockTab(page, '检材记录');
  await page.getByText('目录导出 · succeeded · 1/1 文件', { exact: true }).waitFor();
  await page.screenshot({
    path: join(resultRoot, `directory-${version}-desktop.png`),
    fullPage: true,
  });
  await observeReportIpc(app, [
    'evidence.operationDetail',
    'exports.items',
    'files.operationDetail',
  ]);
  const summary = page.getByText('整次记录与清单', { exact: true });
  for (let i = 0; i < 3; i++) {
    await summary.click();
    await page.getByText('共 1 条 · 第 1 页', { exact: true }).waitFor();
    await summary.click();
    await page.locator('.dock-history-strip pre').first().waitFor({ state: 'detached' });
  }
  assert.equal((await requests(app)).filter((r) => r.operation === 'exports.items').length, 3);
  await openDockTab(page, '文件记录');
  await page.getByText('当次来源与原始记录', { exact: true }).click();
  await page.locator('.dock-history-strip pre').filter({ hasText: 'inside.txt' }).waitFor();
  await app.close();
  app = await electron.launch({
    args: [resolve('.'), '--user-data-dir=' + join(root, 'desktop-profile')],
    env,
  });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await openDockTab(page, '检材记录');
  await page.getByText('目录导出 · succeeded · 1/1 文件', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  await writeFile(
    join(resultRoot, `directory-${version}-desktop.json`),
    JSON.stringify(
      {
        passed: true,
        root,
        pageErrors: errors,
        checks: [
          'actual nested-directory click exports only selected directory',
          'empty dir and independent SHA256 verified',
          'terminal record visible after Electron restart',
        ],
        task: t,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, root }));
} finally {
  await app.close();
}
