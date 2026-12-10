/** Production Electron BCP paging/escaping/error and delayed-response checks. */
import { _electron as electron } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { observeReportIpc, hold, waitHeld, release } from '../tests/report-ipc-timing';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  meta = JSON.parse(
    await readFile(
      join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', `bcp-${version}-native.json`),
      'utf8',
    ),
  ),
  env = { ...process.env, MAILUO_DATA_ROOT: join(meta.root, 'workspace') } as Record<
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
  await choose('SYNTHETIC BCP A');
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page
    .locator('.browser-sidebar .tree-item')
    .filter({ hasText: /^indexed$/ })
    .click();
  const panel = page.locator('.bcp-panel');
  await panel.getByRole('button', { name: 'BCP目录与记录', exact: true }).click();
  await panel.getByRole('button', { name: '读取BCP目录', exact: true }).click();
  await panel.locator('.bcp-table tbody tr').nth(99).waitFor();
  assert((await panel.innerText()).includes(meta.exactDeclaredCount));
  assert((await panel.innerText()).includes('18446744073709551615'));
  await panel.getByText('<img src=x onerror=alert(1)>', { exact: true }).waitFor();
  assert.equal(await panel.locator('.bcp-table img').count(), 0);
  assert((await panel.innerText()).includes('third-column'));
  await panel.getByRole('button', { name: '下一页BCP', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.bcp-table tbody tr td')?.textContent === '101',
  );
  assert.equal(await panel.locator('.bcp-table tbody tr').count(), 100);
  await panel.getByRole('button', { name: '下一页BCP', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.bcp-table tbody tr td')?.textContent === '201',
  );
  assert.equal(await panel.locator('.bcp-table tbody tr').count(), 5);
  assert(await panel.getByRole('button', { name: '下一页BCP', exact: true }).isDisabled());
  assert((await panel.innerText()).includes('实际205'));
  await panel.getByLabel('BCP数据表', { exact: true }).selectOption('WA_GBK');
  await panel.getByText('中文0', { exact: true }).waitFor();
  await panel.getByLabel('BCP数据表', { exact: true }).selectOption('WA_UNKNOWN');
  await panel.getByRole('alert').waitFor();
  assert.equal(await panel.locator('.bcp-table').count(), 0);
  await panel.getByLabel('BCP数据表', { exact: true }).selectOption('WA_MAIN');
  await panel.locator('.bcp-table tbody tr').nth(99).waitFor();
  await panel.screenshot({ path: join(meta.root, 'bcp-main.png') });
  await observeReportIpc(app);
  await hold(app, 'bcp.rows');
  await panel.getByRole('button', { name: '下一页BCP', exact: true }).click();
  await waitHeld(app);
  await panel.getByRole('button', { name: '清除BCP预览', exact: true }).click();
  await release(app);
  await page.waitForTimeout(100);
  assert.equal(await panel.locator('.bcp-table').count(), 0);
  await hold(app, 'bcp.catalog');
  await panel.getByRole('button', { name: '读取BCP目录', exact: true }).click();
  await waitHeld(app);
  await choose('SYNTHETIC BCP B');
  await release(app);
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.bcp-table').count(), 0);
  await choose('SYNTHETIC BCP A');
  await page
    .locator('.browser-sidebar .tree-item')
    .filter({ hasText: /^indexed$/ })
    .click();
  await page.getByRole('button', { name: '案件概览', exact: true }).click();
  await page
    .locator('.case-runtime')
    .getByRole('button', { name: '关闭案件', exact: true })
    .click();
  await page.locator('.case-runtime .case-state').getByText('已关闭', { exact: true }).waitFor();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.locator('.case-closed-notice').waitFor();
  assert.equal(await page.locator('.bcp-panel').count(), 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(dialogs, []);
  await writeFile(
    join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', `bcp-${version}-desktop.json`),
    JSON.stringify(
      {
        passed: true,
        root: meta.root,
        caseId: meta.caseId,
        evidenceId: meta.evidenceId,
        checks: [
          'exact declared and text integers',
          '100/100/5 and terminal controls',
          'HTML fields render as text',
          'GBK and recoverable unsupported encoding',
          'clear discards late rows',
          'case switch discards late catalog',
          'case close removes source/BCP view',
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
  await page.screenshot({ path: join(meta.root, 'bcp-failure.png') });
  await writeFile(join(meta.root, 'bcp-ui-debug.txt'), await page.locator('body').innerText());
  throw error;
} finally {
  await app.close();
}
