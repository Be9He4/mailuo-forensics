import { openInspectorTab } from './workbench-navigation';
/** Production Electron native CSV view; timing shim delays real handler replies only. */
import { _electron as electron } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { observeReportIpc, hold, waitHeld, release } from '../tests/report-ipc-timing';
const meta = JSON.parse(
  await readFile(
    join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', 'csv-0.10.0-native.json'),
    'utf8',
  ),
);
const env = { ...process.env, MAILUO_DATA_ROOT: join(meta.root, 'workspace') } as Record<
  string,
  string
>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [resolve('.'), '--user-data-dir=' + join(meta.root, 'desktop-profile')],
  env,
});
try {
  const page = await app.firstWindow(),
    errors: string[] = [],
    dialogs: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', async (d) => {
    dialogs.push(d.message());
    await d.dismiss();
  });
  const choose = async (name: string) => {
    await page.locator('.case-switch').click();
    await page.locator('.case-picker').getByRole('button', { name, exact: true }).click();
  };
  await page.locator('.case-switch').waitFor();
  await choose('SYNTHETIC CSV A');
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.locator('.browser-sidebar .tree-item').first().click();
  await page.locator('td[aria-label]').first().waitFor();
  for (
    let depth = 0;
    depth < 3 && !(await page.locator('td[aria-label="main.csv"]').count());
    depth++
  ) {
    const entry = page.locator('td[aria-label]').first();
    const old = await entry.getAttribute('aria-label');
    await entry.click();
    await page.waitForFunction(
      (old) => document.querySelector('td[aria-label]')?.getAttribute('aria-label') !== old,
      old,
    );
  }
  await page.locator('td[aria-label="main.csv"]').waitFor();
  await page.locator('td[aria-label="main.csv"]').click();
  await openInspectorTab(page, 'CSV／TSV');
  const panel = page.locator('.csv-preview');
  const read = async () => {
    await panel.getByRole('button', { name: '读取CSV／TSV', exact: true }).click();
    await panel.locator('.csv-stats').waitFor();
  };
  await read();
  assert.equal(await panel.locator('tbody tr').count(), 50);
  const table = await panel.locator('table').innerText();
  assert(table.includes('18446744073709551615') && table.includes('00123'));
  assert(table.includes('<img src=x onerror=alert(1)>') && table.includes('=1+1'));
  assert(table.includes('line\nbreak') || table.includes('line\r\nbreak'));
  assert.equal(await panel.locator('img').count(), 0);
  await panel.getByRole('button', { name: '下一页CSV', exact: true }).click();
  assert.equal(await panel.locator('tbody tr').count(), 50);
  assert.equal(await panel.locator('tbody tr').first().locator('td').first().innerText(), '51');
  await panel.getByRole('button', { name: '下一页CSV', exact: true }).click();
  assert.equal(await panel.locator('tbody tr').count(), 25);
  assert(await panel.getByRole('button', { name: '下一页CSV', exact: true }).isDisabled());
  await panel.getByRole('button', { name: '上一页CSV', exact: true }).click();
  assert.equal(await panel.locator('tbody tr').count(), 50);
  await page.locator('td[aria-label="tabs.tsv"]').click();
  await read();
  assert((await panel.locator('table').innerText()).includes('甲'));
  assert((await panel.locator('.csv-stats').innerText()).includes('3 行'));
  await panel.getByLabel('CSV分隔符', { exact: true }).selectOption(',');
  assert.equal(await panel.locator('.csv-stats').count(), 0);
  await read();
  assert.equal(await panel.locator('thead th').count(), 3); // number, one column, details
  await page.locator('td[aria-label="colon.csv"]').click();
  await panel.getByLabel('CSV分隔符', { exact: true }).selectOption('custom');
  await panel.getByLabel('自定义分隔符', { exact: true }).fill(':');
  await read();
  assert.equal(await panel.locator('thead th').count(), 4);
  await page.locator('td[aria-label="invalid.csv"]').click();
  await read();
  assert((await panel.innerText()).includes('结果含替换字符'));
  await page.locator('td[aria-label="empty.csv"]').click();
  await read();
  assert.equal(await panel.locator('tbody tr').count(), 0);
  assert(await panel.getByRole('button', { name: '下一页CSV', exact: true }).isDisabled());
  await page.locator('td[aria-label="wide.csv"]').click();
  await read();
  assert.equal(await panel.locator('thead th').count(), 102);
  assert((await panel.innerText()).includes('前100列'));
  await panel.locator('tbody tr').first().getByText('120 列原值', { exact: true }).click();
  assert((await panel.locator('tbody tr').first().innerText()).includes('c119'));
  await page.locator('td[aria-label="many.csv"]').click();
  await read();
  assert.equal(await panel.locator('tbody tr').count(), 50);
  assert((await panel.locator('.csv-truncated').innerText()).includes('行数截断'));
  assert(!(await panel.locator('.csv-truncated').innerText()).includes('字节截断'));
  await page.locator('td[aria-label="capped.csv"]').click();
  await read();
  assert((await panel.locator('.csv-truncated').innerText()).includes('字节截断'));
  await panel.screenshot({ path: join(meta.root, 'csv-truncation.png') });
  await observeReportIpc(app);
  await hold(app, 'files.csv');
  await panel.getByRole('button', { name: '读取CSV／TSV', exact: true }).click();
  await waitHeld(app);
  await panel.getByRole('button', { name: '清除CSV预览', exact: true }).click();
  await release(app);
  await page.waitForTimeout(100);
  assert.equal(await panel.locator('.csv-stats').count(), 0);
  await hold(app, 'files.csv');
  await panel.getByRole('button', { name: '读取CSV／TSV', exact: true }).click();
  await waitHeld(app);
  await panel.getByLabel('CSV分隔符', { exact: true }).selectOption(';');
  await release(app);
  await page.waitForTimeout(100);
  assert.equal(await panel.locator('.csv-stats').count(), 0);
  await hold(app, 'files.csv');
  await panel.getByRole('button', { name: '读取CSV／TSV', exact: true }).click();
  await waitHeld(app);
  await page.locator('td[aria-label="main.csv"]').click();
  await release(app);
  await page.waitForTimeout(100);
  assert.equal(await panel.locator('.csv-stats').count(), 0);
  await hold(app, 'files.csv');
  await panel.getByRole('button', { name: '读取CSV／TSV', exact: true }).click();
  await waitHeld(app);
  await choose('SYNTHETIC CSV B');
  await release(app);
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.csv-stats').count(), 0);
  await choose('SYNTHETIC CSV A');
  await page.getByRole('button', { name: '案件概览', exact: true }).click();
  await page
    .locator('.case-runtime')
    .getByRole('button', { name: '关闭案件', exact: true })
    .click();
  await page.locator('.case-runtime .case-state').getByText('已关闭', { exact: true }).waitFor();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.locator('.case-closed-notice').waitFor();
  assert.equal(await page.locator('.csv-preview').count(), 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(dialogs, []);
  await writeFile(
    join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', 'csv-0.10.0-desktop.json'),
    JSON.stringify(
      {
        passed: true,
        root: meta.root,
        caseId: meta.caseId,
        evidenceId: meta.evidenceId,
        checks: [
          '50/50/25 local pages and terminal controls',
          'exact text integers and literal HTML/formula',
          'multiline fields',
          'auto/manual/custom delimiter',
          'empty/ragged/wide rows and original details',
          'replacement note',
          'row and byte truncation distinct',
          'late clear/parameter/file/case replies discarded',
          'case close removes preview',
        ],
        newCollectionExecuted: false,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} catch (error) {
  const page = await app.firstWindow();
  await page.screenshot({ path: join(meta.root, 'csv-failure.png') });
  await writeFile(join(meta.root, 'csv-ui-debug.txt'), await page.locator('body').innerText());
  throw error;
} finally {
  await app.close();
}
