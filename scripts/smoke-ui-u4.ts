import { readFile } from 'node:fs/promises';
import { observeReportIpc, hold, release, requests, waitHeld } from '../tests/report-ipc-timing';
import {
  dockCategoryTab,
  dockTab,
  inspectorTab,
  openDockTab,
  openInspectorTab,
} from './workbench-navigation';
/** Production Electron on WSLg. Registers only synthetic files in an isolated workspace. */
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, truncate, utimes, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { _electron as electron, expect, type Locator } from 'playwright/test';
import type { AppRequest, CaseRecord } from '@contracts';

assert(process.env.MAILUO_LC_CLI, 'Set MAILUO_LC_CLI to the fixed Linux CLI');
await mkdir('.work', { recursive: true });
const output = await mkdtemp(resolve('.work/ui-u4-desktop-'));
console.log('U4 artifacts:', output);
const scratch = join(output, 'scratch');
const tree = join(scratch, 'tree');
await mkdir(tree, { recursive: true });
for (let index = 0; index < 32; index++) {
  await writeFile(
    join(tree, `entry-${String(index).padStart(2, '0')}.txt`),
    `Synthetic U4 evidence ${index}\n`,
  );
}
const fixtureMtime = new Date('2024-01-01T00:00:00Z');
await utimes(join(tree, 'entry-00.txt'), fixtureMtime, fixtureMtime);
await writeFile(join(tree, 'sample.sqlite'), 'fixture; schema not read');
await writeFile(join(tree, 'sample.tsv'), 'U4\ttsv\n');
await mkdir(join(tree, 'nested', 'deep'), { recursive: true });
await writeFile(join(tree, 'nested', 'deep', 'leaf.txt'), 'synthetic leaf');
const image = join(scratch, 'dense.ext4');
await writeFile(image, '');
await truncate(image, 8 * 1024 * 1024);
execFileSync('mkfs.ext4', ['-q', '-F', '-d', tree, image]);
const unknown = join(scratch, 'unclassified.img');
const mbr = Buffer.alloc(512);
mbr[450] = 0x83;
mbr.writeUInt32LE(2048, 454);
mbr.writeUInt32LE(4096, 458);
mbr.writeUInt16LE(0xaa55, 510);
await writeFile(unknown, mbr);
await truncate(unknown, 4 * 1024 * 1024);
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
    '--lang=en-US',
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
const title = page.locator('.preview-title-row strong');
const inspectorViews = page.getByRole('tablist', { name: '检视器视图' });
const inspectorModes = page.getByRole('tablist', { name: '检视器子视图' });
const inspectorPane = page.locator('#evidence-inspector-pane');
const previewMeta = inspectorPane.locator('.preview-meta-bar');
const previewMetaSummary = previewMeta.locator(':scope > summary');
const dock = page.getByRole('region', { name: '检材工具面板' });
const dockPane = page.locator('#evidence-dock-pane');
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
  assert.deepEqual(findings, [], name);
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

async function uncutTabs(list: Locator, count: number) {
  await expect(list.getByRole('tab')).toHaveCount(count);
  const layout = await list.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return {
      overflow: element.scrollWidth - element.clientWidth,
      tabs: [...element.querySelectorAll('button[role="tab"]')].map((tab) => {
        const bounds = tab.getBoundingClientRect();
        const label = tab.querySelector('span')!.getBoundingClientRect();
        return {
          name: tab.textContent?.trim(),
          fullyVisible:
            bounds.width > 0 &&
            bounds.left >= box.left - 0.5 &&
            bounds.right <= box.right + 0.5 &&
            bounds.bottom <= box.bottom + 0.5 &&
            label.right <= bounds.right + 0.5,
        };
      }),
    };
  });
  assert.equal(layout.overflow, 0, JSON.stringify(layout));
  assert(
    layout.tabs.every(({ fullyVisible }) => fullyVisible),
    JSON.stringify(layout),
  );
  return layout;
}

