import { openDockTab, openInspectorTab } from './workbench-navigation';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type { AppRequest, CaseRecord, EvidenceRecord, FilePage } from '@contracts';
import { hold, observeReportIpc, release, waitHeld } from '../tests/report-ipc-timing';
import { sha256, sourceHashes } from './lc08-lc12-fixtures';
import { asciiMarker, makeE2Fixtures, utf16Marker } from './lc08-lc12-e2-fixtures';

assert(process.env.MAILUO_LC_CLI, 'Set MAILUO_LC_CLI');
const f = await makeE2Fixtures('desktop');
console.log(f.root);
const before = await sourceHashes(f.sources);
const env = { ...process.env, MAILUO_DATA_ROOT: f.workspace } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [resolve('.'), `--user-data-dir=${join(f.root, 'profile')}`],
  env,
});
const page = await app.firstWindow();
page.setDefaultTimeout(20_000);
// Set the actual BrowserWindow content size, not a simulated renderer viewport.
await app.evaluate(({ BrowserWindow }) => {
  const window = BrowserWindow.getAllWindows()[0];
  window.setContentSize(1440, 1000);
});
const pageErrors: string[] = [];
const screenshots: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));

const button = (name: string) => page.getByRole('button', { name, exact: true });
const tab = (name: string) => page.locator('.ui-tab').filter({ hasText: new RegExp(`^${name}$`) });
const cell = (name: string) => page.getByRole('cell', { name, exact: true });
async function call<T>(request: AppRequest) {
  const response = await page.evaluate((body) => window.mailuo!.invoke(body), request);
  assert(response.ok, response.ok ? '' : JSON.stringify(response.error));
  return response.data as T;
}
async function screenshot(name: string) {
  screenshots.push(name);
  await page.screenshot({ path: join(f.root, name) });
}

