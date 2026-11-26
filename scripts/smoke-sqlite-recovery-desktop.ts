import { openInspectorTab } from './workbench-navigation';
/** Production Electron: native recovered candidates and corrected SQLCipher key on one node. */
import { _electron as electron } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const meta = JSON.parse(
  await readFile(
    join(
      process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts',
      `sqlite-${version}-recovery-native.json`,
    ),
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
    .getByRole('button', { name: 'SYNTHETIC SQLITE RECOVERY CIPHER', exact: true })
    .click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.locator('.browser-sidebar .tree-item').first().click();
  await page.locator('td[aria-label]').first().waitFor();
  for (
    let depth = 0;
    depth < 3 && !(await page.locator('td[aria-label="deleted.sqlite"]').count());
    depth++
  ) {
    const first = page.locator('td[aria-label]').first(),
      old = await first.getAttribute('aria-label');
    await first.click();
    await page.waitForFunction(
      (old) => document.querySelector('td[aria-label]')?.getAttribute('aria-label') !== old,
      old,
    );
  }
  await page.locator('td[aria-label="deleted.sqlite"]').click();
  await openInspectorTab(page, 'SQLite');
  const panel = page.locator('.sqlite-preview');
  await panel.getByRole('button', { name: '读取恢复候选', exact: true }).click();
  await panel.locator('.sqlite-recovery').waitFor();
  assert.equal(await panel.locator('.sqlite-recovery tbody tr').count(), 50);
  assert((await panel.locator('.sqlite-recovery').innerText()).includes('原生偏移'));
  await panel.getByRole('button', { name: '定位', exact: true }).first().click();
  const source = panel.getByRole('region', { name: '来源定位' });
  assert.match(await source.innerText(), /仅逻辑定位[\s\S]*SQLite 恢复候选/);
  await source.getByLabel('来源定位字段').selectOption('0');
  assert.match(await source.innerText(), /字段序号（从 0 起）[\s\S]*0/);
  await panel.getByRole('button', { name: '定位', exact: true }).first().click();
  await panel.getByRole('button', { name: '下一页候选', exact: true }).click();
  await panel.getByRole('button', { name: '下一页候选', exact: true }).click();
  assert.equal(
    await panel.locator('.sqlite-recovery tbody tr').count(),
    meta.returnedCandidates - 100,
  );
  assert(await panel.getByRole('button', { name: '下一页候选', exact: true }).isDisabled());
  await panel.screenshot({
    path: join(
      process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts',
      `sqlite-${version}-recovery-synthetic.png`,
    ),
  });
  await page.locator('td[aria-label="enc_v4.db"]').click();
  await openInspectorTab(page, 'SQLite');
  assert.equal(await panel.locator('.sqlite-recovery').count(), 0);
  await panel.getByLabel('已确认来源为 SQLCipher').check();
  await panel.getByRole('button', { name: '读取 SQLite 结构', exact: true }).click();
  await panel.getByRole('alert').getByText('未能解锁 SQLCipher 数据库').waitFor();
  await panel.getByText('SQLCipher 密钥与兼容参数（仅当前视图内存）', { exact: true }).click();
  await panel.getByLabel('口令', { exact: true }).fill('SYNTHETIC_WRONG_KEY');
  await panel.getByRole('button', { name: '读取 SQLite 结构', exact: true }).click();
  await panel.getByRole('alert').getByText('未能解锁 SQLCipher 数据库').waitFor();
  await panel.getByLabel('口令', { exact: true }).fill('correct horse battery staple');
  await panel.getByRole('button', { name: '读取 SQLite 结构', exact: true }).click();
  await panel.getByLabel('SQLite 表', { exact: true }).waitFor();
  assert((await panel.innerText()).includes('已解密 true'));
  await panel.getByLabel('SQLite 表', { exact: true }).selectOption('t');
  await panel.locator('.sqlite-rows').waitFor();
  assert((await panel.locator('.sqlite-rows').innerText()).includes('alpha'));
  assert.equal(await panel.locator('.sqlite-rows tbody tr').count(), 3);
  assert.deepEqual(errors, []);
  await writeFile(
    join(
      process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts',
      `sqlite-${version}-recovery-desktop.json`,
    ),
    JSON.stringify(
      {
        passed: true,
        checks: [
          'real CLI recovery metadata/candidates in production Electron',
          'candidate display bounded to 50 with last page',
          'switching files clears recovery data',
          'missing key -> wrong key -> correct key on same selected node',
          'actual encrypted table rows displayed',
        ],
        allKnownDeletedRecovered: false,
        newCollectionExecuted: false,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} finally {
  await app.close();
}