async function visiblePreviewHeight() {
  return inspectorPane
    .locator('.preview-body-scroll:visible, .plain-file-preview:visible')
    .evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      let top = Math.max(0, bounds.top);
      let bottom = Math.min(innerHeight, bounds.bottom);
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        if (!/^(auto|hidden|scroll|clip)$/.test(getComputedStyle(parent).overflowY)) continue;
        const parentTop = parent.getBoundingClientRect().top + parent.clientTop;
        top = Math.max(top, parentTop);
        bottom = Math.min(bottom, parentTop + parent.clientHeight);
      }
      return Math.floor(Math.max(0, bottom - top));
    });
}

try {
  await resize(1440, 900);
  const { id: caseId } = await call<CaseRecord>({ operation: 'cases.create', name: 'U4 合成案件' });
  await call({ operation: 'evidence.addNative', caseId, path: tree });
  await call({ operation: 'evidence.addNative', caseId, path: unknown });
  await call({ operation: 'evidence.addNative', caseId, path: ntfs });
  const imageEvidence = await call<{ id: string }>({
    operation: 'evidence.addNative',
    caseId,
    path: image,
  });
  await page.reload();
  await button('检材分析').click();
  await button('dense.ext4').click();
  await cell('分区0').locator('..').focus();
  await page.keyboard.press('Enter');
  await expect(table.locator('tbody tr').first()).toBeFocused();
  await expect(page.getByText('只读保护', { exact: true })).toBeVisible();
  const crumbs = page.getByRole('navigation', { name: '目录路径' });
  const currentCrumb = crumbs.locator('[aria-current="location"]');
  await expect(currentCrumb).toHaveText('分区0');
  await cell('nested').click();
  await cell('deep').click();
  await expect(currentCrumb).toHaveText('deep');
  await expect(crumbs.getByRole('button', { name: 'deep' })).toHaveCount(0);
  await crumbs.getByRole('button', { name: '分区0', exact: true }).click();
  await expect(cell('entry-00.txt')).toBeVisible();
  await cell('nested').click();
  await cell('deep').click();
  const filter = page.getByRole('textbox', { name: '筛选当前页' });
  await filter.fill('leafX');
  await filter.press('Backspace');
  await expect(currentCrumb).toHaveText('deep');
  await expect(filter).toHaveValue('leaf');
  await button('清空当前页筛选').click();
  await expect(filter).toHaveValue('');
  await expect(filter).toBeFocused();
  await cell('leaf.txt').locator('..').focus();
  await page.keyboard.press('Backspace');
  await expect(currentCrumb).toHaveText('nested');
  await expect(cell('deep').locator('..')).toBeFocused();
  await page.keyboard.press('Backspace');
  await expect(currentCrumb).toHaveText('分区0');
  await crumbs.getByRole('button', { name: '根目录', exact: true }).click();
  await expect(currentCrumb).toHaveText('根目录');
  await expect(crumbs.getByRole('button', { name: '根目录', exact: true })).toHaveCount(0);
  await cell('分区0').click();
  await expect(cell('entry-00.txt')).toBeVisible();

  const footer = page.locator('.table-footer');
  const footerHeight = (await footer.boundingBox())!.height;
  await button('原生引擎详情').click();
  const details = page.getByRole('region', { name: '原生引擎与检材打开结果' });
  await expect(details).toBeVisible();
  assert((await details.boundingBox())!.y < (await footer.boundingBox())!.y);
  assert.equal((await footer.boundingBox())!.height, footerHeight);
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();

  await page.keyboard.press('Control+k');
  const quick = page.getByRole('textbox', { name: '全局文件名搜索' });
  await quick.fill('entry');
  await button('清空全局搜索').click();
  await expect(quick).toHaveValue('');
  await expect(quick).toBeFocused();

  await cell('entry-00.txt').click();
  await expect(title).toHaveText('entry-00.txt');
  await expect(page.locator('.plain-file-preview')).toContainText('U4 evidence 0');
  await expect(previewMeta).toHaveJSProperty('open', false);
  const metaHeight = (await previewMeta.boundingBox())!.height;
  assert(metaHeight >= 28 && metaHeight <= 34, `Collapsed provenance: ${metaHeight}px`);
  await expect(previewMetaSummary.locator('.file-modified-time')).toContainText(
    '2024-01-01T00:00:00',
  );
  await expect(previewMetaSummary).toContainText('UTC');
  await expect(previewMetaSummary).toContainText(
    `偏移 0 / ${Buffer.byteLength('Synthetic U4 evidence 0\n')} 字节`,
  );
  const summaryOverflow = await previewMetaSummary.evaluate((summary) =>
    [
      ...summary.querySelectorAll('.preview-meta-time, .preview-meta-zone, .preview-meta-range'),
    ].map((part) => part.scrollWidth - part.clientWidth),
  );
  assert.deepEqual(summaryOverflow, [0, 0, 0], 'Default width fits the complete sample summary');
  await screenshot('1440-provenance-collapsed');
  const provenance = previewMeta.getByLabel('文件时间溯源');
  await expect(provenance).toBeHidden();
  await previewMetaSummary.press('Enter');
  await expect(previewMeta).toHaveJSProperty('open', true);
  await expect(provenance).toBeVisible();
  await expect(provenance).toContainText(
    /源修改时间（原始值）：2024-01-01T00:00:00(?:\.0+)?\+00:00/,
  );
  await expect(provenance).toContainText('显示时区与来源：UTC · 回退');
  const rawMeta = previewMeta.locator('.native-details');
  await rawMeta.locator('summary').click();
  await expect(rawMeta.locator('pre')).toBeVisible();
  const raw = JSON.parse(await rawMeta.locator('pre').innerText());
  assert.equal(raw.source.engine, 'lovelycarve');
  assert.equal(raw.source.evidenceId, imageEvidence.id);
  assert.equal(raw.source.sourcePath, image);
  assert.match(raw.source.nodeId, /^ext4:/);
  assert(raw.metadata && raw.read, 'Expected original node metadata and bounded-read receipt');
  await screenshot('1440-provenance-expanded');
  await previewMetaSummary.click();
  await expect(provenance).toBeHidden();
  await observeReportIpc(app, [
    'files.preview',
    'files.textPreview',
    'files.contentStat',
    'files.multiHash',
    'files.identify',
    'files.strings',
    'files.sqliteSchema',
    'files.realmSchema',
    'files.csv',
    'files.binary',
    'timeline.page',
    'files.export',
  ]);

  const first = cell('entry-00.txt').locator('..');
  await first.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(title).toHaveText('entry-02.txt');
  await expect(page.locator('.plain-file-preview')).toContainText('U4 evidence 2');
  const previews = (await requests(app)).filter(({ operation }) => operation === 'files.preview');
  assert.equal(previews.length, 1);
  await page.keyboard.press('ArrowUp');
  await expect(title).toHaveText('entry-01.txt');
  const checkbox = page.getByRole('checkbox', { name: '勾选 entry-01.txt' });
  await checkbox.focus();
  await page.keyboard.press('ArrowDown');
  await expect(title).toHaveText('entry-01.txt');
  await cell('entry-01.txt').locator('..').focus();
  await page.keyboard.press('Enter');
  await expect(inspectorViews.getByRole('tab', { name: '预览', exact: true })).toBeFocused();

  await expect(inspectorViews.getByRole('tab')).toHaveCount(4);
  await page.keyboard.press('ArrowRight');
  await expect(inspectorViews.getByRole('tab', { name: '字节与字符串' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(inspectorTab(page, '十六进制')).toHaveAttribute('aria-selected', 'true');
  await openInspectorTab(page, '内容探针');
  await expect(
    page.getByRole('region', { name: '内容探针' }).getByText('text/plain', { exact: true }),
  ).toBeVisible();
  await openInspectorTab(page, '智能文本');
  await expect(page.locator('.smart-text')).toHaveText('Synthetic U4 evidence 1');
  await openInspectorTab(page, '文本');

  // Delay the first reply after the real production IPC handler completes.
  await hold(app, 'files.textPreview');
  await openInspectorTab(page, '智能文本');
  await waitHeld(app);
  await cell('entry-03.txt').click();
  await expect(title).toHaveText('entry-03.txt');
  await release(app);
  await expect(page.locator('.smart-text')).toHaveText('Synthetic U4 evidence 3');
  await hold(app, 'files.contentStat');
  await openInspectorTab(page, '内容探针');
  await waitHeld(app);
  await openInspectorTab(page, '文本');
  await release(app);
  await expect(page.getByRole('region', { name: '内容探针' })).toHaveCount(0);

  await cell('sample.sqlite').click();
  await inspectorViews.getByRole('tab', { name: '结构化', exact: true }).click();
  await expect(inspectorTab(page, 'SQLite')).toHaveAttribute('aria-selected', 'true');
  await expect(button('读取 SQLite 结构')).toBeVisible();
  const inspectorWidth = (await inspectorPane.boundingBox())!.width;
  assert.equal(inspectorWidth, 390);
  const structureTabs = await uncutTabs(inspectorModes, 5);
  await expect(inspectorTab(page, '二进制与归档')).toHaveAttribute('title', /GGUF.*Vim Swap/);
  await screenshot('1440-structure-tabs');
  await cell('sample.tsv').click();
  await expect(inspectorTab(page, 'CSV／TSV')).toHaveAttribute('aria-selected', 'true');
  await expect(button('读取CSV／TSV')).toBeVisible();
  await openInspectorTab(page, '字符串');
  await openInspectorTab(page, '多算法哈希');
  await openInspectorTab(page, '类型识别');
  await expect(button('运行 Magika')).toBeVisible();
  const proofTabs = await uncutTabs(inspectorModes, 4);
  await expect(inspectorTab(page, '类型识别')).toHaveAttribute('title', /Magika/);
  const propsTab = inspectorTab(page, '属性与时间');
  await propsTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(inspectorTab(page, '多算法哈希')).toBeFocused();
  await page.keyboard.press('End');
  await expect(inspectorTab(page, '类型识别')).toBeFocused();
  await expect(inspectorTab(page, '类型识别')).toHaveAttribute('aria-selected', 'true');
  await screenshot('1440-proof-tabs');
  measures.inspectorTabs = { width: inspectorWidth, structureTabs, proofTabs, metaHeight };
  assert.deepEqual(
    [...new Set((await requests(app)).map(({ operation }) => operation))].filter((op) =>
      [
        'files.sqliteSchema',
        'files.realmSchema',
        'files.csv',
        'files.binary',
        'files.multiHash',
        'files.identify',
        'files.strings',
      ].includes(op),
    ),
    [],
    'Heavy inspection must not happen on tab/file selection',
  );
  await openInspectorTab(page, '属性与时间');
  await expect(page.getByText('原生来源与原始元数据', { exact: true })).toHaveCount(1);

  const destination = join(output, 'export.tsv');
  const exportUi = page.getByRole('dialog', { name: '导出文件', exact: true });
  await expect(page.getByLabel('导出目标')).toHaveCount(0);
  await button('导出…').click();
  await expect(exportUi).toBeVisible();
  await page.keyboard.press('Control+j');
  await expect(dock).toBeVisible();
  await exportUi.getByLabel('导出目标').fill(destination);
  await exportUi.getByRole('button', { name: '导出文件', exact: true }).click();
  await expect.poll(() => readFile(destination, 'utf8').catch(() => '')).toBe('U4\ttsv\n');
  await expect(button('导出…')).toBeEnabled();
  const picked = join(output, 'picked.tsv');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, picked);
  await button('导出…').click();
  await exportUi.getByLabel('导出目标').fill('');
  await exportUi.getByRole('button', { name: '导出文件', exact: true }).click();
  await expect.poll(() => readFile(picked, 'utf8').catch(() => '')).toBe('U4\ttsv\n');

  const domains = dock.getByRole('tablist', { name: '检材工具领域' });
  await expect(domains.getByRole('tab')).toHaveCount(5);
  await hold(app, 'files.textPreview');
  await openInspectorTab(page, '智能文本');
  await waitHeld(app);
  await button('tree').click();
  await release(app);
  await expect(page.locator('.smart-text')).toHaveCount(0);
  // A logic directory has no block volumes; the domain stays discoverable.
  for (const [domain, labels] of [
    ['时间线与日志', ['NTFS 时间线', 'ext4 日志']],
    ['恢复与派生', ['文件恢复', '派生镜像', '坏区与镜像导出']],
  ] as const) {
    await domains.getByRole('tab', { name: domain }).click();
    for (const label of labels) {
      await expect(dockTab(page, label)).toBeDisabled();
      await expect(dockTab(page, label)).toHaveAttribute('title', /逻辑目录/);
    }
    await expect(dock.getByRole('status')).toContainText('逻辑目录');
  }
  for (const [view, label, first, second, shot] of [
    ['检材与索引', '检材检视分类', '检材概览', '有界目录树', 'inspect'],
    ['案件事实与标签', '案件事实分类', '文件哈希', '文件类型', 'facts'],
  ] as const) {
    await openDockTab(page, view);
    const categories = dock.getByRole('tablist', { name: label });
    await expect(categories).toHaveAttribute('aria-orientation', 'vertical');
    assert.equal((await categories.boundingBox())!.width, 136);
    const start = dockCategoryTab(page, label, first);
    const next = dockCategoryTab(page, label, second);
    await start.focus();
    await page.keyboard.press('ArrowDown');
    await expect(next).toBeFocused();
    await expect(start).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await expect(next).toHaveAttribute('aria-selected', 'true');
    const panel = page.locator(`[id="${await next.getAttribute('aria-controls')}"]`);
    await expect(panel).toHaveAttribute('role', 'tabpanel');
    await expect(panel).toHaveAttribute('aria-labelledby', (await next.getAttribute('id'))!);
    assert((await panel.boundingBox())!.x > (await categories.boundingBox())!.x);
    await screenshot(`1440-${shot}-rail`);
  }
  await openDockTab(page, '文件记录');
  await expect(page.getByRole('region', { name: '文件操作记录（当前检材）' })).toBeVisible();
  await openDockTab(page, '检材搜索');
  await expect(page.getByRole('region', { name: '文件操作记录（当前检材）' })).toHaveCount(0);
  await expect(button('收起工具面板')).toHaveAttribute('title', /Ctrl\+J/);
  await page.getByLabel('筛选当前页').focus();
  await page.keyboard.press('Control+j');
  await expect(dock).toBeVisible();
  await domains.getByRole('tab', { name: '检索与平铺' }).focus();
  await page.keyboard.press('Control+j');
  await expect(button('展开检材工具面板')).toBeFocused();
  await page.keyboard.press('Control+j');
  await expect(button('收起工具面板')).toBeFocused();

  await button('unclassified.img').click();
  await cell('分区0').waitFor();
  await domains.getByRole('tab', { name: '时间线与日志' }).click();
  await expect(dockTab(page, 'ext4 日志')).toBeEnabled();
  await expect(dockTab(page, 'NTFS 时间线')).toBeEnabled();

  // Keep the real directory response in flight: no volume inventory means both logs remain selectable.
  await hold(app, 'files.list');
  await button('timeline.ntfs').click();
  await waitHeld(app);
  await domains.getByRole('tab', { name: '时间线与日志' }).click();
  await expect(dockTab(page, 'ext4 日志')).toBeEnabled();
  await expect(dockTab(page, 'NTFS 时间线')).toBeEnabled();
  await release(app);
  await expect(dockTab(page, 'ext4 日志')).toBeDisabled();
  const timeline = page.getByRole('region', { name: 'NTFS 时间线' });
  await timeline.getByRole('button', { name: '建立时间线', exact: true }).click();
  const eventWrap = timeline.locator('.timeline-scroll');
  await expect(eventWrap.locator('tbody tr').first()).toBeVisible({ timeout: 30_000 });
  const timelineRows = await fullyVisibleRows(eventWrap, '.evidence-dock-body');
  assert(timelineRows >= 5, `Expected >=5 visible timeline rows; got ${timelineRows}`);
  await audit('1440-dark-timeline');
  await button('切换主题').click();
  await audit('1440-light-timeline');
  await button('切换主题').click();

  const date = timeline.getByRole('textbox', { name: '开始日期（UTC）' });
  await expect(date).toHaveAttribute('placeholder', 'YYYY-MM-DD');
  await date.fill('2024-02-30');
  await button('应用筛选').click();
  await expect(timeline.getByRole('alert')).toContainText('不是有效日期');
  await date.fill('1970-01-01');
  await timeline.getByRole('textbox', { name: '结束日期（UTC）' }).fill('2099-12-31');
  await button('应用筛选').click();
  await expect(timeline.getByRole('alert')).toHaveCount(0);
  const timelineRequest = (await requests(app))
    .filter((x) => x.operation === 'timeline.page')
    .at(-1);
  assert(timelineRequest?.operation === 'timeline.page');
  assert.deepEqual(timelineRequest.filter, { start: 0, end: 4102444799 });
  const timeTabs = timeline.getByRole('tablist', { name: '时间线视图' });
  const eventTab = timeTabs.getByRole('tab', { name: '时间线事件' });
  const usnTab = timeTabs.getByRole('tab', { name: 'USN 日志' });
  await eventTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(usnTab).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(usnTab).toHaveAttribute('aria-selected', 'true');
  await expect(timeline.getByRole('tabpanel', { name: 'USN 日志' })).toBeVisible();
  await eventTab.click();
  await button('重置筛选').click();
  await expect(date).toHaveValue('');
  await expect(timeline.getByRole('textbox', { name: '结束日期（UTC）' })).toHaveValue('');
  const resetRequest = (await requests(app)).filter((x) => x.operation === 'timeline.page').at(-1);
  assert(resetRequest?.operation === 'timeline.page');
  assert.deepEqual(
    { filter: resetRequest.filter, page: resetRequest.page },
    { filter: {}, page: 0 },
  );

  await button('dense.ext4').click();
  await openDockTab(page, '检材搜索');
  await cell('分区0').click();
  await dock.getByLabel('搜索关键词', { exact: true }).fill('entry-');
  await dock.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(dock.locator('.search-table-wrap tbody tr').first()).toBeVisible();
  const firstHit = dock.locator('.search-table-wrap tbody tr').first();
  const actionPositions = await firstHit
    .locator('.hit-actions button')
    .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top));
  assert.equal(actionPositions.length, 4);
  assert.equal(new Set(actionPositions).size, 1, 'Search hit actions share one line');
  const searchRows = await fullyVisibleRows(
    dock.locator('.search-table-wrap'),
    '.evidence-dock-body',
  );
  assert(searchRows >= 3, `Expected at least three full search results, got ${searchRows}`);
  await expect(cell('entry-00.txt')).toBeVisible();
  await cell('entry-00.txt').click();
  const fileRows = await fullyVisibleRows(table, '.browser-shell');
  assert(fileRows >= 12, `Expected >=12 full file rows; got ${fileRows}`);
  measures['1440×900'] = { fileRows, timelineRows, searchRows, footerHeight };

  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [960, 720],
  ]) {
    await resize(width, height);
    const key = `${width}×${height}`;
    const widths = await noHorizontalOverflow();
    const layouts: Record<string, unknown> = {};
    measures[key] = { ...(measures[key] as object), widths, layouts };
    for (const theme of ['dark', 'light']) {
      if ((await page.evaluate(() => document.documentElement.dataset.theme ?? 'dark')) !== theme)
        await button('切换主题').click();
      await audit(`${width}-${theme}-workbench`);
      const narrow = width <= 1050;
      if (narrow) {
        await expect(dock).toBeVisible();
        await button('展开文件检视器').click();
        await expect(dockPane).toBeHidden();
        await expect(button('展开检材工具面板')).toBeHidden();
      }
      await openInspectorTab(page, '智能文本');
      await expect(page.locator('.smart-text')).toHaveText('Synthetic U4 evidence 0');
      await expect(previewMeta).toHaveJSProperty('open', false);
      const inspectorWidths = await noHorizontalOverflow();
      const smartHeight = await visiblePreviewHeight();
      await audit(`${width}-${theme}-inspector`);
      if (narrow) {
        assert(smartHeight >= 380, `${key} ${theme} smart preview: ${smartHeight}px`);
        await openInspectorTab(page, '文本');
        await expect(page.locator('.plain-file-preview')).toContainText('U4 evidence 0');
        const plainHeight = await visiblePreviewHeight();
        assert(plainHeight >= 380, `${key} ${theme} plain preview: ${plainHeight}px`);
        await button('关闭文件检视器').click();
        await expect(dock).toBeVisible();
        await expect(dockTab(page, '检材搜索')).toHaveAttribute('aria-selected', 'true');
        await expect(dock.locator('.search-table-wrap tbody tr').first()).toBeVisible();
        await button('展开案件检材').click();
        await expect(dockPane).toBeHidden();
        const sidebarWidths = await noHorizontalOverflow();
        await page.keyboard.press('Escape');
        await expect(button('展开案件检材')).toBeFocused();
        await expect(dock).toBeVisible();
        await expect(dockTab(page, '检材搜索')).toHaveAttribute('aria-selected', 'true');
        layouts[theme] = { smartHeight, plainHeight, inspectorWidths, sidebarWidths };
      } else {
        layouts[theme] = { smartHeight, inspectorWidths };
      }
    }
  }

  await button('收起工具面板').click();
  await button('展开文件检视器').click();
  await expect(button('展开检材工具面板')).toBeHidden();
  await page.keyboard.press('Control+j');
  await page.keyboard.press('Escape');
  await expect(dockPane).toBeHidden();
  await expect(button('展开检材工具面板')).toBeVisible();

  await button('展开案件检材').click();
  await button('dense.ext4').click({ button: 'right' });
  await page
    .locator('.ui-menu-popover:popover-open')
    .locator('button', { hasText: /^打开文件恢复$/ })
    .click();
  await expect(button('关闭案件检材')).toBeHidden();
  await expect(dockTab(page, '文件恢复')).toHaveAttribute('aria-selected', 'true');

  await button('展开文件检视器').click();
  await page.keyboard.press('Control+k');
  const quickSearch = page.getByRole('textbox', { name: '全局文件名搜索' });
  await quickSearch.fill('entry-');
  await quickSearch.press('Enter');
  await expect(button('关闭文件检视器')).toBeHidden();
  await expect(dockTab(page, '检材搜索')).toHaveAttribute('aria-selected', 'true');
  await expect(dock.locator('.search-table-wrap tbody tr').first()).toBeVisible();

  // The product window has a 960px minimum; zoom crosses the 760 CSS px breakpoint.
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.5),
  );
  await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(760);
  for (const [view, label, first, second, shot] of [
    ['检材与索引', '检材检视分类', '检材概览', '有界目录树', 'inspect'],
    ['案件事实与标签', '案件事实分类', '文件哈希', '文件类型', 'facts'],
  ] as const) {
    await openDockTab(page, view);
    const categories = dock.getByRole('tablist', { name: label });
    await expect(categories).toHaveAttribute('aria-orientation', 'horizontal');
    await uncutTabs(categories, 4);
    const start = dockCategoryTab(page, label, first);
    const next = dockCategoryTab(page, label, second);
    await start.focus();
    await page.keyboard.press('ArrowRight');
    await expect(next).toBeFocused();
    await page.keyboard.press('Space');
    await expect(next).toHaveAttribute('aria-selected', 'true');
    const panel = page.locator(`[id="${await next.getAttribute('aria-controls')}"]`);
    assert((await panel.boundingBox())!.y > (await categories.boundingBox())!.y);
    await screenshot(`640-${shot}-pills`);
  }
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1),
  );

  await resize(1440, 900);
  await expect(cell('entry-00.txt')).toBeVisible();
  await cell('entry-00.txt').click();
  await expect(title).toHaveText('entry-00.txt');
  await openInspectorTab(page, '文本');
  await hold(app, 'files.textPreview');
  await openInspectorTab(page, '智能文本');
  await waitHeld(app);
  await button('释放会话').click();
  await expect(page.getByText(/原生会话已释放/).first()).toBeVisible();
  await release(app);
  await expect(page.locator('.smart-text')).toHaveCount(0);
  assert.deepEqual(pageErrors, []);
  passed = true;
} finally {
  await writeFile(
    join(output, 'result.json'),
    JSON.stringify({ passed, measures, audits, pageErrors }, null, 2),
  );
  if (!passed) await screenshot('failure').catch(() => {});
  await app.close();
}
