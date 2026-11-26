import { openInspectorTab } from './workbench-navigation';
/** Real production Electron Realm view over pinned official corpus, including late-response isolation. */
import { _electron as electron } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { observeReportIpc, hold, waitHeld, release } from '../tests/report-ipc-timing';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  meta = JSON.parse(
    await readFile(
      join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', `realm-${version}-native.json`),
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
    .getByRole('button', { name: 'REALM OFFICIAL CORPUS ACCEPTANCE', exact: true })
    .click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.locator('.browser-sidebar .tree-item').first().click();
  await page.locator('td[aria-label]').first().waitFor();
  for (
    let depth = 0;
    depth < 3 && !(await page.locator('td[aria-label="consistency_full_1.realm"]').count());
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
  await page.locator('td[aria-label="consistency_full_1.realm"]').click();
  await openInspectorTab(page, 'Realm');
  const panel = page.locator('.realm-preview');
  await panel.getByRole('button', { name: '读取 Realm 结构', exact: true }).click();
  await panel.getByLabel('Realm 表', { exact: true }).waitFor();
  await panel.getByLabel('Realm 表', { exact: true }).selectOption('0');
  await panel.locator('.realm-rows').waitFor();
  assert.equal(await panel.locator('tbody tr').count(), 50);
  await panel.getByRole('button', { name: '定位 Realm 第 0 行', exact: true }).click();
  const source = panel.getByRole('region', { name: '来源定位' });
  assert.match(await source.innerText(), /仅逻辑定位[\s\S]*Realm 表记录/);
  await source.getByLabel('来源定位字段').selectOption({ index: 1 });
  assert.match(await source.innerText(), /字段序号（从 0 起）/);
  await panel.getByRole('button', { name: '定位 Realm 第 0 行', exact: true }).click();
  assert(
    (await panel.locator('.realm-rows').innerText()).includes(
      '1970-01-01T00:02:03.000000456+00:00',
    ),
  );
  await panel.getByRole('button', { name: '下一页 Realm', exact: true }).click();
  await page.waitForFunction(() =>
    document.querySelector('.realm-rows')?.textContent?.includes('返回偏移 50'),
  );
  assert.equal(await panel.locator('tbody tr').count(), 50);
  await panel.screenshot({ path: join(meta.root, 'realm-public-corpus-preview.png') });
  await observeReportIpc(app);
  await hold(app, 'files.realmRows');
  await panel.getByRole('button', { name: '下一页 Realm', exact: true }).click();
  await waitHeld(app);
  await page.locator('td[aria-label="consistency_full_0.realm"]').click();
  await release(app);
  await page.waitForTimeout(100);
  assert.equal(await panel.locator('.realm-rows').count(), 0);
  await panel.getByRole('button', { name: '读取 Realm 结构', exact: true }).click();
  await panel.getByLabel('Realm 表', { exact: true }).selectOption('0');
  await panel.locator('.realm-rows').waitFor();
  assert.equal(await panel.locator('tbody tr').count(), 10);
  assert(await panel.getByRole('button', { name: '下一页 Realm', exact: true }).isDisabled());
  assert.deepEqual(errors, []);
  await writeFile(
    join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', `realm-${version}-desktop.json`),
    JSON.stringify(
      {
        passed: true,
        caseId: meta.caseId,
        evidenceId: meta.evidenceId,
        corpusCommit: meta.corpusCommit,
        sampleSha256: meta.results.map((r: any) => ({ name: r.name, sha256: r.sha256 })),
        checks: [
          'production Electron native Realm schema and 300-row corpus',
          'bounded 50-row display and next page',
          'native timestamp string kept',
          'late Realm page cannot overwrite another file',
          '10-row final-page control',
        ],
        parserOracleAvailable: false,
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
