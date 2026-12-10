/** Actual Electron, production IPC/SQLite, public synthetic reports. */
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { syntheticReport } from '../tests/report-fixture';
import { observeReportIpc, hold, release, requests, waitHeld } from '../tests/report-ipc-timing';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const root = await mkdtemp(resolve('.work', `report-desktop-${version}-`));
const report = syntheticReport(),
  raw = JSON.stringify(report, null, 2),
  path = join(root, 'synthetic.json');
await writeFile(path, raw);
const env = { ...process.env, MAILUO_DATA_ROOT: join(root, 'workspace') } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
let app = await electron.launch({
  args: [resolve('.'), '--user-data-dir=' + join(root, 'desktop-profile')],
  env,
});
let page = await app.firstWindow();
const errors: string[] = [];
const checks: string[] = [];
async function invoke(r: any): Promise<any> {
  const result = await page.evaluate((r) => window.mailuo!.invoke(r), r);
  assert(result.ok, JSON.stringify(result));
  return result.data;
}
const category = (name: string) =>
  page.locator('.report-sections').getByRole('button', { name: new RegExp('^' + name + ' ·') });
const rowCount = async (n: number) => {
  await page.waitForFunction(
    (n) => document.querySelectorAll('.report-table tbody tr').length === n,
    n,
  );
};
try {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await observeReportIpc(app);
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('结构化报告合成验收');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await app.evaluate(({ dialog }, value) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [value] })) as any;
  }, path);
  await page.getByRole('button', { name: '导入采集报告', exact: true }).click();
  await page.getByRole('button', { name: '导入报告', exact: true }).click();
  await page.locator('.report-card').waitFor();
  await page.locator('.report-card').click();
  await page.getByRole('heading', { name: '主机与概览', exact: true }).waitFor();
  assert.equal(
    (await requests(app)).filter((r: any) =>
      ['acquisition.page', 'acquisition.raw', 'acquisition.get'].includes(r.operation),
    ).length,
    0,
  );
  checks.push('default overview requests summary only, no full JSON or category read');
  await category('进程').click();
  await rowCount(50);
  assert.equal(
    await page.locator('.report-table tbody tr').first().getAttribute('data-original-index'),
    '0',
  );
  await page.getByRole('button', { name: '下一页报告', exact: true }).click();
  await rowCount(50);
  assert.equal(
    await page.locator('.report-table tbody tr').first().getAttribute('data-original-index'),
    '50',
  );
  await page.getByLabel('报告每页条数').selectOption('100');
  await rowCount(100);
  assert.equal(
    await page.locator('.report-table tbody tr').first().getAttribute('data-original-index'),
    '0',
  );
  await page.getByLabel('报告每页条数').selectOption('50');
  await rowCount(50);
  await page.getByLabel('原报告风险筛选').selectOption('High');
  await page.getByText('筛选后 65 条', { exact: false }).waitFor();
  await page.getByRole('button', { name: '下一页报告', exact: true }).click();
  await rowCount(15);
  await page.locator('.report-table tbody tr').first().click();
  await page.getByRole('heading', { name: '条目详情 · 原始行号 102', exact: true }).waitFor();
  assert((await page.locator('.report-detail').innerText()).includes('18446744073709551615'));
  const before = (await requests(app)).filter(
    (r: any) => r.operation === 'acquisition.page',
  ).length;
  await page.getByLabel('报告类别关键字').fill('合成进程-129');
  await page.getByLabel('报告类别关键字').fill('合成进程-127');
  await rowCount(1);
  assert.equal(
    (await requests(app)).filter((r: any) => r.operation === 'acquisition.page').length,
    before + 1,
  );
  assert.equal(
    await page.locator('.report-table tbody tr').first().getAttribute('data-original-index'),
    '127',
  );
  assert.equal(await page.locator('.report-detail').count(), 0);
  checks.push(
    '50/100-row pages, risk filter before pagination, original row detail, exact integer, 200ms keyword debounce',
  );
  await category('DNS 缓存').click();
  await rowCount(2);
  assert((await page.locator('.report-table').innerText()).includes('FutureRisk'));
  await page.locator('.report-table tbody tr').first().click();
  await page.getByText('原条目不是此类别的记录结构', { exact: false }).waitFor();
  await category('注册表').click();
  await page.getByText('原类别结构异常', { exact: false }).waitFor();
  await category('卷影副本').click();
  await page.getByText('无法读取（原报告为 null）', { exact: false }).waitFor();
  await category('邻居表').click();
  await page.getByText('原报告此类别为空。', { exact: true }).waitFor();
  await page.getByRole('button', { name: '采集错误 1', exact: true }).click();
  await rowCount(1);
  assert((await page.locator('.report-table').innerText()).includes('SYNTHETIC ERROR'));
  checks.push(
    'invalid row retained, unknown enum visible, malformed/null/empty categories distinct, native errors pinned',
  );
  // Delay actual production results, then switch category/filter/row/report before delivery.
  await hold(app, 'acquisition.page');
  await category('进程').click();
  await waitHeld(app);
  await category('邻居表').click();
  await release(app);
  await page.getByText('原报告此类别为空。', { exact: true }).waitFor();
  await page.waitForTimeout(80);
  assert.equal(await page.locator('.report-main h3').first().innerText(), '邻居表');
  await category('进程').click();
  await rowCount(50);
  await hold(app, 'acquisition.row');
  await page.locator('.report-table tbody tr').first().click();
  await waitHeld(app);
  await page.getByLabel('报告类别关键字').fill('no-match');
  await release(app);
  await page.getByText('没有匹配记录。', { exact: true }).waitFor();
  assert.equal(await page.locator('.report-detail').count(), 0);
  await category('进程').click();
  await rowCount(50);
  await hold(app, 'acquisition.page');
  await page.getByLabel('报告类别关键字').fill('合成进程-1');
  await waitHeld(app);
  await hold(app, '');
  await page.getByLabel('报告类别关键字').fill('合成进程-129');
  await rowCount(1);
  await release(app);
  await page.waitForTimeout(80);
  assert.equal(
    await page.locator('.report-table tbody tr').first().getAttribute('data-original-index'),
    '129',
  );
  // Raw response is invalidated by category navigation.
  await hold(app, 'acquisition.raw');
  await page.getByRole('button', { name: '查看原始 JSON', exact: true }).click();
  await waitHeld(app);
  await category('文件痕迹').click();
  await release(app);
  await rowCount(1);
  assert.equal(await page.locator('.report-raw').count(), 0);
  await page.getByRole('button', { name: '查看原始 JSON', exact: true }).click();
  await page.locator('.report-raw pre').waitFor();
  assert.equal(await page.locator('.report-raw pre').textContent(), raw);
  await page.getByRole('button', { name: '关闭原始 JSON', exact: true }).click();
  checks.push('delayed page/detail/raw responses cannot overwrite newer category or filter');
  // Import a second report in same case to exercise old summary versus replacement report.
  const workspace = await invoke({ operation: 'workspace.get' }),
    caseId = workspace.cases[0].id;
  const second = {
    ...report,
    host: { ...report.host, hostname: 'SYNTHETIC-SECOND' },
    processes: [],
  };
  const secondPath = join(root, 'second.json');
  await writeFile(secondPath, JSON.stringify(second));
  await invoke({ operation: 'acquisition.import', caseId, path: secondPath });
  await page.reload();
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await page.locator('.report-card').nth(1).waitFor();
  await hold(app, 'acquisition.summary');
  await page.locator('.report-card').filter({ hasText: 'SYNTHETIC-081' }).click();
  await waitHeld(app);
  await hold(app, '');
  await page.locator('.report-card').filter({ hasText: 'SYNTHETIC-SECOND' }).click();
  await page.getByRole('heading', { name: '主机与概览', exact: true }).waitFor();
  await release(app);
  assert((await page.locator('.report-properties').innerText()).includes('SYNTHETIC-SECOND'));
  checks.push('delayed old summary suppressed after report replacement');
  // Return to synthetic first report and capture only public data.
  await page.locator('.report-card').filter({ hasText: 'SYNTHETIC-081' }).click();
  await category('进程').click();
  await rowCount(50);
  await page.locator('.report-browser').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `artifacts/report-${version}-synthetic.png`, fullPage: true });
  await invoke({ operation: 'cases.create', name: '隔离案件-081' });
  await page.reload();
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await page.locator('.case-switch').click();
  await page
    .locator('.case-picker')
    .getByRole('button', { name: '结构化报告合成验收', exact: true })
    .click();
  await page.locator('.report-card').filter({ hasText: 'SYNTHETIC-081' }).click();
  await category('进程').click();
  await rowCount(50);
  await hold(app, 'acquisition.row');
  await page.locator('.report-table tbody tr').first().click();
  await waitHeld(app);
  await page.locator('.case-switch').click();
  await page
    .locator('.case-picker')
    .getByRole('button', { name: '隔离案件-081', exact: true })
    .click();
  await page.getByRole('heading', { name: '还没有采集报告', exact: true }).waitFor();
  await release(app);
  await page.waitForTimeout(80);
  assert.equal(await page.locator('.report-browser').count(), 0);
  assert.equal(await page.locator('.report-detail').count(), 0);
  checks.push('delayed row from old case suppressed after case switch');
  assert.deepEqual(errors, []);
  await writeFile(
    `artifacts/report-${version}-desktop.json`,
    JSON.stringify(
      {
        passed: true,
        executed: true,
        pageErrors: errors,
        checks,
        screenshots: 'public synthetic data only',
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, checks: checks.length }));
} finally {
  await app.close();
}
