import { makeU1Image } from './ui-ext4-fixtures';
import { openInspectorTab } from './workbench-navigation';
/** Production Electron + WSLg: exercise dialog behavior and capture the U1 CDP audit. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { _electron as electron, expect } from 'playwright/test';
import type { AppRequest } from '@contracts';
import { hold, observeReportIpc, release, requests, waitHeld } from '../tests/report-ipc-timing';

assert(process.env.MAILUO_LC_CLI, 'Set MAILUO_LC_CLI to the fixed CLI');
await mkdir('.work', { recursive: true });
const output = await mkdtemp(resolve('.work/ui-u1-desktop-'));
const scratch = join(output, 'scratch');
const source = join(scratch, 'fixture');
const image = join(scratch, 'fixture.ext4');
await makeU1Image(image, source);

const env = { ...process.env, MAILUO_DATA_ROOT: join(scratch, 'workspace') } as Record<
  string,
  string
>;
delete env.MAILUO_DEV_URL;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [
    resolve('.'),
    `--user-data-dir=${join(scratch, 'profile')}`,
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=9222',
  ],
  env,
});
console.log('U1 artifacts:', output);
const page = await app.firstWindow();
page.setDefaultTimeout(12_000);
await app.evaluate(({ BrowserWindow }) => {
  BrowserWindow.getAllWindows()[0].setContentSize(1440, 900);
});
const pageErrors: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
const button = (name: string) => page.getByRole('button', { name, exact: true });
const heading = (name: string) => page.getByRole('heading', { name, exact: true });
const relevant = new Set([
  'low-contrast',
  'skipped-heading',
  'tiny-text',
  'side-tab',
  'script-error',
  'nested-cards',
]);
const counts: Record<string, Record<string, number>> = {};

async function audit(view: string, theme: string) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const name = `${view}-${theme}`;
  await page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' });
  const { stdout } = await promisify(execFile)(
    resolve(process.env.MAILUO_UI_DETECTOR ?? '.github/skills/impeccable/scripts/impeccable'),
    ['detect', '--cdp', '9222', '--json'],
  ).catch((error) => {
    // The detector exits 2 when it finds warnings; retain all evidence for the matrix.
    if (error.code !== 2 || !error.stdout) throw error;
    return { stdout: String(error.stdout) };
  });
  await writeFile(join(output, name + '.json'), stdout);
  const findings = JSON.parse(stdout) as { antipattern: string }[];
  counts[name] = {};
  for (const { antipattern } of findings) {
    counts[name][antipattern] = (counts[name][antipattern] ?? 0) + 1;
  }
}
async function theme(value: 'dark' | 'light') {
  const current = await page.evaluate(() => document.documentElement.dataset.theme ?? 'dark');
  if (current !== value) await button('切换主题').click();
}
async function call(request: AppRequest) {
  const response = await page.evaluate((body) => window.mailuo!.invoke(body), request);
  assert(response.ok, JSON.stringify(response));
  return response.data;
}

try {
  await observeReportIpc(app, ['cases.create', 'evidence.addDirectory']);
  await expect(heading('未打开案件')).toBeVisible();
  await audit('empty', 'dark');
  await theme('light');
  await audit('empty', 'light');
  const launcher = button('创建案件');
  await launcher.click();
  const create = page.getByRole('dialog', { name: '创建案件' });
  await expect(create.getByLabel('案件名称')).toBeFocused();
  await page.screenshot({ path: join(output, 'create-dialog-light.png') });
  await create.getByLabel('案件名称').fill('U1 合成案件');
  // Tab and Shift+Tab cannot reach the page behind the modal.
  for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    assert(
      await page.evaluate(
        () =>
          document.querySelector('dialog:modal')?.contains(document.activeElement) ||
          document.activeElement === document.body,
      ),
    );
  }
  await page.keyboard.press('Escape');
  await expect(create).toBeHidden();
  await expect(launcher).toBeFocused();
  await launcher.click();
  await page.mouse.click(40, 70);
  await expect(create).toBeHidden();
  await expect(launcher).toBeFocused();
  assert.equal((await requests(app)).filter((r) => r.operation === 'cases.create').length, 0);
  await launcher.click();
  await create.getByLabel('案件名称').fill('U1 合成案件');
  await create.getByRole('button', { name: '创建案件', exact: true }).click();
  await expect(heading('U1 合成案件')).toBeVisible();
  const data = (await call({ operation: 'workspace.get', includeStatic: false })) as {
    cases: { id: string }[];
  };
  await call({ operation: 'evidence.addDirectory', caseId: data.cases[0].id, path: source });
  await call({ operation: 'evidence.addNative', caseId: data.cases[0].id, path: image });
  await page.reload();
  await expect(heading('U1 合成案件')).toBeVisible();
  for (const mode of ['dark', 'light'] as const) {
    await theme(mode);
    await audit('overview', mode);
  }

  await button('检材分析').click();
  await button('fixture.ext4').click();
  await page.getByRole('cell', { name: '分区0', exact: true }).click();
  const row = page.locator('.file-table-wrap tbody tr').filter({ hasText: 'sample.txt' });
  await expect(row).toBeVisible();
  await row.click();
  await openInspectorTab(page, '属性与时间');
  await expect(page.locator('.preview-meta-bar')).toHaveCount(0);
  for (const mode of ['dark', 'light'] as const) {
    await theme(mode);
    await audit('evidence', mode);
    await row.click({ button: 'right' });
    const menu = page.locator('.ui-menu-popover:popover-open');
    await expect(menu).toHaveCSS('opacity', '1');
    await audit('evidence-menu', mode);
    await page.keyboard.press('Escape');
    await expect(page.locator('.ui-menu-popover:popover-open')).toBeHidden();
  }
  const add = button('添加检材');
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = (async () => ({
      canceled: true,
      filePaths: [],
    })) as typeof dialog.showOpenDialog;
  });
  await add.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(button('打开原生检材')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button('登记文件夹')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: '登记文件夹检材' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(add).toBeFocused();
  assert.equal(
    (await requests(app)).filter((r) => r.operation === 'evidence.addDirectory').length,
    1,
  );

  await button('现场采集').click();
  await expect(heading('现场采集')).toBeVisible();
  const collector = page.getByRole('region', { name: '本机现场采集' });
  const collectDetails = page.getByText('查看本机现场采集', { exact: true });
  await expect(heading('已导入报告 0')).toBeVisible();
  const collect = expect(collector.getByRole('button', { name: '开始本机采集' }));
  if (process.platform === 'win32') {
    await expect(collectDetails).toHaveCount(0);
    await expect(collector).toBeVisible();
    await collect.toBeEnabled();
  } else {
    await expect(collector).toBeHidden();
    await collectDetails.click();
    await collect.toBeDisabled();
    await collectDetails.click();
    await expect(collector).toBeHidden();
  }
  for (const mode of ['dark', 'light'] as const) {
    await theme(mode);
    await audit('acquisition', mode);
  }
  const taskToggle = button('任务中心');
  await taskToggle.click();
  const drawer = page.getByRole('region', { name: '任务中心' });
  await expect(drawer).toBeVisible();
  // An active native modal owns Escape and backdrop input; the background drawer stays open.
  await button('创建案件').click();
  const createWithTasks = page.getByRole('dialog', { name: '创建案件' });
  await expect(createWithTasks).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(createWithTasks).toBeHidden();
  await expect(drawer).toBeVisible();

  const importButton = button('导入采集报告');
  await importButton.click();
  const report = page.getByRole('dialog', { name: '导入 ScanReport' });
  await report.getByLabel('报告绝对路径').fill(join(scratch, 'absent.json'));
  await hold(app, 'acquisition.import');
  await report.getByRole('button', { name: '导入报告', exact: true }).click();
  await waitHeld(app);
  await page.keyboard.press('Escape');
  await page.mouse.click(40, 70);
  await expect(report).toBeVisible();
  await expect(report.getByRole('button', { name: '取消' })).toBeDisabled();
  await release(app);
  await expect(report.getByRole('alert')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(report).toBeHidden();
  // The import trigger was an outside click before the asynchronous picker/dialog opened.
  await expect(drawer).toBeHidden();
  await expect(importButton).toBeFocused();
  await taskToggle.click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(taskToggle).toBeFocused();

  await button('能力矩阵与引擎状态').click();
  await expect(heading('引擎运行环境')).toBeVisible();
  await expect(page.getByText(new RegExp(`${process.platform} / Node v?\\d+`))).toBeVisible();
  for (const mode of ['dark', 'light'] as const) {
    await theme(mode);
    await audit('about', mode);
  }
  const help = button('快捷键与概念速查');
  await help.click();
  const reference = page.getByRole('dialog', { name: '快捷键与概念速查' });
  for (const text of ['Ctrl+K', 'Ctrl+J', 'Backspace', 'Shift+F10', '工作区案件', '原生分析库'])
    await expect(reference.getByText(text, { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(reference).toBeHidden();
  await expect(help).toBeFocused();
  assert.equal(
    (await requests(app)).filter((r) => r.operation === 'acquisition.collect').length,
    0,
  );
  assert.deepEqual(pageErrors, []);
  assert(
    Object.entries(counts).every(([view, findings]) =>
      Object.keys(findings).every(
        (key) => !relevant.has(key) || (key === 'nested-cards' && !/^(overview|about)-/.test(view)),
      ),
    ),
    JSON.stringify(counts),
  );
} finally {
  await writeFile(join(output, 'result.json'), JSON.stringify({ counts, pageErrors }, null, 2));
  await app.close();
  await rm(scratch, { recursive: true, force: true });
}
