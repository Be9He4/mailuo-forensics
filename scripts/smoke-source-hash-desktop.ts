import { chooseEvidenceEntry, openDockTab } from './workbench-navigation';
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { syntheticFat12 } from './synthetic-fat12';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const root = await mkdtemp(join(tmpdir(), 'mailuo-source-ui-')),
  source = join(root, 'source.img'),
  bytes = syntheticFat12([Buffer.from('SOURCE_UI')]);
await writeFile(source, bytes);
const expected = createHash('sha256').update(bytes).digest('hex');
const env = {
  ...process.env,
  MAILUO_DATA_ROOT: join(root, 'workspace'),
  MAILUO_LC_CLI:
    process.env.MAILUO_LC_CLI ??
    resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
let app = await electron.launch({ args: [resolve('.')], env }),
  page = await app.firstWindow();
const errors: string[] = [];
const invoke = async (request: any): Promise<any> => {
  const r = await page.evaluate((r) => window.mailuo!.invoke(r), request);
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
try {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as any;
  }, source);
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('源文件哈希桌面验收');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await chooseEvidenceEntry(page, '打开原生检材');
  await page.getByRole('button', { name: '登记检材', exact: true }).click();
  await page.getByRole('button', { name: '源文件 SHA-256', exact: true }).click();
  let task: any;
  for (let n = 0; n < 600; n++) {
    task = (await invoke({ operation: 'workspace.get' })).tasks.find((t: any) => t.evidenceHash);
    if (task && !['running', 'cancelling'].includes(task.state)) break;
    await page.waitForTimeout(20);
  }
  assert.equal(task.state, 'succeeded', JSON.stringify(task));
  assert.equal(task.result, expected);
  await openDockTab(page, '检材记录');
  await page.getByText('源文件 SHA-256（物理字节） · succeeded', { exact: true }).waitFor();
  await page.screenshot({ path: `artifacts/source-hash-${version}-desktop.png`, fullPage: true });
  await app.close();
  app = await electron.launch({ args: [resolve('.')], env });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await openDockTab(page, '检材记录');
  await page.getByText('源文件 SHA-256（物理字节） · succeeded', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  await writeFile(
    `artifacts/source-hash-${version}-desktop.json`,
    JSON.stringify(
      {
        passed: true,
        root,
        pageErrors: errors,
        checks: [
          'actual physical SHA256 button with no file selection',
          'independent physical-byte hash and explicit scope',
          'completed hash/time visible after Electron restart',
        ],
        task,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, root }));
} finally {
  await app.close();
}
