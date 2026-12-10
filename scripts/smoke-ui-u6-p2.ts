/** Production Electron 45 / fixed Windows Release CLI. Only isolated synthetic fixture bytes. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, type Page } from 'playwright/test';
import type { AppRequest, CaseRecord } from '@contracts';
import { openDockTab } from './workbench-navigation';

assert(process.env.MAILUO_LC_CLI, 'Set the fixed CLI via MAILUO_LC_CLI');
const out =
  process.env.MAILUO_SMOKE_OUTPUT_DIR ?? (await mkdtemp(resolve('.work/windows-ui-u6-p2-')));
await mkdir(out, { recursive: true });
const root = await mkdtemp(join(out, 'run-'));
const source = join(root, 'source');
await mkdir(join(source, 'empty-dir'), { recursive: true });
await mkdir(join(source, 'notes'), { recursive: true });
const fixtures = new Map([
  [join(source, 'notes', 'alpha.txt'), 'TOKEN_U6P2 synthetic alpha evidence line\n'.repeat(12)],
  [join(source, 'notes', 'beta.txt'), 'synthetic beta content'],
]);
for (const [filePath, data] of fixtures) await writeFile(filePath, data);

const sha256All = () =>
  Promise.all(
    [...fixtures.keys()].map(async (filePath) => [
      filePath,
      createHash('sha256')
        .update(await readFile(filePath))
        .digest('hex'),
    ]),
  );
const beforeHashes = await sha256All();

const env: Record<string, string> = {
  ...process.env,
  MAILUO_DATA_ROOT: join(root, 'workspace'),
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;

const app = await electron.launch({
  args: [resolve('.'), `--user-data-dir=${join(root, 'profile')}`],
  env,
});
const page = await app.firstWindow();
page.setDefaultTimeout(20_000);
await page.waitForLoadState('load');
const pageErrors: string[] = [];
page.on('pageerror', (err) => pageErrors.push(err.message));

async function call<T>(request: AppRequest) {
  const result = await page.evaluate((r) => window.mailuo!.invoke(r), request);
  assert(result.ok, JSON.stringify(result));
  return result.data as T;
}

async function setTheme(target: 'dark' | 'light') {
  const current = await page.evaluate(
    () => document.documentElement.getAttribute('data-theme') ?? 'dark',
  );
  if (current !== target) {
    await page.getByRole('button', { name: '切换主题' }).click();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.getAttribute('data-theme') ?? 'dark'),
      )
      .toBe(target);
  }
}

function parseRgba(color: string): [number, number, number, number] {
  const m = color.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
  if (!m) throw new Error(`Unparseable color: ${color}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
}

function compositeRgba(
  fg: [number, number, number, number],
  bg: [number, number, number],
): [number, number, number] {
  return [
    fg[0] * fg[3] + bg[0] * (1 - fg[3]),
    fg[1] * fg[3] + bg[1] * (1 - fg[3]),
    fg[2] * fg[3] + bg[2] * (1 - fg[3]),
  ];
}

function relLum([r, g, b]: [number, number, number]): number {
  const c = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}

async function measureContrast(p: Page, selector: string) {
  const raw = await p.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`Missing element for contrast: ${sel}`);
    const bgs: string[] = [];
    let cur: HTMLElement | null = el;
    while (cur) {
      bgs.push(getComputedStyle(cur).backgroundColor);
      cur = cur.parentElement;
    }
    return { color: getComputedStyle(el).color, bgs };
  }, selector);
  let resolvedBg: [number, number, number] = [255, 255, 255];
  for (const bg of raw.bgs.reverse()) {
    const parsed = parseRgba(bg);
    if (parsed[3] > 0) resolvedBg = compositeRgba(parsed, resolvedBg);
  }
  const fg = compositeRgba(parseRgba(raw.color), resolvedBg);
  const l1 = relLum(fg);
  const l2 = relLum(resolvedBg);
  return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
}

const report: Record<string, unknown> = {
  electronVersion: await app.evaluate(() => process.versions.electron),
  contrasts: {},
  layoutChecks: [],
};

try {
  assert.match(String(report.electronVersion), /^45\./);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));

  // Create empty case and verify U6-04 empty canvas next-step guide
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'U6 P2 合成验收',
  });
  await page.reload();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  const emptyCanvas = page.locator('.evidence-empty-canvas');
  await expect(emptyCanvas.getByRole('heading', { name: '开始登记本案检材' })).toBeVisible();
  await expect(
    emptyCanvas.getByRole('button', { name: '打开原生检材', exact: true }),
  ).toBeVisible();
  await expect(emptyCanvas.getByRole('button', { name: '登记文件夹', exact: true })).toBeVisible();
  await expect(emptyCanvas).toContainText('原始检材只读保护');

  // Add synthetic native folder source
  await call({ operation: 'evidence.addNative', caseId, path: source });
  await page.reload();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();

  const table = page.locator('.file-table-wrap');
  const cell = (name: string) => table.getByRole('cell', { name, exact: true });
  const sidebar = page.locator('.browser-sidebar');
  await sidebar.getByRole('button', { name: 'source', exact: true }).click();
  await expect(cell('source').or(cell('notes'))).toBeVisible();
  if (await cell('source').isVisible()) await cell('source').click();
  await expect(cell('notes')).toBeVisible();

  // U6-04: physical empty dir vs filter zero-match
  await cell('empty-dir').click();
  await expect(page.getByText('当前目录为空（物理目录无条目）。', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回上级目录', exact: true }).click();
  await expect(cell('notes')).toBeVisible();

  await cell('notes').click();
  await expect(cell('alpha.txt')).toBeVisible();
  const filterInput = page.getByRole('textbox', { name: '筛选当前页' });
  await filterInput.fill('no_such_match');
  await expect(
    page.getByText(/当前页筛选「no_such_match」无匹配项（本页原有 2 项）/),
  ).toBeVisible();
  await expect(page.locator('.table-footer')).toContainText('筛选命中 0 / 本页 2 项');
  await page
    .locator('.table-empty-actions')
    .getByRole('button', { name: '清空当前页筛选', exact: true })
    .click();
  await expect(cell('alpha.txt')).toBeVisible();

  // U6-04: narrow empty inspector return action & focus restoration
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(960, 720));
  await page.getByRole('button', { name: '展开文件检视器', exact: true }).click();
  const returnBtn = page.getByRole('button', { name: '返回文件表', exact: true });
  await expect(returnBtn).toBeVisible();
  await returnBtn.click();
  await expect(returnBtn).toBeHidden();
  const focusedInTable = await page.evaluate(() =>
    Boolean(document.activeElement?.closest('.file-table-region')),
  );
  assert(focusedInTable, 'Focus should return to the file table after closing empty inspector');

  // U6-03: run search, check terminal task text, Escape focus return, and contrast >= 4.5:1
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
  await openDockTab(page, '检材搜索');
  const searchRegion = page.getByRole('region', { name: '原生检材搜索' });
  await searchRegion.getByLabel('搜索类型').selectOption('content');
  await searchRegion.getByLabel('搜索关键词').fill('TOKEN_U6P2');
  await searchRegion.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(
    searchRegion.getByRole('row').filter({ hasText: 'alpha.txt' }).first(),
  ).toBeVisible();

  // Dark theme: check confirm detach button contrast >= 4.5:1
  await setTheme('dark');
  await sidebar.getByRole('button', { name: '移除检材登记', exact: true }).click();
  const darkDangerContrast = await measureContrast(page, '.source-note .button.danger');
  assert(darkDangerContrast >= 4.5, `Dark danger button contrast too low: ${darkDangerContrast}`);
  await sidebar.getByRole('button', { name: '取消', exact: true }).click();

  // Light theme: open task center, check terminal summary & light success badge contrast >= 4.5:1
  await setTheme('light');
  const taskToggle = page.getByRole('button', { name: '任务中心', exact: true });
  await taskToggle.click();
  const taskDrawer = page.getByRole('region', { name: '任务中心' });
  await expect(taskDrawer).toBeVisible();
  await expect(taskDrawer).not.toContainText('等待自动索引');
  await expect(taskDrawer).toContainText('搜索完成');
  const lightSuccessContrast = await measureContrast(page, '#task-center .badge.teal');
  assert(
    lightSuccessContrast >= 4.5,
    `Light success badge contrast too low: ${lightSuccessContrast}`,
  );
  report.contrasts = { lightSuccessContrast, darkDangerContrast };

  // Escape closes task drawer, returns focus to taskToggle, keeps notes directory intact
  await page.keyboard.press('Escape');
  await expect(taskDrawer).toBeHidden();
  const taskToggleFocused = await page.evaluate(
    () => document.activeElement?.getAttribute('aria-label') === '任务中心',
  );
  assert(taskToggleFocused, 'Escape should return focus to 任务中心 button');
  await expect(cell('alpha.txt')).toBeVisible();

  // U6-05: select alpha.txt, verify bookmark button is directly available on Preview tab & jump to overview
  await cell('alpha.txt').click();
  await expect(page.locator('.preview-title-row strong')).toHaveText('alpha.txt');
  const inspector = page.locator('.inspector-pane');
  await inspector.getByRole('button', { name: '添加书签', exact: true }).click();
  await inspector.getByRole('textbox', { name: '书签备注' }).fill('U6P2 核验备注');
  await inspector.getByRole('button', { name: '保存书签', exact: true }).click();
  await expect(inspector.getByText('已收藏 · 到案件概览查看', { exact: true })).toBeVisible();
  const goOverview = inspector.getByRole('button', { name: '前往案件书签', exact: true });
  await expect(goOverview).toBeVisible();
  await goOverview.click();
  const bookmarks = page.getByRole('region', { name: '案件书签' });
  await expect(bookmarks).toContainText('alpha.txt');
  await expect(bookmarks).toContainText('U6P2 核验备注');

  // Round-trip from bookmark back to evidence file, then verify layout across 3 viewports x 2 themes
  await bookmarks.getByRole('button', { name: '定位原文件', exact: true }).click();
  await expect(page.locator('.preview-title-row strong')).toHaveText('alpha.txt');
  await expect(page.locator('.plain-file-preview')).toContainText('TOKEN_U6P2');

  const layoutChecks: Array<Record<string, unknown>> = [];
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [960, 720],
  ] as const) {
    await app.evaluate(
      ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size[0], size[1]),
      [width, height],
    );
    const narrow = width <= 1050;
    for (const theme of ['dark', 'light'] as const) {
      await setTheme(theme);
      if (narrow) {
        const openInsp = page.getByRole('button', { name: '展开文件检视器', exact: true });
        if (await openInsp.isVisible()) await openInsp.click();
        await expect(page.locator('.plain-file-preview')).toBeVisible();
      }
      const metrics = await page.evaluate(() => {
        const overflow =
          document.documentElement.scrollWidth - document.documentElement.clientWidth;
        const body = document.querySelector<HTMLElement>('.plain-file-preview');
        const bodyHeight = body ? Math.round(body.getBoundingClientRect().height) : 0;
        return { overflow, bodyHeight };
      });
      assert.equal(metrics.overflow, 0, `${width}x${height} ${theme} overflow=${metrics.overflow}`);
      if (narrow) {
        assert(
          metrics.bodyHeight >= 380,
          `${width}x${height} ${theme} preview body height ${metrics.bodyHeight} < 380`,
        );
        await page.keyboard.press('Escape');
      }
      layoutChecks.push({ width, height, theme, ...metrics });
    }
  }
  report.layoutChecks = layoutChecks;
  await page.screenshot({ path: join(out, 'u6-p2-final.png') });

  assert.deepEqual(await sha256All(), beforeHashes, 'Source fixture hashes changed');
  assert.deepEqual(pageErrors, [], `Unexpected pageErrors: ${pageErrors.join('; ')}`);
  await writeFile(join(out, 'result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await app.close();
}
