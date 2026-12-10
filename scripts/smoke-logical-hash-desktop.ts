import { chooseEvidenceEntry, openDockTab } from './workbench-navigation';
/** Actual Electron buttons, original VHDX logical scope, task switching and restart history. */
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { mkdtemp, writeFile, readFile, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { syntheticFat12 } from './synthetic-fat12';
import { createHash } from 'node:crypto';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const oracle = JSON.parse(
  await readFile(
    process.env.MAILUO_LOGICAL_HASH_ORACLES ?? `artifacts/logical-hash-${version}-oracles.json`,
    'utf8',
  ),
).rows.find((r: any) => r.algorithm === 'xts256' && r.container === 'dynamic');
const source = oracle.path;
const root = await mkdtemp(join(tmpdir(), 'mailuo-logical-ui-')),
  large = join(root, 'large.img');
const prefix = syntheticFat12([Buffer.from('LOGICAL_UI_LARGE')]);
await writeFile(large, prefix);
const file = await open(large, 'r+');
await file.truncate(2 * 1024 ** 3);
await file.close();
const expectedLarge = createHash('sha256').update(prefix),
  zero = Buffer.alloc(1024 ** 2);
let remaining = 2 * 1024 ** 3 - prefix.length;
while (remaining) {
  const n = Math.min(remaining, zero.length);
  expectedLarge.update(zero.subarray(0, n));
  remaining -= n;
}
const largeSha = expectedLarge.digest('hex');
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
  }),
  page = await app.firstWindow();
const errors: string[] = [];
const invoke = async (request: any): Promise<any> => {
  const r = await page.evaluate((r) => window.mailuo!.invoke(r), request);
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
async function wait(id: string) {
  for (let n = 0; n < 1200; n++) {
    const t = (await invoke({ operation: 'workspace.get' })).tasks.find((t: any) => t.id === id);
    if (t && !['queued', 'running', 'cancelling'].includes(t.state)) return t;
    await page.waitForTimeout(30);
  }
  throw new Error('logical UI deadline');
}
async function clickHash(name: string) {
  const before = new Set(
    (await invoke({ operation: 'workspace.get' })).tasks.map((t: any) => t.id),
  );
  if (name === '逻辑磁盘 SHA-256') await page.getByRole('button', { name: '更多目录操作' }).click();
  await page.getByRole('button', { name, exact: true }).click();
  if (name === '逻辑磁盘 SHA-256') await page.keyboard.press('Escape');
  for (let attempt = 0; attempt < 300; attempt++) {
    const task = (await invoke({ operation: 'workspace.get' })).tasks.find(
      (t: any) => t.evidenceHash && !before.has(t.id),
    );
    if (task && task.state !== 'queued') return task;
    await page.waitForTimeout(30);
  }
  throw new Error(`No task admitted for ${name}`);
}
async function register(path: string) {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as any;
  }, path);
  await chooseEvidenceEntry(page, '打开原生检材');
  await page.getByRole('button', { name: '登记检材', exact: true }).click();
}
try {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('逻辑磁盘哈希桌面验收');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await register(source);
  const tasks: any[] = [];
  for (const [button, expected] of [
    ['源文件 SHA-256', oracle.physicalSha256],
    ['逻辑磁盘 SHA-256', oracle.logicalSha256],
  ]) {
    const started = await clickHash(button);
    const done = await wait(started.id);
    assert.equal(done.state, 'succeeded', JSON.stringify(done));
    assert.equal(done.result, expected);
    tasks.push(done);
  }
  assert.notEqual(tasks[0].result, tasks[1].result);
  assert.equal(tasks[1].total, oracle.logicalBytes);
  await page.getByRole('button', { name: '更多目录操作' }).click();
  assert.equal(
    await page.getByRole('button', { name: '逻辑磁盘 SHA-256', exact: true }).getAttribute('title'),
    '整个原始磁盘；加密分区保留密文',
  );
  await page.keyboard.press('Escape');
  await openDockTab(page, '检材记录');
  await page.getByText('源文件 SHA-256（物理字节） · succeeded', { exact: true }).waitFor();
  await page
    .getByText('逻辑磁盘 SHA-256（整个原始磁盘，密文） · succeeded', { exact: true })
    .waitFor();
  const toolbar = await page.locator('.directory-tools').boundingBox();
  assert(toolbar);
  for (const button of await page.locator('.directory-tools > button').all()) {
    const bounds = await button.boundingBox();
    assert(bounds);
    assert(
      bounds.y >= toolbar.y && bounds.y + bounds.height <= toolbar.y + toolbar.height + 1,
      'wrapped controls stay inside toolbar',
    );
  }
  await page.screenshot({ path: `artifacts/logical-hash-${version}-desktop.png`, fullPage: true });
  await register(large);
  const started = await clickHash('逻辑磁盘 SHA-256');
  assert.equal(started.state, 'running', 'must switch during actual logical hash');
  await page
    .locator('.browser-sidebar')
    .getByRole('button', { name: 'dynamic.vhdx', exact: true })
    .click();
  const big = await wait(started.id);
  assert.equal(big.state, 'succeeded', JSON.stringify(big));
  assert.equal(big.result, largeSha);
  assert.notEqual(big.evidenceId, tasks[1].evidenceId);
  await page.getByRole('button', { name: '更多目录操作' }).click();
  await page.getByRole('button', { name: '逻辑磁盘 SHA-256', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await app.close();
  app = await electron.launch({
    args: [resolve('.'), '--user-data-dir=' + join(root, 'desktop-profile')],
    env,
  });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page
    .locator('.browser-sidebar')
    .getByRole('button', { name: 'dynamic.vhdx', exact: true })
    .click();
  await openDockTab(page, '检材记录');
  await page
    .getByText('逻辑磁盘 SHA-256（整个原始磁盘，密文） · succeeded', { exact: true })
    .waitFor();
  const restored = await invoke({
    operation: 'evidence.operations',
    evidenceId: tasks[1].evidenceId,
  });
  assert.equal(restored.total, 2);
  assert.equal(
    restored.items.find((r: any) => r.id === tasks[1].id).finishedAt,
    tasks[1].evidenceOperation.finishedAt,
  );
  assert.deepEqual(errors, []);
  await writeFile(
    `artifacts/logical-hash-${version}-desktop.json`,
    JSON.stringify(
      {
        passed: true,
        root,
        pageErrors: errors,
        checks: [
          'actual physical and logical buttons; dynamic VHDX hashes and byte scopes differ as expected',
          'original whole-disk encrypted scope visible',
          'switch during actual 2GiB logical hash keeps task/evidence binding and matches independent hash',
          'both completed scopes and original time survive Electron restart',
        ],
        tasks,
        big,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, root }));
} finally {
  await app.close();
  await unlink(large);
}
