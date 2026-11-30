/** Production Electron 45 and preload, isolated synthetic evidence. Run after pnpm build. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { _electron as electron, expect } from 'playwright/test';
import type { AcquisitionRecord, AppRequest, InvestigationDocument } from '@contracts';
import { syntheticReport } from '../tests/report-fixture';
import { chooseEvidenceEntry } from './workbench-navigation';

const root = await mkdtemp(join(tmpdir(), 'mailuo-ex03-desktop-'));
const source = join(root, 'evidence'),
  inbox = join(root, 'inbox'),
  output = join(root, 'output');
await Promise.all([source, inbox, output].map((p) => mkdir(p)));
const filename = 'EX03-只读线索.txt',
  evidenceFile = join(source, filename);
const proof = 'EX03-SYNTHETIC-ONLY';
const wiFile = join(inbox, 'report-source.json');
await writeFile(evidenceFile, proof);
await writeFile(wiFile, JSON.stringify(syntheticReport()));
const hash = async (path: string) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
const before = await Promise.all([evidenceFile, wiFile].map(hash));
const env = { ...process.env, MAILUO_DATA_ROOT: join(root, 'workspace') } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const launch = () =>
  electron.launch({ args: [resolve('.'), '--user-data-dir=' + join(root, 'profile')], env });
let app = await launch();
let page = await app.firstWindow();
const errors: string[] = [];
const widths: { label: string; overflow: number }[] = [];
const watchErrors = () => page.on('pageerror', (error) => errors.push(error.message));
watchErrors();
const size = async (width: number, height: number) => {
  await page.setViewportSize({ width, height });
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
};
const overflow = async (label: string) => {
  const value = await page.evaluate(() => {
    const nodes = [
      document.documentElement,
      ...document.querySelectorAll<HTMLElement>(
        '.main-shell, .investigation-page, .investigation-content, .investigation-page .ui-tabs',
      ),
    ];
    return Math.max(0, ...nodes.map((x) => x.scrollWidth - x.clientWidth));
  });
  widths.push({ label, overflow: value });
  assert.equal(value, 0, label + ' horizontal overflow');
};
const nav = (label: string) =>
  page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name: label, exact: true })
    .click();
const tab = (label: string) => page.getByRole('tab', { name: new RegExp('^' + label) }).click();
async function call<T>(request: AppRequest): Promise<T> {
  const response = await page.evaluate((payload) => window.mailuo!.invoke(payload), request);
  if (!response.ok) throw new Error(JSON.stringify(response.error));
  return response.data as T;
}
const pick = (path: string) =>
  app.evaluate(({ dialog }, target) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [target],
    })) as typeof dialog.showOpenDialog;
  }, path);
const electronVersion = await app.evaluate(() => process.versions.electron);
assert.match(electronVersion, /^45\./);
try {
  await size(1360, 900);
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('EX03 调查报告合成验收');
  await page.getByRole('dialog').getByRole('button', { name: '创建案件', exact: true }).click();
  const {
    cases: [{ id: caseId }],
  } = await call<{ cases: { id: string }[] }>({ operation: 'workspace.get' });
  await nav('检材分析');
  await pick(source);
  await chooseEvidenceEntry(page, '登记文件夹');
  await page.getByRole('button', { name: '登记检材', exact: true }).click();
  await page.getByRole('cell', { name: filename, exact: true }).click();
  await expect(page.locator('.preview-panel')).toContainText(proof);
  await page.getByRole('button', { name: '加入调查篮', exact: true }).click();
  await expect(page.getByRole('button', { name: '已加入调查篮', exact: true })).toBeVisible();

  await nav('现场采集');
  const wi = await call<AcquisitionRecord>({
    operation: 'acquisition.import',
    caseId,
    path: wiFile,
  });
  await page.reload();
  await nav('现场采集');
  await page.locator('.report-card').click();
  await page
    .locator('.report-sections')
    .getByRole('button', { name: /^进程 ·/ })
    .click();
  await page.locator('.report-table [data-original-index="1"]').click();
  await page
    .getByRole('region', { name: '报告条目详情' })
    .getByRole('button', { name: '加入调查篮', exact: true })
    .click();
  await expect(page.getByRole('button', { name: '已加入调查篮', exact: true })).toBeVisible();

  await nav('调查与报告');
  await expect(page.getByRole('table')).toContainText(filename);
  await expect(page.getByRole('table')).toContainText('合成进程-1');
  await tab('标签管理');
  await page.getByRole('button', { name: '新建标签' }).click();
  await page.getByLabel('标签名称').fill('复核取证线索');
  await page.getByLabel('分类').selectOption('verify');
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('heading', { name: /复核取证线索/ })).toBeVisible();
  await tab('调查笔记');
  await page.getByRole('button', { name: '撰写笔记', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('标题', { exact: true }).fill('证据来源核对');
  await dialog
    .getByLabel('Markdown 正文')
    .fill('## 观察\n检材与 WI 两条出处。\n<script>evil()</script>');
  await dialog.getByRole('checkbox', { name: new RegExp(filename) }).check();
  await dialog.getByRole('checkbox', { name: /合成进程-1/ }).check();
  await dialog.getByRole('checkbox', { name: '复核取证线索' }).check();
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('heading', { name: '证据来源核对' })).toBeVisible();
  await overflow('dark-wide-notes');
  await page.screenshot({ path: join(root, 'dark-notes.png') });
  await page.getByRole('button', { name: filename, exact: true }).click();
  await expect(page.locator('.preview-panel')).toContainText(proof);

  await nav('调查与报告');
  await expect(page.getByRole('tab', { name: /^调查笔记/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('button', { name: '合成进程-1', exact: true }).click();
  await expect(page.getByRole('heading', { name: '条目详情 · 原始行号 2' })).toBeVisible();
  await expect(page.getByRole('region', { name: '报告条目详情' })).toContainText('合成进程-1');
  await nav('调查与报告');

  await tab('报告生成与历史');
  await pick(output);
  await page.getByRole('button', { name: '选择目录', exact: true }).click();
  await page.getByRole('button', { name: '导出报告', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: /已生成 3 份报告/ })).toBeVisible();
  const doc = await call<InvestigationDocument>({ operation: 'investigation.get', caseId });
  const receipt = doc.reports[0];
  assert.equal(receipt.files.length, 3);
  const manifest = await readFile(join(receipt.directory, receipt.manifest.name), 'utf8');
  assert.equal(manifest, receipt.files.map((f) => `${f.sha256}  ${f.name}\n`).join(''));
  for (const f of [...receipt.files, receipt.manifest]) {
    assert.equal(String((await readFile(join(receipt.directory, f.name))).length), f.bytes);
    assert.equal(await hash(join(receipt.directory, f.name)), f.sha256);
  }
  const contents = JSON.parse(await readFile(join(receipt.directory, 'report.json'), 'utf8'));
  assert.equal(contents.references.length, 2);
  assert.equal(
    contents.references.find((e: { target: { kind: string } }) => e.target.kind === 'wi-record')
      .target.reportId,
    wi.id,
  );
  const htmlPath = join(receipt.directory, 'report.html');
  const opened = app.waitForEvent('window');
  await app.evaluate(({ BrowserWindow }, url) => {
    const report = new BrowserWindow({
      width: 1000,
      height: 800,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    void report.loadURL(url);
  }, pathToFileURL(htmlPath).href);
  const htmlWindow = await opened;
  htmlWindow.on('pageerror', (error) => errors.push(error.message));
  await expect(htmlWindow.getByRole('heading', { name: '完整案件调查报告' })).toBeVisible();
  await htmlWindow.getByRole('link', { name: filename, exact: true }).click();
  await expect.poll(() => new URL(htmlWindow.url()).hash).toBe('#ref-' + doc.items[0].id);
  assert.equal(await htmlWindow.locator('script').count(), 0);
  assert.equal(await htmlWindow.locator('a:not([href^="#"])').count(), 0);
  await htmlWindow.screenshot({ path: join(root, 'offline-report.png') });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((win) => win.webContents.getURL().includes('report.html'))
      ?.close(),
  );

  await size(960, 780);
  await overflow('dark-desktop-minimum-report');
  await size(680, 780);
  await overflow('dark-narrow-report');
  await page.getByRole('button', { name: '切换主题' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await overflow('light-narrow-report');
  await page.screenshot({ path: join(root, 'light-narrow-report.png') });
  const locator = contents.references.find(
    (item: { id: string }) => item.id === doc.items[0].id,
  ).citation;
  await page.getByLabel('从离线报告回跳').fill(locator);
  await page.getByRole('button', { name: '定位原记录', exact: true }).click();
  await expect(page.locator('.preview-panel')).toContainText(proof);
  await nav('调查与报告');
  await app.close();

  app = await launch();
  page = await app.firstWindow();
  watchErrors();
  await nav('调查与报告');
  await expect(page.getByRole('tab', { name: '报告生成与历史' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByLabel('导出批次').selectOption(receipt.id);
  await expect(page.getByLabel('报告回执')).toContainText(receipt.manifest.sha256);
  await page.getByLabel('报告回执').getByRole('button', { name: filename, exact: true }).click();
  await expect(page.locator('.preview-panel')).toContainText(proof);
  await nav('调查与报告');
  await tab('调查笔记');
  await expect(page.getByRole('heading', { name: '证据来源核对' })).toBeVisible();
  assert.deepEqual(await Promise.all([evidenceFile, wiFile].map(hash)), before);
  assert.deepEqual(errors, []);
  const result = {
    electronVersion,
    pageErrors: errors,
    widths,
    evidenceAndImportedReportUnchanged: true,
    reportFiles: receipt.files,
    directory: root,
  };
  await writeFile(join(root, 'receipt.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  await app.close().catch(() => {});
  console.log('EX03 synthetic desktop artifacts:', root);
}
