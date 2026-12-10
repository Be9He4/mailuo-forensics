import {
  chooseEvidenceEntry,
  openInspectorTab,
  openPreviewProvenance,
} from './workbench-navigation';
import { execFileSync } from 'node:child_process';
/** Actual Electron window/preload/IPC/CLI. All sources are owned synthetic files. */
import { _electron as electron, type Page } from 'playwright';
import { mkdtemp, mkdir, cp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
const version = JSON.parse(await readFile(resolve('package.json'), 'utf8')).version as string;
const vhdx = process.argv.includes('--vhdx');
const matrix = process.argv.includes('--matrix');
const artifact = `bitlocker-${version}${matrix ? '-matrix' : ''}${vhdx ? '-fixed-vhdx' : ''}`;
const root = await mkdtemp(join(tmpdir(), 'mailuo-bde-desktop-')),
  source = join(root, vhdx ? 'encrypted.vhdx' : 'encrypted.img');
execFileSync('python', [
  resolve(vhdx ? 'scripts/synthetic-bitlocker-vhdx.py' : 'scripts/synthetic-bitlocker.py'),
  join(root, 'fixture'),
  ...(matrix ? ['--matrix'] : []),
  ...(process.platform === 'win32' && !matrix ? ['--extra-recovery-protectors'] : []),
]);
await cp(
  join(
    root,
    vhdx
      ? 'fixture/encrypted.vhdx'
      : matrix
        ? 'fixture/three-bitlocker.img'
        : 'fixture/two-bitlocker.img',
  ),
  source,
);
const env = {
  ...process.env,
  MAILUO_DATA_ROOT: join(root, 'work'),
  MAILUO_LC_CLI:
    process.env.MAILUO_LC_CLI ??
    resolve(
      'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli' +
        (process.platform === 'win32' ? '.exe' : ''),
    ),
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
let app: Awaited<ReturnType<typeof electron.launch>> | undefined, page: Page;
const errors: string[] = [],
  checks: string[] = [];
const invoke = async (r: any): Promise<any> => {
  const v = await page.evaluate((r) => window.mailuo!.invoke(r), r);
  assert(v.ok, JSON.stringify(v));
  return v.data;
};
async function terminal(predicate: (t: any) => boolean) {
  for (let i = 0; i < 1000; i++) {
    const t = (await invoke({ operation: 'workspace.get' })).tasks.find(predicate);
    if (t && !['running', 'cancelling'].includes(t.state)) return t;
    await page.waitForTimeout(50);
  }
  throw new Error('desktop task deadline');
}
async function launch() {
  app = await electron.launch({
    args: [resolve('.'), '--user-data-dir=' + join(root, 'desktop-profile')],
    cwd: resolve('.'),
    env,
  });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
}
async function unlock() {
  await page.getByLabel('BitLocker 恢复密码').fill(Array(8).fill('111111').join('-'));
  await page.getByRole('button', { name: '解锁分区', exact: true }).click();
  assert.equal(
    await page
      .getByLabel('BitLocker 恢复密码')
      .inputValue()
      .catch(() => ''),
    '',
  );
  await page.getByText('索引就绪', { exact: false }).waitFor();
}
try {
  await launch();
  await page!.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page!.getByLabel('案件名称').fill('BitLocker Electron 合成验收');
  await page!.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page!.getByRole('button', { name: '检材分析', exact: true }).click();
  await app!.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, source);
  await chooseEvidenceEntry(page!, '打开原生检材');
  await page!.getByRole('button', { name: '登记检材', exact: true }).click();
  const selector = page!.getByLabel('当前分区');
  await selector.waitFor();
  const first = await selector.locator('option').nth(1).getAttribute('value');
  assert(first);
  await selector.selectOption(first);
  await page!.getByLabel('BitLocker 恢复密码').fill(Array(8).fill('333333').join('-'));
  await page!.getByRole('button', { name: '解锁分区', exact: true }).click();
  await page!.getByRole('alert').filter({ hasText: 'BitLocker 解锁失败' }).waitFor();
  assert.equal(await page!.getByLabel('BitLocker 恢复密码').inputValue(), '');
  await unlock();
  await page!.getByText(version, { exact: true }).waitFor();
  await page!
    .getByRole('region', { name: 'BitLocker 分区解锁' })
    .screenshot({ path: resolve(`artifacts/${artifact}-panel.png`) });
  const row = page!.locator('table.data-table tbody tr').filter({ hasText: 'file-with-12345' });
  await row.click();
  await openPreviewProvenance(page!);
  await page!.locator('.preview-source').filter({ hasText: 'BitLocker 解锁文件' }).waitFor();
  await openInspectorTab(page!, '属性与时间');
  await page!.getByRole('button', { name: 'SHA-256', exact: true }).click();
  assert.equal((await terminal((t) => t.fileOperation?.mode === 'hash')).state, 'succeeded');
  const destination = join(root, 'out.bin');
  await page!.getByRole('button', { name: '导出…', exact: true }).click();
  await page!.getByLabel('导出目标').fill(destination);
  await page!.getByRole('button', { name: '导出文件', exact: true }).click();
  assert.equal(
    (await terminal((t) => t.fileOperation?.destination === destination)).state,
    'succeeded',
  );
  assert.equal((await readFile(destination)).toString(), '12345');
  let panel = page!.getByRole('region', { name: '原生检材搜索' });
  await panel.getByLabel('搜索类型').selectOption('content');
  await panel.getByLabel('搜索关键词').fill('12345');
  await panel.getByRole('button', { name: '搜索', exact: true }).click();
  await panel.getByRole('button', { name: '查看命中', exact: true }).first().click();
  await openInspectorTab(page!, '文本');
  await page!.getByLabel('命中文本窗口').locator('mark').first().waitFor();
  checks.push(
    'password failure and cleared input; unlock/index; file browse/hash/export; scoped content search/text locate',
  );
  await page!.screenshot({
    path: resolve(`artifacts/${artifact}-desktop.png`),
    fullPage: true,
  });
  const second = await selector.locator('option').nth(2).getAttribute('value');
  assert(second);
  await selector.selectOption(second);
  panel = page!.getByRole('region', { name: '原生检材搜索' });
  await panel.getByText('搜索历史', { exact: true }).click();
  await panel.getByRole('button', { name: '查看命中列表', exact: true }).first().click();
  await panel.getByRole('button', { name: '查看命中', exact: true }).first().click();
  await panel.getByText('请先选择并解锁历史记录对应的分区', { exact: false }).waitFor();
  await page!.getByRole('button', { name: '重新打开', exact: true }).click();
  await page!.getByLabel('当前分区').waitFor();
  await page!.getByLabel('当前分区').selectOption(first);
  await page!.getByLabel('BitLocker 恢复密码').waitFor();
  await app!.close();
  await launch();
  await page!.getByRole('button', { name: '检材分析', exact: true }).click();
  await page!.getByLabel('当前分区').selectOption(first);
  await page!.getByLabel('BitLocker 恢复密码').waitFor();
  await unlock();
  checks.push('partition switch isolates historical locate; reopen and restart relock; re-unlock');
  const ordinary = join(root, 'ordinary');
  await mkdir(ordinary);
  await writeFile(join(ordinary, 'plain-only.txt'), 'normal');
  const w = await invoke({ operation: 'workspace.get' });
  const ordinaryEvidence = await invoke({
    operation: 'evidence.addNative',
    caseId: w.cases[0].id,
    path: ordinary,
  });
  const oldTasks = w.tasks.map((t: any) => t.id);
  await page!.getByLabel('当前分区').selectOption(second);
  await page!.getByLabel('BitLocker 恢复密码').fill(Array(8).fill('222222').join('-'));
  await page!.getByRole('button', { name: '解锁分区', exact: true }).click();
  const inFlight = (await invoke({ operation: 'workspace.get' })).tasks.find(
    (t: any) => t.unlock && !oldTasks.includes(t.id),
  );
  assert(inFlight && ['running', 'cancelling'].includes(inFlight.state));
  await page!.locator('.browser-sidebar .tree-item').filter({ hasText: 'ordinary' }).click();
  const normalListing = await invoke({
    operation: 'files.list',
    evidenceId: ordinaryEvidence.id,
    path: '',
  });
  await page!
    .locator('table.data-table tbody tr')
    .filter({ hasText: normalListing.items[0].name })
    .waitFor();
  assert.equal(
    await page!.locator('table.data-table tbody tr').filter({ hasText: 'file-with-12345' }).count(),
    0,
  );
  assert.equal((await terminal((t) => t.id === inFlight.id)).state, 'succeeded');
  assert.equal(await page!.getByLabel('当前分区').count(), 0);
  await page!
    .locator('.browser-sidebar .tree-item')
    .filter({ hasText: vhdx ? 'encrypted.vhdx' : 'encrypted.img' })
    .click();
  assert.equal(await page!.getByLabel('当前分区').inputValue(), second);
  await page!
    .getByRole('region', { name: '原生检材搜索' })
    .locator('.search-scope')
    .filter({ hasText: ` · 卷 part:${second} · ` })
    .waitFor();
  await page!.getByRole('button', { name: '重新打开', exact: true }).click();
  await page!.getByLabel('当前分区').selectOption(first);
  const beforeCancel = (await invoke({ operation: 'workspace.get' })).tasks.map((t: any) => t.id);
  await page!.getByLabel('BitLocker 恢复密码').fill(Array(8).fill('111111').join('-'));
  await page!.getByRole('button', { name: '解锁分区', exact: true }).click();
  await page!.getByRole('button', { name: '取消解锁', exact: true }).click();
  assert.equal(
    (await terminal((t) => t.unlock && !beforeCancel.includes(t.id))).state,
    'cancelled',
  );
  await page!.getByLabel('BitLocker 恢复密码').waitFor();
  checks.push(
    'switch evidence during actual unlock does not replace new UI; return restores selected search scope; native-acknowledged cancel',
  );

  if (matrix) {
    for (const [index, algorithm] of ['AES-128-CBC', 'AES-XTS-128', 'AES-XTS-256'].entries()) {
      const value = await page!
        .getByLabel('当前分区')
        .locator('option')
        .nth(index + 1)
        .getAttribute('value');
      assert(value);
      await page!.getByLabel('当前分区').selectOption(value);
      const beforeTasks = (await invoke({ operation: 'workspace.get' })).tasks.map(
        (t: any) => t.id,
      );
      await page!.getByLabel('BitLocker 恢复密码').fill(
        Array(8)
          .fill(String((index + 1) * 111111))
          .join('-'),
      );
      await page!.getByRole('button', { name: '解锁分区', exact: true }).click();
      const t = await terminal((t) => t.unlock && !beforeTasks.includes(t.id));
      assert.equal(t.state, 'succeeded');
      await page!.getByText('索引就绪', { exact: false }).waitFor();
      await page!
        .locator('table.data-table tbody tr')
        .filter({ hasText: 'file-with-12345' })
        .click();
      await openInspectorTab(page!, '属性与时间');
      await page!.getByRole('button', { name: 'SHA-256', exact: true }).click();
      assert.equal(
        (await terminal((t) => t.fileOperation?.mode === 'hash' && !beforeTasks.includes(t.id)))
          .state,
        'succeeded',
      );
      const output = join(root, `matrix-${index}.bin`);
      await page!.getByRole('button', { name: '导出…', exact: true }).click();
      await page!.getByLabel('导出目标').fill(output);
      await page!.getByRole('button', { name: '导出文件', exact: true }).click();
      assert.equal(
        (await terminal((t) => t.fileOperation?.destination === output)).state,
        'succeeded',
      );
      assert.equal((await readFile(output)).toString(), '12345');
      const deleted = page!.locator('table.data-table tbody tr').filter({ hasText: 'empty-file' });
      await deleted.getByText('已删除', { exact: true }).waitFor();
      await deleted.click();
      const search = page!.getByRole('region', { name: '原生检材搜索' });
      for (const mode of ['name', 'content']) {
        await search.getByLabel('搜索类型').selectOption(mode);
        await search.getByLabel('搜索关键词').fill(mode === 'name' ? 'file-with-12345' : '12345');
        await search.getByRole('button', { name: '搜索', exact: true }).click();
        await search.getByRole('button', { name: '查看命中', exact: true }).first().click();
        await openPreviewProvenance(page!);
        await page!.locator('.preview-source').filter({ hasText: 'BitLocker 解锁文件' }).waitFor();
      }
      await page!
        .getByRole('region', { name: 'BitLocker 分区解锁' })
        .screenshot({ path: resolve(`artifacts/${artifact}-${index}-panel.png`) });
      checks.push(
        algorithm +
          ': actual UI unlock, deleted marker/readability, hash/export, scoped name/content search and locate',
      );
    }
  }
  assert.deepEqual(errors, []);
  const report = { passed: true, checks, pageErrors: errors, root };
  await writeFile(resolve(`artifacts/${artifact}-desktop.json`), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  await app?.close();
}
