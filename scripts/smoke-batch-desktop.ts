import { chooseEvidenceEntry } from './workbench-navigation';
/** Genuine Windows Electron/IPC/CLI; only OS chooser is redirected. */
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir, writeFile, readFile, open, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
const root = await mkdtemp(join(tmpdir(), 'mailuo-batch-ui-'));
const source = join(root, 'source');
await mkdir(source);
await mkdir(join(source, 'nested'));
for (let n = 0; n < 130; n++)
  await writeFile(join(source, `${String(n).padStart(3, '0')}.txt`), `BATCH_UI_${n}`);
await writeFile(join(source, 'nested/000.txt'), 'NESTED');
const largePath = join(source, '000-large.bin');
const largeFile = await open(largePath, 'wx');
await largeFile.truncate(2 * 1024 ** 3);
await largeFile.close();
const other = join(root, 'other-source');
await mkdir(other);
await writeFile(join(other, 'other.txt'), 'OTHER');
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const artifact = `artifacts/batch-cross-directory-${version}-desktop`;
const env = {
  ...process.env,
  MAILUO_DATA_ROOT: join(root, 'workspace'),
  MAILUO_LC_CLI:
    process.env.MAILUO_LC_CLI ??
    resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
let app = await electron.launch({
  args: [resolve('.'), '--user-data-dir=' + join(root, 'desktop-profile')],
  env,
});
let page = await app.firstWindow();
const errors: string[] = [];
const invoke = async (request: any): Promise<any> => {
  const response = await page.evaluate((r) => window.mailuo!.invoke(r), request);
  assert(response.ok, JSON.stringify(response));
  return response.data;
};
const waitBatch = async (mode: string, id?: string) => {
  for (let n = 0; n < 1200; n++) {
    const t = (await invoke({ operation: 'workspace.get' })).tasks.find(
      (t: any) => t.batch && t.title === mode && (!id || t.id === id),
    );
    if (t && !['running', 'cancelling'].includes(t.state)) return t;
    await page.waitForTimeout(50);
  }
  throw new Error('batch deadline');
};
try {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as any;
  }, source);
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('批量文件真实桌面验收');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await chooseEvidenceEntry(page, '打开原生检材');
  await page.getByRole('button', { name: '登记检材', exact: true }).click();
  for (let depth = 0; depth < 4; depth++) {
    await page.locator('tbody tr').first().waitFor();
    if (await page.getByLabel('勾选 000.txt', { exact: true }).count()) break;
    await page
      .locator('tbody tr')
      .filter({ has: page.getByRole('cell', { name: '文件夹', exact: true }) })
      .first()
      .click();
  }
  await page.getByLabel('全选当前页文件', { exact: true }).check();
  await page.getByText('已选 100 个文件', { exact: true }).waitFor();
  await page.getByRole('button', { name: '清空选择', exact: true }).click();
  await page.getByLabel('勾选 000.txt', { exact: true }).check();
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  await page.getByLabel('勾选 129.txt', { exact: true }).check();
  await page.getByText('已选 2 个文件', { exact: true }).waitFor();
  await page.getByLabel('筛选当前页').fill('not-found');
  await page.getByText('已选 2 个文件', { exact: true }).waitFor();
  await page.getByLabel('筛选当前页').fill('');
  await page.getByRole('cell', { name: 'nested', exact: true }).click();
  const nestedFile = page.getByLabel('勾选 000.txt', { exact: true });
  await nestedFile.check();
  await page.getByText('已选 3 个文件', { exact: true }).waitFor();
  await page.getByText('查看已选文件', { exact: false }).click();
  const picked = page.getByRole('list', { name: '已选文件', exact: true });
  await picked.getByRole('button', { name: /取消勾选 000\.txt.*nested/ }).click();
  assert(!(await nestedFile.isChecked()));
  await page.getByText('已选 2 个文件', { exact: true }).waitFor();
  await nestedFile.check();
  await picked.getByRole('button', { name: /取消勾选 000\.txt.*nested/ }).waitFor();
  await page.screenshot({ path: `${artifact}-selection.png` });
  await page.getByRole('button', { name: '批量 SHA-256', exact: true }).click();
  const hashed = await waitBatch('批量 SHA-256');
  assert.equal(hashed.state, 'succeeded');
  assert.equal(hashed.batch.succeeded, 3);
  await page.getByLabel('批量导出目录').fill(root);
  await page.getByRole('button', { name: '批量核验导出', exact: true }).click();
  const exported = await waitBatch('批量核验导出');
  assert.equal(exported.state, 'succeeded');
  const manifest = JSON.parse(await readFile(exported.batch.manifest, 'utf8'));
  const contents = [];
  for (const item of manifest.items) {
    const data = await readFile(item.operation.destination);
    contents.push(data.toString());
    assert.equal(createHash('sha256').update(data).digest('hex'), item.operation.result.sha256);
  }
  assert.deepEqual(contents.sort(), ['BATCH_UI_0', 'BATCH_UI_129', 'NESTED']);
  await page.getByRole('button', { name: '上级目录', exact: true }).click();
  await page.getByLabel('勾选 000.txt', { exact: true }).waitFor();
  assert(await page.getByLabel('勾选 000.txt', { exact: true }).isChecked());
  await page.getByText('已选 3 个文件', { exact: true }).waitFor();
  await page.getByRole('button', { name: '重新打开', exact: true }).click();
  await page.locator('.batch-toolbar').waitFor({ state: 'detached' });
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as any;
  }, other);
  await chooseEvidenceEntry(page, '打开原生检材');
  await page.getByRole('button', { name: '登记检材', exact: true }).click();
  await page
    .locator('.browser-sidebar')
    .getByRole('button', { name: 'other-source', exact: true })
    .waitFor();
  await page
    .locator('.browser-sidebar')
    .getByRole('button', { name: 'source', exact: true })
    .click();
  for (let depth = 0; depth < 4; depth++) {
    await page.locator('tbody tr').first().waitFor();
    if (await page.getByLabel('勾选 000-large.bin', { exact: true }).count()) break;
    await page
      .locator('tbody tr')
      .filter({ has: page.getByRole('cell', { name: '文件夹', exact: true }) })
      .first()
      .click();
  }
  await page.getByLabel('勾选 000-large.bin', { exact: true }).check();
  await page.getByRole('button', { name: '批量 SHA-256', exact: true }).click();
  const running = (await invoke({ operation: 'workspace.get' })).tasks.find(
    (t: any) => t.batch && t.title === '批量 SHA-256' && t.id !== hashed.id,
  );
  assert.equal(running.state, 'running', 'switch occurs while the real 2 GiB hash is running');
  await page
    .locator('.browser-sidebar')
    .getByRole('button', { name: 'other-source', exact: true })
    .click();
  await page.locator('.batch-toolbar').waitFor({ state: 'detached' });
  const afterSwitch = await waitBatch('批量 SHA-256', running.id);
  assert.equal(afterSwitch.id, running.id);
  assert.equal(afterSwitch.state, 'succeeded');
  await page.getByRole('button', { name: /任务中心/ }).click();
  await page
    .locator('.task-row')
    .filter({ hasText: '批量核验导出' })
    .getByText('3 / 3 已处理', { exact: false })
    .waitFor();
  await page.screenshot({ path: `${artifact}.png` });
  const workspace = await invoke({ operation: 'workspace.get' });
  const history = await invoke({ operation: 'files.operations', caseId: workspace.cases[0].id });
  assert.equal(history.total, 7);
  await app.close();
  app = await electron.launch({
    args: [resolve('.'), '--user-data-dir=' + join(root, 'desktop-profile')],
    env,
  });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('heading', { name: '批量文件真实桌面验收', exact: true }).waitFor();
  const restored = await invoke({ operation: 'files.operations', caseId: workspace.cases[0].id });
  assert.equal(restored.total, 7);
  assert(restored.items.every((r: any) => r.batch));
  assert.deepEqual(errors, []);
  const report = {
    passed: true,
    version,
    root,
    pageErrors: errors,
    checks: [
      'cross-directory and cross-page selection; same-name files distinguished, review removal and filter retention',
      'real batch hash and verified export/manifest for root and nested files',
      'reopen clears selection; switching evidence during real 2 GiB hash clears selection without cancelling batch',
      'task counts and individual SQLite history survive actual Electron restart',
    ],
    scope: 'Real Electron/preload/SQLite/resident CLI on owned directory; only OS chooser mocked',
  };
  await writeFile(`${artifact}.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} catch (error) {
  await page.screenshot({ path: `${artifact}-failure.png` }).catch(() => {});
  throw error;
} finally {
  await app.close();
  await unlink(largePath);
}
