/** Production Electron SQLite UI and paging over the owned WAL fixture. */
import { _electron as electron } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { observeReportIpc, hold, waitHeld, release } from '../tests/report-ipc-timing';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const meta = JSON.parse(
  await readFile(
    join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', `sqlite-${version}-native.json`),
    'utf8',
  ),
);
const env = { ...process.env, MAILUO_DATA_ROOT: join(meta.root, 'workspace') } as Record<
  string,
  string
>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [resolve('.')], env });
try {
  const page = await app.firstWindow(),
    errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.locator('.case-switch').waitFor();
  await page.locator('.case-switch').click();
  await page
    .locator('.case-picker')
    .getByRole('button', { name: 'SYNTHETIC SQLITE WAL ACCEPTANCE', exact: true })
    .click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.locator('.browser-sidebar .tree-item').first().click();
  await page.locator('td[aria-label]').first().waitFor();
  // Logical evidence exposes a virtual root; follow the actual directory row.
  for (
    let depth = 0;
    depth < 3 && !(await page.locator('td[aria-label="known.sqlite"]').count());
    depth++
  ) {
    const first = page.locator('td[aria-label]').first();
    const old = await first.getAttribute('aria-label');
    await first.click();
    await page.waitForFunction(
      (old) => document.querySelector('td[aria-label]')?.getAttribute('aria-label') !== old,
      old,
    );
  }
  await page.locator('td[aria-label="known.sqlite"]').click();
  await page.getByRole('button', { name: 'SQLite', exact: true }).click();
  const panel = page.locator('.sqlite-preview');
  await panel.getByRole('button', { name: '读取 SQLite 结构', exact: true }).click();
  await panel.locator('.sqlite-sidecars').filter({ hasText: 'known.sqlite-wal' }).waitFor();
  await panel.getByLabel('SQLite 表', { exact: true }).selectOption('known');
  await panel.locator('.sqlite-rows').waitFor();
  assert((await panel.locator('.sqlite-rows').innerText()).includes('9223372036854775807'));
  assert((await panel.locator('.sqlite-rows').innerText()).includes('[BLOB 3 bytes]'));
  await panel.getByRole('button', { name: '定位', exact: true }).first().click();
  const sourceRef = panel.getByRole('region', { name: '来源定位' });
  assert.match(await sourceRef.innerText(), /仅逻辑定位[\s\S]*SQLite 表记录/);
  await sourceRef.getByLabel('来源定位字段').selectOption('2');
  assert.match(await sourceRef.innerText(), /字段[\s\S]*precise/);
  await sourceRef.screenshot({
    path: join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', 'sqlite-source-ref.png'),
  });
  await panel.getByRole('button', { name: '定位', exact: true }).first().click();
  await panel.getByRole('button', { name: '下一页', exact: true }).click();
  await page.waitForFunction(() =>
    document.querySelector('.sqlite-rows')?.textContent?.includes('偏移 50'),
  );
  await panel.getByRole('button', { name: '下一页', exact: true }).click();
  await page.waitForFunction(() =>
    document.querySelector('.sqlite-rows')?.textContent?.includes('偏移 100'),
  );
  assert(await panel.getByRole('button', { name: '下一页', exact: true }).isDisabled());
  await panel.getByLabel('排序列', { exact: true }).selectOption('id');
  await panel.getByLabel('降序', { exact: true }).check();
  await page.waitForFunction(
    () => document.querySelector('.sqlite-rows tbody tr td')?.textContent === '125',
  );
  await panel.screenshot({
    path: join(
      process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts',
      `sqlite-${version}-synthetic.png`,
    ),
  });
  await panel.getByText('SQLCipher 密钥与兼容参数（仅当前视图内存）', { exact: true }).click();
  await panel.getByLabel('口令', { exact: true }).fill('SYNTHETIC_MEMORY_ONLY_KEY');
  await page.getByRole('button', { name: '文本', exact: true }).click();
  assert.equal(await page.locator('.sqlite-preview').count(), 0);
  await page.getByRole('button', { name: 'SQLite', exact: true }).click();
  await panel.getByText('SQLCipher 密钥与兼容参数（仅当前视图内存）', { exact: true }).click();
  assert.equal(await panel.getByLabel('口令', { exact: true }).inputValue(), '');
  await observeReportIpc(app);
  await hold(app, 'files.sqliteSchema');
  await panel.getByRole('button', { name: '读取 SQLite 结构', exact: true }).click();
  await waitHeld(app);
  await page.getByRole('button', { name: '文本', exact: true }).click();
  await release(app);
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.sqlite-preview').count(), 0);
  assert.deepEqual(errors, []);
  await writeFile(
    join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', `sqlite-${version}-desktop.json`),
    JSON.stringify(
      {
        passed: true,
        checks: [
          'production Electron real CLI SQLite schema/WAL',
          'exact integer and BLOB size display',
          '50-row bounded pages and last-page control',
          'validated column sort and descending',
          'unmount clears SQLite view and credentials; late SQLite reply cannot restore it',
        ],
        newCollectionExecuted: false,
        encryptedAccepted: false,
        deletedRecoveryAccepted: false,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} finally {
  await app.close();
}
