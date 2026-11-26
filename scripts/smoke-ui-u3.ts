import { openDockTab } from './workbench-navigation';
/** Production Electron on WSLg. Registers only synthetic files in an isolated workspace. */
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, truncate, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { _electron as electron, expect, type Locator } from 'playwright/test';
import type { AppRequest, CaseRecord } from '@contracts';

assert(process.env.MAILUO_LC_CLI, 'Set MAILUO_LC_CLI to the fixed Linux CLI');
await mkdir('.work', { recursive: true });
const output = await mkdtemp(resolve('.work/ui-u3-desktop-'));
console.log('U3 artifacts:', output);
const scratch = join(output, 'scratch');
const tree = join(scratch, 'tree');
await mkdir(tree, { recursive: true });
for (let index = 0; index < 32; index++) {
  await writeFile(
    join(tree, `entry-${String(index).padStart(2, '0')}.txt`),
    'Synthetic U3 evidence\n',
  );
}
const image = join(scratch, 'dense.ext4');
await writeFile(image, '');
await truncate(image, 8 * 1024 * 1024);
execFileSync('mkfs.ext4', ['-q', '-F', '-d', tree, image]);
const ntfs = join(scratch, 'timeline.ntfs');
await cp('third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1', ntfs);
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
const page = await app.firstWindow();
page.setDefaultTimeout(15_000);
const pageErrors: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
const button = (name: string) => page.getByRole('button', { name, exact: true });
const table = page.locator('.file-table-wrap');
const cell = (name: string) => table.getByRole('cell', { name, exact: true });
const drawer = page.getByRole('region', { name: '任务中心' });
const dock = page.getByRole('region', { name: '检材工具面板' });
const measures: Record<string, unknown> = {};
const audits: Record<string, Record<string, number>> = {};
let passed = false;

async function call<T = unknown>(request: AppRequest) {
  const response = await page.evaluate((body) => window.mailuo!.invoke(body), request);
  assert(response.ok, JSON.stringify(response));
  return response.data as T;
}

async function resize(width: number, height: number) {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0].setContentSize(...size);
    },
    [width, height] as [number, number],
  );
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
}

async function fullyVisibleRows(wrap: Locator, clipSelector: string) {
  return wrap.evaluate((element, selector) => {
    const clip = document.querySelector(selector)!;
    const intersection = [element.getBoundingClientRect(), clip.getBoundingClientRect()];
    const header = element.querySelector('thead')!.getBoundingClientRect();
    const top = Math.max(header.bottom, ...intersection.map((rect) => rect.top), 0);
    const bottom = Math.min(...intersection.map((rect) => rect.bottom), innerHeight);
    return [...element.querySelectorAll('tbody tr')].filter((row) => {
      const bounds = row.getBoundingClientRect();
      return bounds.top >= top - 0.5 && bounds.bottom <= bottom + 0.5 && bounds.height > 0;
    }).length;
  }, clipSelector);
}
async function dimensions() {
  return page.evaluate(() =>
    Object.fromEntries(
      ['main', '.browser-shell', '.file-table-wrap'].map((selector) => [
        selector,
        document.querySelector(selector)!.getBoundingClientRect().height,
      ]),
    ),
  );
}
async function screenshot(name: string) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' });
}
async function audit(name: string) {
  await screenshot(name);
  const { stdout } = await promisify(execFile)(
    resolve(process.env.MAILUO_UI_DETECTOR ?? '.github/skills/impeccable/scripts/impeccable'),
    ['detect', '--cdp', '9222', '--json'],
  ).catch((error) => {
    if (error.code !== 2 || !error.stdout) throw error;
    return { stdout: String(error.stdout) };
  });
  await writeFile(join(output, name + '.json'), stdout);
  const findings = JSON.parse(stdout) as { antipattern: string; category: string }[];
  audits[name] = {};
  for (const { antipattern } of findings) {
    audits[name][antipattern] = (audits[name][antipattern] ?? 0) + 1;
  }
  assert.deepEqual(
    findings.filter(
      ({ antipattern, category }) =>
        category === 'accessibility' ||
        /contrast|overflow|overlap|occlusion|tiny-text|skipped-heading/.test(antipattern),
    ),
    [],
    name,
  );
}
async function noHorizontalOverflow() {
  const widths = await page.evaluate(() =>
    Object.fromEntries(
      ['html', '.app-shell', '.evidence-workbench', 'main'].map((selector) => {
        const element = document.querySelector(selector)!;
        return [selector, { scroll: element.scrollWidth, client: element.clientWidth }];
      }),
    ),
  );
  assert(
    Object.values(widths).every(({ scroll, client }) => scroll <= client),
    JSON.stringify(widths),
  );
  return widths;
}

