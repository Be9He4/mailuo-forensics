import { openDockTab } from './workbench-navigation';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type { AppRequest, CaseRecord, EvidenceRecord } from '@contracts';
import { hold, observeReportIpc, release, requests, waitHeld } from '../tests/report-ipc-timing';
import { sha256 } from './lc08-lc12-fixtures';
import { makeExportFixture, searchMarker } from './lc11-lc13-lc14-fixtures';

assert(process.env.MAILUO_LC_CLI, 'Set MAILUO_LC_CLI');
// Leave time for the renderer's task refresh and a real Pause click before the
// fixed Windows Release CLI completes the scan. The 51 valid PNGs are unchanged.
const f = await makeExportFixture('desktop', process.platform === 'win32' ? 96 : 24);
console.log('Artifacts:', f.root);
const [imageHash, scanHash] = await Promise.all([sha256(f.image), sha256(f.scanImage)]);
const env = { ...process.env, MAILUO_DATA_ROOT: f.workspace } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [resolve('.'), `--user-data-dir=${join(f.root, 'profile')}`],
  env,
});
const page = await app.firstWindow();
page.setDefaultTimeout(20_000);
const pageErrors: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
const button = (name: string) => page.getByRole('button', { name, exact: true });
const tab = (name: string) => page.locator('.ui-tab').filter({ hasText: new RegExp(`^${name}$`) });
async function call<T>(request: AppRequest) {
  const response = await page.evaluate((body) => window.mailuo!.invoke(body), request);
  assert(response.ok, response.ok ? '' : JSON.stringify(response.error));
  return response.data as T;
}
async function saveTo(path: string) {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = (async () => ({
      canceled: false,
      filePath,
    })) as typeof dialog.showSaveDialog;
  }, path);
}

try {
  await observeReportIpc(app, ['searches.delete', 'recovery.delete']);
  const { id: caseId } = await call<CaseRecord>({ operation: 'cases.create', name: 'E1 desktop' });
  for (const path of [f.image, f.scanImage])
    await call<EvidenceRecord>({ operation: 'evidence.addNative', caseId, path });
  await page.reload();
  await button('检材分析').click();
  await button(basename(f.image)).click();
  const search = page.getByRole('region', { name: '原生检材搜索' });
  await search.getByLabel('搜索类型').selectOption('content');
  await search.getByLabel('搜索关键词').fill(searchMarker);
  await search.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(search.getByText(/总数 2/)).toBeVisible({ timeout: 30_000 });

  await page.locator('summary').filter({ hasText: '原生搜索历史与 CSV' }).click();
  await button('读取原生搜索历史').click();
  await expect(search.getByText(new RegExp(searchMarker + ' · success · 2 条'))).toBeVisible();
  await search.getByLabel('筛选关键词').fill(searchMarker);
  const csv = join(f.output, 'desktop.csv');
  await saveTo(csv);
  await button('导出当前结果 CSV').click();
  await expect(search.getByText(/SHA-256 [a-f0-9]{64}/)).toBeVisible();
  await expect(search.getByText(`SHA-256 ${await sha256(csv)}`)).toBeVisible();
  assert.match(await readFile(csv, 'utf8'), /messages\.txt/);
  await page.screenshot({ path: join(f.root, '01-search-csv.png') });
  const deleteSearch = page.getByRole('dialog', { name: '删除搜索' });
  await button('删除搜索').click();
  await deleteSearch.getByRole('button', { name: '取消', exact: true }).click();
  await expect(button('删除搜索')).toBeFocused();
  assert.equal((await requests(app)).filter((r) => r.operation === 'searches.delete').length, 0);
  await button('删除搜索').click();
  await deleteSearch.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(search.getByText('当前检材没有原生搜索记录。')).toBeVisible();

  await openDockTab(page, '坏区与镜像导出');
  const rawPanel = page.getByRole('region', { name: '坏区与镜像导出' });
  await button('坏区清单').click();
  await expect(rawPanel.getByText('0 处坏区 · 补零 0 字节')).toBeVisible();
  await rawPanel.getByLabel('读取策略').selectOption('strict');
  const raw = join(f.output, 'desktop.raw');
  await rawPanel.getByLabel('目标路径').fill(raw);
  await button('导出 RAW 镜像').click();
  await expect(rawPanel.getByText(`SHA-256 ${imageHash}`)).toBeVisible();
  assert.equal(await sha256(raw), imageHash);
  await openDockTab(page, '检材搜索');
  await openDockTab(page, '坏区与镜像导出');
  await expect(rawPanel.getByText(`SHA-256 ${imageHash}`)).toBeVisible();
  await page.screenshot({ path: join(f.root, '02-raw.png') });

  await hold(app, 'evidence.badRegions');
  await button('坏区清单').click();
  await waitHeld(app);
  await button(basename(f.scanImage)).click();
  await openDockTab(page, '坏区与镜像导出');
  await release(app);
  await expect(rawPanel.getByText('0 处坏区 · 补零 0 字节')).toHaveCount(0);
  await button('坏区清单').click();
  await expect(rawPanel.getByText('0 处坏区 · 补零 0 字节')).toBeVisible();

  await openDockTab(page, '文件恢复');
  const recovery = page.getByRole('region', { name: '文件恢复' });
  await recovery.getByRole('button', { name: '签名雕刻', exact: true }).click();
  await button('开始签名雕刻').click();
  await button('暂停扫描').click();
  await expect(recovery.locator('[role=status]').filter({ hasText: /^已暂停$/ })).toBeVisible();
  await page.screenshot({ path: join(f.root, '03-paused.png') });
  await button('继续扫描').click();
  await expect(recovery.getByText(/签名候选：51/)).toBeVisible({ timeout: 30_000 });
  await recovery.locator('summary').filter({ hasText: '扫描历史' }).click();
  await button('读取扫描历史').click();
  await button('查看扫描结果').click();
  await expect(recovery.getByText(/签名候选：51/)).toBeVisible();
  await recovery.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(recovery.getByText(/第 2 页/)).toBeVisible();
  await expect(recovery.locator('tbody tr')).toHaveCount(1);
  const deleteScan = page.getByRole('dialog', { name: '删除扫描' });
  await button('删除扫描').click();
  await expect(deleteScan).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button('删除扫描')).toBeFocused();
  assert.equal((await requests(app)).filter((r) => r.operation === 'recovery.delete').length, 0);
  await button('删除扫描').click();
  await deleteScan.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(recovery.getByText('当前会话没有扫描记录。')).toBeVisible();
  await page.screenshot({ path: join(f.root, '04-recovery-history.png') });

  assert.equal(await sha256(f.image), imageHash);
  assert.equal(await sha256(f.scanImage), scanHash);
  assert.deepEqual(pageErrors, []);
  console.log(
    'Production Electron: CSV, delete, pause/resume, recovery history, RAW, late reply; 0 pageErrors',
  );
} catch (error) {
  await page.screenshot({ path: join(f.root, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await app.close();
}
