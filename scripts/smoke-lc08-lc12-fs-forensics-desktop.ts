import {
  chooseEvidenceEntry,
  dockTab,
  openDockTab,
  openInspectorTab,
} from './workbench-navigation';
/** Exercise the workbench against the production Electron and the pinned native CLI. */
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { join, resolve } from 'node:path';
import { makeFilesystemFixtures, sha256, sourceHashes } from './lc08-lc12-fixtures';
import { hold, observeReportIpc, release, waitHeld } from '../tests/report-ipc-timing';

assert(process.env.MAILUO_LC_CLI, 'Set MAILUO_LC_CLI to the fixed LovelyCarve CLI');
const f = await makeFilesystemFixtures('desktop');
console.log(f.root);
const before = await sourceHashes(f.sources);
const env = { ...process.env, MAILUO_DATA_ROOT: f.workspace } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [resolve('.'), `--user-data-dir=${join(f.root, 'profile')}`],
  env,
});
const page = await app.firstWindow();
page.setDefaultTimeout(25_000);
const pageErrors: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
const cell = (name: string) => page.locator('.files-page').getByRole('cell', { name, exact: true });
const button = (name: string) => page.getByRole('button', { name, exact: true });
const streams = page.getByRole('region', { name: '命名数据流', exact: true });
const journal = page.getByRole('region', { name: 'ext4 jbd2 日志', exact: true });
async function add(path: string) {
  await app.evaluate(({ dialog }, evidencePath) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [evidencePath],
    })) as typeof dialog.showOpenDialog;
  }, path);
  await chooseEvidenceEntry(page, '打开原生检材');
  await button('登记检材').click();
  await cell('分区0').click();
}
try {
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await button('创建案件').first().click();
  await page.getByLabel('案件名称').fill('LC08 / LC12 合成检材');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await button('检材分析').click();
  await add(f.ads);
  await cell('file-with-12345').click();
  await openInspectorTab(page, '数据流');
  await streams.getByRole('button', { name: /note.*驻留/ }).click();
  await streams
    .getByLabel('数据流预览', { exact: true })
    .getByText(/合成 ADS.*字面量/)
    .waitFor();
  const source = streams.getByRole('region', { name: '来源定位' });
  assert.match(await source.innerText(), /命名数据流\s*note/);
  assert.match(await source.innerText(), /节点 ID\s*ntfs:part:0:65/);
  await streams.getByRole('button', { name: /binary.*驻留/ }).click();
  await streams.getByText(/文本含无效 UTF-8/).waitFor();
  await streams.getByRole('button', { name: '流十六进制', exact: true }).click();
  assert.match(
    await streams.getByLabel('数据流预览', { exact: true }).innerText(),
    /42 00 ff 80 45 4e 44/,
  );

  await streams.getByRole('button', { name: /large.*非驻留/ }).click();
  await streams.getByText(/预览不完整/).waitFor();
  await streams.getByRole('button', { name: '流十六进制', exact: true }).click();
  await streams.getByRole('button', { name: '下一页', exact: true }).click();
  assert.match(await streams.getByLabel('数据流预览', { exact: true }).innerText(), /^00000400/);

  await streams.getByRole('button', { name: /note.*驻留/ }).click();
  const destination = join(f.output, 'desktop.note');
  await streams.getByLabel('数据流导出目标').fill(destination);
  await streams.getByRole('button', { name: '导出数据流', exact: true }).click();
  const oracleHash = await sha256(join(f.oracle, 'note'));
  await streams.getByText(oracleHash, { exact: true }).waitFor();
  assert.equal(await sha256(destination), oracleHash);
  await streams.getByText(oracleHash, { exact: true }).scrollIntoViewIfNeeded();
  await page.locator('.inspector-pane').screenshot({ path: join(f.root, 'ads.png') });

  await observeReportIpc(app);
  await hold(app, 'files.streamPreview');
  await streams.getByRole('button', { name: /binary.*驻留/ }).click();
  await waitHeld(app);
  await cell('empty-file').click();
  await release(app);
  await streams.getByText('此文件没有命名数据流。', { exact: true }).waitFor();
  assert.equal(await streams.getByLabel('数据流预览', { exact: true }).count(), 0);
  await openDockTab(page, 'NTFS 时间线');
  assert.equal(await dockTab(page, 'ext4 日志').getAttribute('aria-disabled'), 'true');

  await add(f.ext4);
  await cell('sample').click();
  await button('目录统计').click();
  const stats = page.getByRole('dialog', { name: '目录统计' });
  await stats
    .getByText(/24.*字节|24 B/)
    .first()
    .waitFor();
  assert.match(await stats.innerText(), /文件数\s*4/);
  assert.match(await stats.innerText(), /子目录数\s*3/);
  await stats.screenshot({ path: join(f.root, 'dir-stats.png') });
  await page.keyboard.press('Escape');
  await stats.waitFor({ state: 'hidden' });
  await button('上级目录').click();
  await cell('many').click();
  await button('目录统计').click();
  await stats.getByText(/20,000.*子集/).waitFor();
  await page.keyboard.press('Escape');

  await openDockTab(page, 'ext4 日志');
  await journal.getByText('发现的提交事务', { exact: true }).waitFor();
  assert.match(await journal.innerText(), /发现的提交事务\s*3/);
  await journal.getByRole('cell', { name: '400', exact: true }).waitFor();
  await journal.getByRole('button', { name: '下一页', exact: true }).click();
  await journal.getByRole('cell', { name: '433', exact: true }).waitFor();
  assert.equal(await journal.getByRole('cell', { name: '400', exact: true }).count(), 0);
  await journal.getByRole('button', { name: '上一页', exact: true }).click();
  await journal.getByRole('cell', { name: '400', exact: true }).waitFor();
  await journal.getByText(/按块引用查看事务序列/).click();
  await journal.getByRole('cell', { name: '400', exact: true }).scrollIntoViewIfNeeded();
  await page
    .getByRole('region', { name: '检材工具面板' })
    .screenshot({ path: join(f.root, 'ext4-journal.png') });

  await add(f.noJournal);
  await openDockTab(page, 'ext4 日志');
  await journal
    .getByRole('alert')
    .getByText(/no internal journal/i)
    .waitFor();
  await cell('lost+found').waitFor();
  assert.deepEqual(pageErrors, []);
  console.log(
    'Production Electron: ADS provenance / content / export, stale response ignored, directory cap, native ext4 cursor navigation and unsupported states; 0 pageErrors',
  );
} finally {
  await app.close();
  assert.deepEqual(await sourceHashes(f.sources), before, 'Synthetic source SHA-256 changed');
}