try {
  await resize(1440, 900);
  const { id: caseId } = await call<CaseRecord>({ operation: 'cases.create', name: 'U3 合成案件' });
  await call({ operation: 'evidence.addNative', caseId, path: ntfs });
  await call({ operation: 'evidence.addNative', caseId, path: image });
  await page.reload();
  await button('检材分析').click();
  await button('dense.ext4').click();
  await cell('分区0').click();
  await cell('entry-00.txt').waitFor();
  await expect(dock).toBeVisible();
  await expect(page.locator('.batch-toolbar')).toHaveCount(0);
  const fileRows = await fullyVisibleRows(table, '.browser-shell');
  const closed = await dimensions();
  measures['1440×900'] = { fileRows, closed };
  assert(fileRows >= 12, `Expected at least 12 full file rows, got ${fileRows}`);
  await screenshot('wide-files');

  await button('任务中心').click();
  await expect(drawer).toBeVisible();
  assert.deepEqual(await dimensions(), closed);
  await screenshot('wide-task-popover');
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(button('任务中心')).toBeFocused();
  assert.deepEqual(await dimensions(), closed);
  await button('任务中心').click();
  await button('任务中心').click();
  await expect(drawer).toBeHidden();
  await button('任务中心').click();
  await page.getByLabel('筛选当前页').click();
  await expect(drawer).toBeHidden();
  await expect(page.getByLabel('筛选当前页')).toBeFocused();
  assert.deepEqual(await dimensions(), closed);

  const checkbox = page.getByRole('checkbox', { name: '勾选 entry-00.txt' });
  await checkbox.check();
  await expect(page.locator('.batch-toolbar')).toContainText('已选 1 个文件');
  await checkbox.uncheck();
  await expect(page.locator('.batch-toolbar')).toHaveCount(0);

  const splitter = page.getByRole('separator', { name: '调整案件检材宽度' });
  await expect(splitter).toHaveAttribute('tabindex', '0');
  await splitter.focus();
  await expect(splitter).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(splitter).toHaveAttribute('aria-valuenow', '235');
  const pane = page.locator('#evidence-sidebar-pane');
  assert.equal((await pane.boundingBox())?.width, 235);
  await page.keyboard.press('Shift+ArrowRight');
  await expect(splitter).toHaveAttribute('aria-valuenow', '275');
  assert.equal(
    await page.evaluate(() => localStorage.getItem('mailuo:evidence-sidebar-width')),
    '275',
  );
  await page.keyboard.press('Home');
  await expect(splitter).toHaveAttribute('aria-valuenow', '225');

  await dock.getByLabel('搜索关键词', { exact: true }).fill('entry-');
  await dock.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(dock.locator('.search-table-wrap tbody tr').first()).toBeVisible();
  // Search results must not replace the open partition with the evidence root.
  await expect(cell('entry-00.txt')).toBeVisible();
  const dockHeightAtCap = (await dock.boundingBox())?.height;
  assert.equal(dockHeightAtCap, 344);
  const fileRowsAtCap = await fullyVisibleRows(table, '.browser-shell');
  Object.assign(measures['1440×900'] as object, { fileRowsAtCap, dockHeightAtCap });
  assert(
    fileRowsAtCap >= 12,
    `Expected at least 12 full file rows with the 344px default dock, got ${fileRowsAtCap}`,
  );
  await screenshot('wide-files-full-dock');

  await button('timeline.ntfs').click();
  await openDockTab(page, 'NTFS 时间线');
  const timeline = page.getByRole('region', { name: 'NTFS 时间线' });
  await timeline.getByRole('button', { name: '建立时间线', exact: true }).click();
  const eventWrap = timeline.locator('.timeline-scroll');
  await expect(eventWrap.locator('tbody tr').first()).toBeVisible({ timeout: 30_000 });
  await expect(timeline.getByText(/源时间跨度：/)).toBeVisible();
  const buckets = timeline.getByRole('list', { name: '桶与事件数' });
  await expect(buckets).toBeHidden();
  const timelineRows = await fullyVisibleRows(eventWrap, '.evidence-dock-body');
  Object.assign(measures['1440×900'] as object, { timelineRows });
  assert(timelineRows >= 5, `Expected at least 5 full timeline rows, got ${timelineRows}`);
  await screenshot('wide-timeline');
  await timeline.getByRole('button', { name: '展开日桶分布' }).click();
  await expect(buckets).toContainText(/\d{4}-\d{2}-\d{2}/);
  await screenshot('wide-timeline-buckets');

  await button('dense.ext4').click();

  await openDockTab(page, '检材搜索');
  await cell('分区0').click();
  await cell('entry-00.txt').click();
  for (const [width, height] of [
    [1024, 768],
    [960, 720],
  ]) {
    await resize(width, height);
    const key = `${width}×${height}`;
    const toggle = button('全局文件名搜索');
    const field = page.getByRole('textbox', { name: '全局文件名搜索' });
    await expect(toggle).toBeVisible();
    await expect(field).toBeHidden();
    await toggle.click();
    await expect(field).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    const inspector = button('展开文件检视器');
    await inspector.focus();
    await page.keyboard.press('Control+k');
    await expect(field).toBeFocused();

    const widths = await noHorizontalOverflow();
    measures[key] = { widths, searchClick: true, searchShortcut: true };
    for (const theme of ['dark', 'light']) {
      if ((await page.evaluate(() => document.documentElement.dataset.theme ?? 'dark')) !== theme) {
        await button('切换主题').click();
        if (!(await field.isVisible())) await toggle.click();
      }
      await audit(`${width}-${theme}-search`);
    }
    await page.keyboard.press('Escape');
    await inspector.focus();
    await page.keyboard.press('Control+k');
    await expect(field).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(inspector).toBeFocused();
    await expect(splitter).toHaveCount(0);
    await inspector.click();
    await expect(button('关闭文件检视器')).toBeFocused();
    await expect(page.locator('.inspector-pane')).toBeVisible();
    assert.equal(
      await page
        .locator('#evidence-inspector-pane')
        .evaluate((pane) => pane.clientWidth === pane.parentElement!.clientWidth),
      true,
    );
    assert.equal(
      await page
        .locator('#evidence-inspector-pane')
        .evaluate((pane) => pane.scrollWidth <= pane.clientWidth),
      true,
    );
    await expect(table).toBeHidden();
    for (const theme of ['light', 'dark']) {
      if ((await page.evaluate(() => document.documentElement.dataset.theme ?? 'dark')) !== theme) {
        await button('切换主题').click();
      }
      await audit(`${width}-${theme}-inspector`);
    }
    await button('关闭文件检视器').focus();
    await page.keyboard.press('Escape');
    await expect(inspector).toBeFocused();
    await expect(table).toBeVisible();
    await button('展开案件检材').click();
    await expect(button('关闭案件检材')).toBeFocused();
    await expect(button('添加检材')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(button('展开案件检材')).toBeFocused();
  }
  await resize(1440, 900);
  await expect(splitter).toHaveAttribute('aria-valuenow', '225');
  assert.equal((await pane.boundingBox())?.width, 225);
  assert.deepEqual(pageErrors, []);
  passed = true;
} catch (error) {
  await screenshot('failure').catch(() => {});
  throw error;
} finally {
  await writeFile(
    join(output, 'result.json'),
    JSON.stringify({ passed, measures, audits, pageErrors }, null, 2) + '\n',
  );
  await app.close();
}