try {
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'E2 · 合成检材',
  });
  const [ext, ntfs] = await Promise.all(
    [f.ext4, f.ntfs].map((path) =>
      call<EvidenceRecord>({ operation: 'evidence.addNative', caseId, path }),
    ),
  );
  const rootVolume = async (evidenceId: string) =>
    (
      await call<FilePage>({
        operation: 'files.list',
        evidenceId,
        path: '',
        page: 0,
        pageSize: 100,
      })
    ).items.find((r) => r.kind === 'directory')!;
  const extVolume = await rootVolume(ext.id);
  const ntfsVolume = await rootVolume(ntfs.id);
  // The following UI scenario is fully against production IPC; only delay completed replies and choose a fixture output path.
  await observeReportIpc(app);
  await page.reload();
  await button('检材分析').click();
  console.log('检材分析已打开');
  await button(basename(f.ext4)).click();
  await cell(extVolume.name).click();
  await cell('sample').click();
  await openDockTab(page, '递归平铺');
  const flat = page.getByRole('region', { name: '递归平铺浏览' });
  await expect(flat.getByText(/第 1 页 · 4 条/)).toBeVisible();
  await expect(flat.locator('option').filter({ hasText: '.png · 1' })).toHaveCount(1);
  await flat.getByLabel('扩展名').selectOption('png');
  await expect(flat.getByText(/第 1 页 · 1 条/)).toBeVisible();
  await expect(flat.getByRole('button', { name: 'inner/deep/pixel.png' })).toBeVisible();
  await flat.getByLabel('关键词').fill('does-not-exist');
  await flat.getByRole('button', { name: '筛选', exact: true }).click();
  await expect(flat.getByText('当前筛选无匹配文件。')).toBeVisible();
  console.log('筛选结果：无匹配');
  await flat.getByLabel('关键词').fill('');
  await flat.getByLabel('扩展名').selectOption({ label: '全部 · 4' });
  await flat.getByRole('button', { name: '筛选', exact: true }).press('Enter');
  await expect(flat.getByText(/第 1 页 · 4 条/)).toBeVisible();
  console.log('筛选结果：已恢复全部');
  await flat.getByRole('button', { name: 'a.txt', exact: true }).click();
  await button('所选节点祖先链').click();
  await expect(flat.getByRole('alert')).toContainText('CASE_NOT_OPEN');
  await flat.getByRole('button', { name: '打开原生案件', exact: true }).click();

  // Opening the native case resets file navigation without replacing the dock tab.
  await expect(tab('递归平铺')).toHaveAttribute('aria-selected', 'true');
  await cell(extVolume.name).click();
  await cell('sample').click();
  await expect(flat.getByText(/第 1 页 · 4 条/)).toBeVisible();
  await button('目录子项与空目录').click();
  await expect(flat.locator('li').filter({ hasText: 'empty' })).toContainText('0 个子项');
  await expect(flat.locator('li').filter({ hasText: 'empty' })).toContainText('无文件');
  await expect(flat.locator('li').filter({ hasText: 'inner' })).toContainText('3 个子项');
  await flat.getByRole('button', { name: 'a.txt', exact: true }).click();
  await button('所选节点祖先链').click();
  const trail = flat.getByRole('navigation', { name: '定位祖先链' });
  await expect(trail.getByRole('button', { name: 'sample', exact: true })).toBeVisible();
  await screenshot('01-recursive-browse.png');
  await flat.getByLabel('相对路径').fill('sample/inner/deep/pixel.png');
  await button('定位路径').click();
  await expect(trail.getByRole('button', { name: 'deep', exact: true })).toBeVisible();
  await button('跳转到节点').click();
  await expect(page.locator('.preview-title-row strong')).toHaveText('pixel.png');
  await openInspectorTab(page, '类型识别');
  await button('运行 Magika').click();
  const identity = page.getByRole('region', { name: '内容类型识别' });
  await expect(identity.getByText('image/png', { exact: true })).toBeVisible();
  await expect(identity.getByText('Magika 模型推断')).toBeVisible();
  await screenshot('02-magika.png');

  // Delay a real CLI reply until selection changes; no old Magika result may render.
  await hold(app, 'files.identify');
  await button('运行 Magika').click();
  await waitHeld(app);
  await button('上级目录').click();
  await expect(flat.getByRole('button', { name: 'data.json', exact: true })).toBeVisible();
  await flat.getByRole('button', { name: 'data.json', exact: true }).click();
  await expect(page.locator('.preview-title-row strong')).toHaveText('data.json');
  await openInspectorTab(page, '类型识别');
  await release(app);
  await expect(identity.getByText('image/png', { exact: true })).toHaveCount(0);
  await button('运行 Magika').click();
  await expect(identity.getByText('application/json', { exact: true })).toBeVisible();

  await button('上级目录').click();
  await flat.getByRole('button', { name: 'a.txt', exact: true }).click();
  await expect(page.locator('.preview-title-row strong')).toHaveText('a.txt');
  await openInspectorTab(page, '字符串');
  const strings = page.getByRole('region', { name: '可打印字符串' });
  await button('提取字符串').click();
  await expect(strings.getByRole('row').filter({ hasText: asciiMarker })).toContainText('6');
  await flat.getByRole('button', { name: 'inner/wide.bin', exact: true }).click();
  await expect(page.locator('.preview-title-row strong')).toHaveText('wide.bin');
  await openInspectorTab(page, '字符串');
  await strings.getByLabel('编码').selectOption('utf-16le');
  await button('提取字符串').click();
  await expect(strings.getByRole('row').filter({ hasText: utf16Marker })).toContainText('8');
  await screenshot('03-strings.png');

  await hold(app, 'files.strings');
  await button('提取字符串').click();
  await waitHeld(app);
  await button(basename(f.ntfs)).click();
  await release(app);
  await expect(page.getByText(utf16Marker, { exact: true })).toHaveCount(0);
  await cell(ntfsVolume.name).click();
  await openDockTab(page, 'NTFS 时间线');
  const timeline = page.getByRole('region', { name: 'NTFS 时间线' });
  await timeline.getByRole('button', { name: '建立时间线', exact: true }).click();
  const stats = timeline.getByRole('region', { name: '时间线统计' });
  const span = stats.getByText(/源时间跨度：.*Z → .*Z/);
  await expect(span).toBeVisible({
    timeout: 30_000,
  });
  const rawSpan = (await span.getAttribute('title'))?.replace('Unix 秒：', '');
  assert.match(rawSpan ?? '', /^-?\d+ → -?\d+$/);
  await expect(stats.getByText(/\d+ 条事件 · \d+ 类/)).toBeVisible();
  await stats.getByRole('button', { name: '展开日桶分布' }).click();
  await expect(stats.getByText('源时间原值（Unix 秒）：' + rawSpan, { exact: true })).toBeVisible();
  await expect(stats.getByLabel('原生事件类型（全部时间线）')).toContainText(/文件 · [1-9]/);
  await expect(stats.getByLabel('桶与事件数')).toContainText(/\d{4}-\d{2}-\d{2}/);
  await timeline.getByLabel('事件类型', { exact: true }).selectOption('usn');
  await button('应用筛选').click();
  await expect(stats.getByText('本组无匹配时间桶。')).toBeVisible();
  await timeline.getByLabel('事件类型', { exact: true }).selectOption('file');
  await button('应用筛选').click();
  await expect(stats.getByLabel('桶与事件数')).toContainText(/\d{4}-\d{2}-\d{2}/);
  await screenshot('04-timeline.png');

  await openDockTab(page, '递归平铺');
  const destination = join(f.output, 'timeline.body');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = (async () => ({
      canceled: false,
      filePath,
    })) as typeof dialog.showSaveDialog;
  }, destination);
  await button('导出 mactime bodyfile').click();
  await expect(flat.getByText(/SHA-256 [a-f0-9]{64}/)).toBeVisible();
  const digest = await sha256(destination);
  const body = await readFile(destination);
  const lines = body.toString('utf8').trimEnd().split('\n').length;
  await expect(flat.getByText(`SHA-256 ${digest}`)).toBeVisible();
  const receipt = flat.locator('p').filter({ hasText: `已导出 ${body.length} 字节` });
  await expect(receipt).toContainText(`· ${lines} 行`);
  await expect(receipt).toContainText(destination);
  await screenshot('05-mactime-receipt.png');
  const after = await sourceHashes(f.sources);
  assert.deepEqual(after, before);
  assert.deepEqual(pageErrors, []);
  await writeFile(
    join(f.root, 'result.json'),
    JSON.stringify(
      {
        passed: true,
        pageErrors,
        screenshots,
        export: { destination, lines, bytes: body.length, sha256: digest },
        sourceHashes: after,
        lateReplies: ['files.identify / switch file', 'files.strings / switch evidence'],
      },
      null,
      2,
    ),
  );
  console.log(
    'Production Electron: all E2 tools, verified export, two delayed replies; 0 pageErrors',
  );
} catch (error) {
  await page.screenshot({ path: join(f.root, 'failure.png'), timeout: 5000 }).catch(() => {});
  throw error;
} finally {
  await release(app).catch(() => {});
  await app.close();
}
