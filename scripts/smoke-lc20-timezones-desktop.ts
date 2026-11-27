import { chooseEvidenceEntry, openInspectorTab } from './workbench-navigation';
/** Production Electron + fixed CLI. Only the OS picker and reply timing are controlled. */
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { observeReportIpc, hold, waitHeld, release } from '../tests/report-ipc-timing';
import { makeTimezoneFixtures, timezoneFixtureFraction } from './lc20-timezone-fixtures';

assert(process.env.MAILUO_LC_CLI, 'Set MAILUO_LC_CLI to the fixed LovelyCarve CLI');
const f = await makeTimezoneFixtures('desktop');
console.log(f.root);
const env = { ...process.env, TZ: 'Pacific/Honolulu', MAILUO_DATA_ROOT: f.workspace } as Record<
  string,
  string
>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [resolve('.'), `--user-data-dir=${join(f.root, 'profile')}`],
  env,
});
const page = await app.firstWindow();
page.setDefaultTimeout(12_000);
const pageErrors: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
const cell = (name: string) => page.locator('.files-page').getByRole('cell', { name, exact: true });
const panel = page.getByRole('region', { name: '原生检材显示时区' });
const summary = page.getByRole('button', { name: /^显示时区：/ });
const inspector = page.locator('.inspector-pane');
const input = panel.getByLabel('时区或策略', { exact: true });
const scope = panel.getByLabel('作用域', { exact: true });
const save = panel.getByRole('button', { name: '保存时区', exact: true });
const original = `2024-01-01T00:00:00.${timezoneFixtureFraction}+00:00`;

async function openFixtureDirectory() {
  // Logical sources can be listed either directly or under a native volume node.
  await cell('winter.txt').or(cell('文件夹').first()).first().waitFor();
  if (!(await cell('winter.txt').isVisible())) await cell('文件夹').first().click();
  await cell('winter.txt').waitFor();
}

async function apply(zone: string, kind = 'session') {
  if (!(await panel.isVisible())) await summary.click();
  await scope.selectOption(kind);
  await input.fill(zone);
  await save.click();
}

async function listTime(name: string, time: string) {
  const updated = page
    .locator('.files-page tr')
    .filter({ has: page.getByRole('cell', { name, exact: true }) })
    .locator('.file-modified-time');
  await updated.filter({ hasText: time }).waitFor();
  return updated;
}

try {
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await app.evaluate(({ dialog }, evidencePath) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [evidencePath],
    })) as typeof dialog.showOpenDialog;
  }, f.detected);
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('LC20 显示时区 · 合成检材');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await chooseEvidenceEntry(page, '打开原生检材');
  await page.getByRole('button', { name: '登记检材', exact: true }).click();
  await openFixtureDirectory();
  await summary.filter({ hasText: '原始 TZif' }).waitFor();
  await summary.focus();
  await page.keyboard.press('Enter');
  await panel.waitFor({ state: 'visible' });
  await panel.getByText('自动检测依据', { exact: true }).click();
  await panel.getByText('· root/etc/localtime', { exact: true }).last().waitFor();
  await panel.screenshot({ path: join(f.root, 'timezone-panel.png') });
  await panel.getByText('自动检测依据', { exact: true }).click();
  await cell('winter.txt').click();
  await openInspectorTab(page, '属性与时间');

  for (const [zone, display] of [
    ['Asia/Shanghai', `2024-01-01T08:00:00.${timezoneFixtureFraction}+08:00`],
    ['+05:45', `2024-01-01T05:45:00.${timezoneFixtureFraction}+05:45`],
    ['UTC', original],
  ]) {
    await apply(zone);
    await page.keyboard.press('Escape');
    const time = await listTime('winter.txt', display);
    const tip = await time.getAttribute('title');
    assert(tip);
    assert(tip.includes(`显示修改时间：${display}`));
    assert(tip.includes(`源修改时间（原始值）：${original}`));
    assert(tip.includes(`${zone} · 会话设置`));
    const props = inspector.locator('.ui-kv');
    await props.getByText(display, { exact: true }).first().waitFor();
    assert.match(
      await props.innerText(),
      new RegExp(`源修改时间（原始值）\\s*${original.replace('.', '\\.').replace('+', '\\+')}`),
    );
    await openInspectorTab(page, '文本');
    const provenance = inspector.locator('.preview-meta-bar');
    await provenance.locator(':scope > summary').click();
    await provenance
      .getByLabel('文件时间溯源')
      .getByText(display, { exact: true })
      .first()
      .waitFor();
    await openInspectorTab(page, '属性与时间');
    if (zone === '+05:45')
      await inspector.screenshot({ path: join(f.root, 'timestamp-provenance.png') });
  }
  await apply('Mars/Olympus');
  await panel
    .getByRole('alert')
    .getByText(/无效时区.*Mars\/Olympus/)
    .waitFor();
  await listTime('winter.txt', original);
  await page.keyboard.press('Escape');
  await cell('summer.txt').click();
  await inspector
    .locator('.preview-title-row strong')
    .getByText('summer.txt', { exact: true })
    .waitFor();
  await apply('auto');
  await listTime('winter.txt', `2023-12-31T19:00:00.${timezoneFixtureFraction}-05:00`);

  await apply('Asia/Shanghai', 'image');
  await panel
    .getByRole('alert')
    .getByText(/请先打开此检材的原生案件/)
    .waitFor();
  await panel.getByRole('button', { name: '打开原生案件', exact: true }).click();
  await cell('linux-tzif').waitFor();
  await page.keyboard.press('Escape');
  await openFixtureDirectory();
  await apply('Asia/Shanghai', 'image');
  await listTime('winter.txt', `2024-01-01T08:00:00.${timezoneFixtureFraction}+08:00`);
  await summary.filter({ hasText: /Asia\/Shanghai · 检材设置/ }).waitFor();

  await observeReportIpc(app);
  await hold(app, 'timezones.set');
  await apply('+05:45');
  await waitHeld(app);
  await page.getByRole('button', { name: '释放会话', exact: true }).click();
  await page
    .getByText(/原生会话已释放/)
    .first()
    .waitFor();
  await release(app);
  assert.equal(await panel.count(), 0);
  await page.getByRole('button', { name: '重新打开', exact: true }).click();
  await openFixtureDirectory();
  await summary.filter({ hasText: /Asia\/Shanghai · 检材设置/ }).waitFor();
  await listTime('winter.txt', `2024-01-01T08:00:00.${timezoneFixtureFraction}+08:00`);

  // A held GET from this generation must not reopen or update a released panel.
  await hold(app, 'timezones.get');
  await page.getByRole('button', { name: '重新打开', exact: true }).click();
  await waitHeld(app);
  await page.getByRole('button', { name: '释放会话', exact: true }).click();
  await page
    .getByText(/原生会话已释放/)
    .first()
    .waitFor();
  await release(app);
  assert.equal(await panel.count(), 0);

  assert.deepEqual(pageErrors, []);
  const result = {
    passed: true,
    platform: process.platform,
    pageErrors,
    checks: [
      'keyboard entry and raw TZif candidate',
      'Shanghai / +05:45 / UTC without host TZ',
      'list, tooltip, inspector properties and expanded provenance',
      'invalid zone preserves active view',
      'image preference persists after close/reopen',
      'late get/set replies discarded after session release',
    ],
  };
  await writeFile(join(f.root, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} catch (error) {
  await page.screenshot({ path: join(f.root, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await app.close();
}
