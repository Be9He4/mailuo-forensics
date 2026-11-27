import { chooseEvidenceEntry, openDockTab } from './workbench-navigation';
import assert from 'node:assert/strict';
import { _electron as electron, expect } from 'playwright/test';
import { copyFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { sha256 } from './lc08-lc12-fixtures';
import { linuxinfoId, makePluginFixture, product, sampleUsers } from './lc16-lc17-fixtures';
import { hold, observeReportIpc, release, requests, waitHeld } from '../tests/report-ipc-timing';

assert(
  process.env.MAILUO_LC_CLI,
  'Set MAILUO_LC_CLI to the fixed CLI with production plugin discovery',
);
const f = await makePluginFixture('desktop');
const imageHash = await sha256(f.image);
console.log('Artifacts:', f.root);
const second = join(f.root, 'other-linux.img');
await copyFile(f.image, second);
const env = {
  ...process.env,
  MAILUO_DATA_ROOT: f.workspace,
  LOVELYCARVE_PLUGIN_HOST: f.host,
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
env.LOVELYCARVE_PLUGIN_DIR = f.discovery;
const app = await electron.launch({
  args: [resolve('.'), `--user-data-dir=${join(f.root, 'profile')}`],
  env,
});
const page = await app.firstWindow();
page.setDefaultTimeout(25_000);
const pageErrors: string[] = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
const button = (name: string) => page.getByRole('button', { name, exact: true });
const tools = page.getByRole('region', { name: '分析与插件', exact: true });
const plugin = tools.getByRole('region', { name: '插件与任务' });
const results = tools.getByRole('region', { name: '分析结果' });
const tab = (name: string) =>
  page.locator('.ui-tab').filter({ hasText: new RegExp('^' + name + '$') });
const userType = () => results.getByRole('button', { name: /用户列表（4）/ });
const choose = (name: string) =>
  app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, name);
const add = async (path: string) => {
  await choose(path);
  await chooseEvidenceEntry(page, '打开原生检材');
  await button('登记检材').click();
  await button(basename(path)).click();
  await page.locator('.files-page').getByRole('cell', { name: '分区0', exact: true }).waitFor();
};
async function connect() {
  await openDockTab(page, '分析与插件');
  await tools.waitFor();
}

try {
  await observeReportIpc(app, ['plugins.uninstall', 'plugins.taskDelete']);
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await button('创建案件').first().click();
  await page.getByLabel('案件名称').fill('LC16 / LC17 合成镜像');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await button('检材分析').click();
  await add(f.image);
  await connect();
  await tools.getByRole('button', { name: '打开原生案件', exact: true }).click();
  await tools
    .getByRole('button', { name: '打开原生案件', exact: true })
    .waitFor({ state: 'hidden' });
  await tools.getByRole('button', { name: 'OS 识别', exact: true }).click();
  await tools
    .getByText(new RegExp(product + ' 17'))
    .first()
    .waitFor();
  await tools.getByRole('button', { name: '平台识别', exact: true }).click();
  await tools.getByText('平台：Linux', { exact: true }).waitFor();
  assert.match(await tools.innerText(), /fstab/);

  await tab('插件与任务').click();
  await choose(f.archive);
  await plugin.getByRole('button', { name: '选择插件包' }).click();
  await plugin.getByRole('button', { name: '安装插件包' }).click();
  await plugin.getByText(new RegExp(`已安装 ${linuxinfoId}`)).waitFor();
  await plugin.getByText('Linux信息 · 2.0.0', { exact: true }).click();
  await plugin.getByText(linuxinfoId, { exact: true }).waitFor();
  await plugin.getByRole('button', { name: '创建分析任务' }).click();
  await plugin.getByText(/成功 · 100%/).waitFor();
  await plugin.getByRole('button', { name: /#\d+ · Linux基本信息/ }).click();
  await plugin.getByText(/任务详情 #/).waitFor();
  const stickyTabs = tools.locator('.analysis-tabs');
  const sticky = await stickyTabs.evaluate((tabs) => {
    const dock = tabs.closest('.evidence-dock-body')!;
    return {
      scrolled: dock.scrollTop > 0,
      gap: tabs.getBoundingClientRect().top - dock.getBoundingClientRect().top,
    };
  });
  assert(sticky.scrolled && Math.abs(sticky.gap) < 1, JSON.stringify(sticky));
  await page.screenshot({ path: join(f.root, '01-plugins-tasks.png') });

  await tab('分析结果').click();
  await userType().click();
  await results.getByLabel('关键词').fill('mailuo_');
  await results.getByLabel('记录排序', { exact: true }).selectOption('uid');
  await results.getByLabel('降序').check();
  await results.getByLabel('每页记录数').selectOption('1');
  await results.getByRole('button', { name: '筛选记录' }).click();
  await results.getByRole('button', { name: sampleUsers[2], exact: true }).waitFor();
  await results.getByRole('button', { name: '下一页' }).click();
  await results.getByRole('button', { name: sampleUsers[1], exact: true }).waitFor();
  await page.screenshot({ path: join(f.root, '02-analysis-records.png') });
  await results.getByRole('button', { name: sampleUsers[1], exact: true }).focus();
  await page.keyboard.press('Enter');
  await results.getByText('记录详情 · mailuo_bob', { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
    '记录详情',
  );
  await results.getByText('/home/mailuo_bob', { exact: true }).last().waitFor();
  await results.getByRole('button', { name: '查看运行审计' }).click();
  await results.getByText('published', { exact: true }).waitFor();
  await results.getByText('运行选项与画像事实', { exact: true }).click();
  assert.match(await results.innerText(), /共 3 条 · 第 2 页/);
  await page.screenshot({ path: join(f.root, '03-run-audit.png') });

  await tab('插件与任务').click();
  await plugin.getByText('Linux信息 · 2.0.0', { exact: true }).click();
  const deleteTask = page.getByRole('dialog', { name: '删除原生任务' });
  const removeTask = plugin.getByRole('button', { name: '删除', exact: true });
  await removeTask.click();
  await deleteTask.getByRole('button', { name: '取消', exact: true }).click();
  await expect(removeTask).toBeFocused();
  assert.equal((await requests(app)).filter((r) => r.operation === 'plugins.taskDelete').length, 0);

  const uninstall = page.getByRole('dialog', { name: '卸载插件' });
  const uninstallPlugin = plugin.getByRole('button', { name: '卸载插件', exact: true });
  await uninstallPlugin.click();
  await uninstall.getByRole('button', { name: '取消', exact: true }).click();
  await expect(uninstallPlugin).toBeFocused();
  assert.equal((await requests(app)).filter((r) => r.operation === 'plugins.uninstall').length, 0);
  await uninstallPlugin.click();
  await uninstall.getByRole('button', { name: '确认卸载', exact: true }).click();
  await plugin.getByText('插件已卸载。', { exact: true }).waitFor();
  await plugin.getByText('Linux信息 · 2.0.0', { exact: true }).waitFor({ state: 'hidden' });

  await tab('分析结果').click();
  await hold(app, 'analysis.records');
  await userType().click();
  await waitHeld(app);
  await tab('系统识别').click();
  await release(app);
  await tab('分析结果').click();
  await userType().waitFor();
  assert.equal(
    await results.getByRole('table').count(),
    0,
    'Old page response escaped a tab change',
  );

  await hold(app, 'analysis.records');
  await userType().click();
  await waitHeld(app);
  await add(second);
  await release(app);
  await connect();
  await tools.getByRole('button', { name: '打开原生案件', exact: true }).waitFor();
  assert.equal(
    await results.getByRole('table').count(),
    0,
    'Old page response escaped an evidence change',
  );

  await button('synthetic-linux.img').click();
  await connect();
  await tab('分析结果').click();
  await hold(app, 'analysis.records');
  await userType().click();
  await waitHeld(app);
  await button('释放会话').click();
  await release(app);
  await tools.waitFor({ state: 'hidden' });
  await button('重新打开').click();
  await connect();
  await tab('分析结果').click();
  await userType().waitFor();
  assert.equal(
    await results.getByRole('table').count(),
    0,
    'Old page response escaped a session release',
  );

  await tab('插件与任务').click();
  await removeTask.click();
  await deleteTask.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(removeTask).toHaveCount(0);
  assert.equal((await requests(app)).filter((r) => r.operation === 'plugins.taskDelete').length, 1);
  assert.deepEqual(pageErrors, []);
  assert.equal(await sha256(f.image), imageHash);
  console.log(
    'Production Electron: real install, dispatch, results, filter/paging, record and audit, uninstall; 3 stale-reply boundaries; 0 pageErrors.',
  );
} catch (error) {
  await page.screenshot({ path: join(f.root, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await release(app).catch(() => {});
  await app.close();
}
