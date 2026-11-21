import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { hold, observeReportIpc, release, waitHeld } from '../tests/report-ipc-timing';

const receiptDir = process.argv[2] ?? 'artifacts';
const meta = JSON.parse(await readFile(join(receiptDir, 'wi-offline-report-work.json'), 'utf8'));
const env = { ...process.env, MAILUO_DATA_ROOT: meta.workspace } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [resolve('.')], env });
try {
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  async function choose(name: string) {
    await page.locator('.case-switch').click();
    await page.locator('.case-picker').getByRole('button', { name, exact: true }).click();
  }
  await page.locator('.case-switch').waitFor();
  await choose('离线 EVTX 验证');
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  const offline = page.locator('.report-card').filter({ hasText: 'OFFLINE-EVTX' });
  const legacy = page.locator('.report-card').filter({ hasText: 'SYNTHETIC-081' });
  await offline.click();
  await page.getByText('离线 EVTX 验证报告', { exact: true }).waitFor();
  assert((await page.locator('.event-query-diagnostics').innerText()).includes('已保存'));
  const errorButton = page.getByRole('button', { name: `采集错误 ${meta.errors}`, exact: true });
  await errorButton.click();
  await page.locator('.report-table tbody tr').first().waitFor();
  assert.equal(await page.locator('.report-table tbody tr').count(), meta.errors);
  assert((await page.locator('.report-table').innerText()).includes('离线 EVTX'));
  await legacy.click();
  await page
    .locator('.event-query-diagnostics')
    .getByText('未知（无可用诊断）', { exact: false })
    .waitFor();
  await offline.click();
  await page.getByText('离线 EVTX 验证报告', { exact: true }).waitFor();
  await observeReportIpc(app);
  await hold(app, 'acquisition.page');
  await errorButton.click();
  await waitHeld(app);
  await choose('离线 EVTX 隔离对照');
  await page.getByRole('heading', { name: '还没有采集报告', exact: true }).waitFor();
  await release(app);
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.report-browser').count(), 0);
  assert.deepEqual(errors, []);
  await writeFile(
    join(receiptDir, 'wi-offline-desktop.json'),
    JSON.stringify(
      {
        passed: true,
        offlineLabel: true,
        errorRows: meta.errors,
        legacyUnknown: true,
        lateCaseResponseDiscarded: true,
        newCollectionExecuted: false,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} catch (error) {
  const page = await app.firstWindow();
  await page.screenshot({ path: join(meta.root, 'offline-ui-failure.png') });
  throw error;
} finally {
  await app.close();
}
