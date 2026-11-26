/** Production Electron 45 / fixed Linux CLI. Only isolated synthetic fixture bytes. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type { AppRequest, CaseRecord, TimezoneState } from '@contracts';
import { hold, observeReportIpc, release, requests, waitHeld } from '../tests/report-ipc-timing';
import { openDockTab } from './workbench-navigation';

assert(process.platform === 'linux' && process.env.MAILUO_LC_CLI, 'Set the fixed Linux CLI');
const out = process.env.MAILUO_SMOKE_OUTPUT_DIR ?? (await mkdtemp(resolve('.work/ui-u6-p1-')));
const root = await mkdtemp(join(out, 'search-'));
const source = join(root, 'source'),
  other = join(root, 'other-source');
await mkdir(join(source, 'nested', 'deep'), { recursive: true });
await mkdir(other);
const fixtures = new Map([
  [join(source, 'nested', 'deep', 'leaf.txt'), 'synthetic leaf'],
  [join(source, 'nested', 'deep', 'picked.txt'), 'picked in browser'],
  [join(source, 'known.txt'), 'prefix TOKEN_030 中文 TOKEN_030 end <b>字面</b>'],
  [join(other, 'other.txt'), 'other'],
]);
for (const [path, data] of fixtures) await writeFile(path, data);
const hashes = () =>
  Promise.all(
    [...fixtures.keys()].map(async (path) => [
      path,
      createHash('sha256')
        .update(await readFile(path))
        .digest('hex'),
    ]),
  );
const before = await hashes();
const env: Record<string, string> = { ...process.env, MAILUO_DATA_ROOT: join(root, 'workspace') };
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [resolve('.'), `--user-data-dir=${join(root, 'profile')}`],
  env,
});
const page = await app.firstWindow();
page.setDefaultTimeout(15_000);
const pageErrors: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
async function call<T>(request: AppRequest) {
  const result = await page.evaluate((r) => window.mailuo!.invoke(r), request);
  assert(result.ok, JSON.stringify(result));
  return result.data as T;
}
const table = page.locator('.file-table-wrap');
const cell = (name: string) => table.getByRole('cell', { name, exact: true });
const row = (name: string) =>
  table.getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) });
const sources = page.locator('.browser-sidebar');
const crumbs = page.getByRole('navigation', { name: '目录路径' });
const current = crumbs.locator('[aria-current="location"]');
const title = page.locator('.preview-title-row strong');
const timezone = page.getByRole('button', { name: /^显示时区：/ });
const search = page.getByRole('region', { name: '原生检材搜索' });
const hit = (file: string) => search.getByRole('row').filter({ hasText: file }).first();
const count = page.getByText('已选 2 个文件', { exact: true });
const checked = (name: string) => table.getByRole('checkbox', { name: '勾选 ' + name });
const quick = page.getByRole('textbox', { name: '全局文件名搜索' });
async function enterRoot(name: string, child: string) {
  await sources.getByRole('button', { name, exact: true }).click();
  await expect(cell(name).or(cell(child))).toBeVisible();
  if (await cell(name).isVisible()) await cell(name).click();
  await expect(cell(child)).toBeVisible();
}
async function assertBrowse() {
  await expect(current).toHaveAttribute('title', /\/nested\/deep$/);
  await expect(row('leaf.txt')).toHaveAttribute('aria-selected', 'true');
  await expect(checked('leaf.txt')).toBeChecked();
  await expect(checked('picked.txt')).toBeChecked();
  await expect(count).toBeVisible();
  await expect(timezone).toContainText('+05:45');
}
try {
  assert.match(await app.evaluate(() => process.versions.electron), /^45\./);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'U6 合成检索验收',
  });
  const { id: evidenceId } = await call<{ id: string }>({
    operation: 'evidence.addNative',
    caseId,
    path: source,
  });
  await call({ operation: 'evidence.addNative', caseId, path: other });
  await page.reload();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await enterRoot('source', 'nested');
  await cell('nested').click();
  await cell('deep').click();
  await cell('leaf.txt').click();
  await checked('leaf.txt').check();
  await checked('picked.txt').check();
  await timezone.click();
  const tz = page.getByRole('region', { name: '原生检材显示时区' });
  await tz.getByLabel('作用域').selectOption('session');
  await tz.getByLabel('时区或策略').fill('+05:45');
  await tz.getByRole('button', { name: '保存时区', exact: true }).click();
  await expect(timezone).toContainText('+05:45');
  if (await tz.isVisible()) await timezone.click();
  await expect(title).toHaveText('leaf.txt');
  await expect(page.locator('.plain-file-preview')).toContainText('synthetic leaf');

  await observeReportIpc(app, [
    'searches.start',
    'searches.locate',
    'searches.page',
    'files.ancestors',
  ]);
  for (const [focus, query, file] of [
    [row('leaf.txt'), 'known', 'known.txt'],
    [checked('picked.txt'), 'picked', 'picked.txt'],
  ] as const) {
    await focus.focus();
    await expect(focus).toBeFocused();
    await page.keyboard.press('Control+k');
    await expect(quick).toBeFocused();
    await expect(page.locator('#quick-search-scope')).toBeVisible();
    await expect(page.locator('#quick-search-scope')).toHaveText(/source\s*· 全部可搜索卷/);
    await quick.fill(query);
    await quick.press('Enter');
    await expect(hit(file).getByRole('button', { name: '查看命中', exact: true })).toBeEnabled();
    await assertBrowse();
    await expect(title).toHaveText('leaf.txt');
    await expect(page.locator('.plain-file-preview')).toContainText('synthetic leaf');
  }
  await openDockTab(page, '检材搜索');
  await expect(search.locator('.search-scope')).toContainText('source · 全部可搜索卷');
  await search.getByLabel('搜索类型').selectOption('content');
  await search.getByLabel('搜索关键词').fill('TOKEN_030');
  await search.getByRole('button', { name: '搜索', exact: true }).click();
  const known = hit('known.txt');
  await expect(known.getByRole('button', { name: '查看命中', exact: true })).toBeEnabled();
  await assertBrowse();
  await expect(title).toHaveText('leaf.txt');
  const starts = (await requests(app)).filter((r) => r.operation === 'searches.start');
  assert.deepEqual(
    starts.map((r) => [r.evidenceId, r.volumeKey, r.mode, r.query]),
    [
      [evidenceId, undefined, 'name', 'known'],
      [evidenceId, undefined, 'name', 'picked'],
      [evidenceId, undefined, 'content', 'TOKEN_030'],
    ],
  );
  const state = await call<TimezoneState>({ operation: 'timezones.get', evidenceId });
  assert.equal(state.sessionDefault, '+05:45');

  await known.getByRole('button', { name: '查看命中', exact: true }).click();
  await expect(title).toHaveText('known.txt');
  const provenance = page.locator('[aria-label="命中来源"]');
  await expect(provenance).toContainText(/检材 source.*卷 .+文件 .*known\.txt.*偏移 7 字节/s);
  await expect(page.getByLabel('命中字节窗口').locator('mark')).toHaveCount(9);
  await assertBrowse();
  await page.screenshot({ path: join(root, 'view-hit.png') });

  await known.getByRole('button', { name: '在目录中定位', exact: true }).click();
  await expect(cell('known.txt')).toBeVisible();
  await expect(row('known.txt')).toHaveAttribute('aria-selected', 'true');
  await expect(current).toHaveAttribute('title', '/source');
  await expect(title).toHaveText('known.txt');
  await expect(count).toBeVisible();
  await expect(provenance).toContainText('偏移 7 字节');
  await page.screenshot({ path: join(root, 'locate-hit.png') });

  await hold(app, 'searches.locate');
  await known.getByRole('button', { name: '查看命中', exact: true }).click();
  await waitHeld(app);
  await enterRoot('other-source', 'other.txt');
  await cell('other.txt').click();
  await expect(title).toHaveText('other.txt');
  await release(app);
  // Wait until the held reply has crossed Electron IPC and the renderer has repainted.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(title).toHaveText('other.txt');
  await expect(row('other.txt')).toHaveAttribute('aria-selected', 'true');
  await expect(provenance).toHaveCount(0);
  await expect(search.getByRole('button', { name: '查看命中', exact: true })).toHaveCount(0);
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(await hashes(), before);
  const result = {
    passed: true,
    electron: await app.evaluate(() => process.versions.electron),
    root,
    entryPoints: 3,
    preserved: ['directory', 'selected file', 'two checks', '+05:45'],
    hitActions: ['view', 'directory'],
    lateLocateDiscarded: true,
    pageErrors,
    sourceHashes: Object.fromEntries(before),
  };
  await writeFile(join(out, 'smoke-ui-u6.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(
    await page
      .locator('.evidence-workbench')
      .innerText()
      .catch(() => ''),
  );
  await page.screenshot({ path: join(root, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await release(app).catch(() => {});
  await app.close();
}
