import {
  chooseEvidenceEntry,
  openInspectorTab,
  openPreviewProvenance,
} from './workbench-navigation';
/** Actual Electron/preload/IPC/SQLite/CLI iOS workflow; file dialogs choose owned fixtures. */
import { _electron as electron, type Page } from 'playwright';
import { mkdtemp, cp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { mintSlowIos } from './synthetic-ios';
const root = await mkdtemp(join(tmpdir(), 'mailuo-ios-desktop-')),
  source = join(root, 'encrypted'),
  slow = join(root, 'slow'),
  plain = join(root, 'plain');
const fixtures = resolve('third-party/LovelyCarve/src-tauri/vendor/ios-backup/tests/data');
await cp(join(fixtures, 'encrypted-backup'), source, { recursive: true });
await cp(join(fixtures, 'plain-backup'), plain, { recursive: true });
mintSlowIos(slow);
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
let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
let page: Page;
const errors: string[] = [];
const password = 'test-password-1234';
const invoke = async (request: unknown) => {
  const r = await page.evaluate((r: any) => window.mailuo!.invoke(r), request);
  assert(r.ok, JSON.stringify(r));
  return r.data as any;
};
async function waitTask(predicate: (t: any) => boolean) {
  for (let i = 0; i < 1000; i++) {
    const t = (await invoke({ operation: 'workspace.get' })).tasks.find(predicate);
    if (t && !['running', 'cancelling'].includes(t.state)) return t;
    await page.waitForTimeout(50);
  }
  throw new Error('desktop task did not finish');
}
async function add(path: string) {
  await app!.evaluate(({ dialog }, value) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [value],
    })) as typeof dialog.showOpenDialog;
  }, path);
  await chooseEvidenceEntry(page, '打开原生检材');
  await page.getByRole('button', { name: '登记检材', exact: true }).click();
  await page.getByLabel('iOS 备份密码').waitFor();
}
async function unlock() {
  await page.getByLabel('iOS 备份密码').fill(password);
  await page.getByRole('button', { name: '解锁备份', exact: true }).click();
  assert.equal(
    await page
      .getByLabel('iOS 备份密码')
      .inputValue()
      .catch(() => ''),
    '',
  );
  await page.getByLabel('iOS 检材视图').waitFor();
  assert.equal(await page.getByLabel('iOS 检材视图').inputValue(), 'ios-unlocked');
}
async function historyLocate() {
  const panel = page.getByRole('region', { name: '原生检材搜索' });
  await panel.getByText('搜索历史', { exact: true }).click();
  await panel.getByRole('button', { name: '查看命中列表', exact: true }).first().click();
  await panel.getByRole('button', { name: '查看命中', exact: true }).first().click();
}
try {
  app = await electron.launch({
    args: [resolve('.'), '--user-data-dir=' + join(root, 'desktop-profile')],
    env,
  });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('iOS Electron 合成验收');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await add(source);
  const id = (await invoke({ operation: 'workspace.get' })).evidence.find(
    (e: any) => e.sourcePath === source,
  ).id;
  await page.getByLabel('iOS 备份密码').fill('DESKTOP_WRONG_SECRET_040');
  await page.getByRole('button', { name: '解锁备份', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'iOS 备份密码错误' }).waitFor();
  assert.equal(await page.getByLabel('iOS 备份密码').inputValue(), '');
  await unlock();
  let panel = page.getByRole('region', { name: '原生检材搜索' });
  await panel.getByLabel('搜索关键词').fill('exact.bin');
  await panel.getByRole('button', { name: '搜索', exact: true }).click();
  await panel.getByRole('button', { name: '查看命中', exact: true }).first().click();
  await openPreviewProvenance(page);
  await page.locator('.preview-source').filter({ hasText: 'iOS 解锁逻辑文件' }).waitFor();
  const bytes = Buffer.alloc(32, 66),
    sha = createHash('sha256').update(bytes).digest('hex');
  await openInspectorTab(page, '属性与时间');
  await page.getByRole('button', { name: 'SHA-256', exact: true }).click();
  await waitTask((t) => t.evidenceId === id && t.fileOperation?.mode === 'hash');
  const target = join(root, 'export.bin');
  await page.getByRole('button', { name: '导出…', exact: true }).click();
  await page.getByLabel('导出目标').fill(target);
  await page.getByRole('button', { name: '导出文件', exact: true }).click();
  assert.equal((await waitTask((t) => t.fileOperation?.destination === target)).state, 'succeeded');
  assert.deepEqual(await readFile(target), bytes);
  const fileHistory = await invoke({
    operation: 'files.operations',
    caseId: (await invoke({ operation: 'workspace.get' })).cases[0].id,
    evidenceId: id,
    pageSize: 100,
  });
  assert(
    fileHistory.items.some(
      (x: any) => x.result?.sha256 === sha && x.result.source.view.kind === 'ios-unlocked',
    ),
  );
  await panel.getByLabel('搜索类型').selectOption('content');
  await panel.getByLabel('搜索关键词').fill('BBBB');
  await panel.getByRole('button', { name: '搜索', exact: true }).click();
  await panel.getByRole('button', { name: '查看命中', exact: true }).first().click();
  await openInspectorTab(page, '文本');
  assert.equal(await page.getByLabel('命中文本窗口').locator('mark').textContent(), 'BBBB');
  await page.screenshot({ path: 'artifacts/ios-0.4.0-desktop.png', fullPage: true });
  await page.getByRole('region', { name: 'iOS 备份解锁' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'artifacts/ios-0.4.0-overview.png', fullPage: true });
  await page.getByLabel('iOS 检材视图').selectOption('original');
  await historyLocate();
  await panel
    .getByText('请先解锁并切换到 iOS 解锁逻辑视图，再定位或重新查询', { exact: false })
    .waitFor();
  assert.equal(await page.getByLabel('命中字节窗口').count(), 0);
  await page.getByLabel('iOS 检材视图').selectOption('ios-unlocked');
  await historyLocate();
  await page.getByLabel('命中字节窗口').waitFor();
  await page.getByRole('button', { name: '释放会话', exact: true }).click();
  await page.getByText('原生会话已释放', { exact: false }).waitFor();
  assert.equal(await page.getByLabel('iOS 备份密码').count(), 0);
  await page.getByRole('button', { name: '重新打开', exact: true }).click();
  await page.getByLabel('iOS 备份密码').waitFor();
  await app.close();
  app = await electron.launch({
    args: [resolve('.'), '--user-data-dir=' + join(root, 'desktop-profile')],
    env,
  });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.getByLabel('iOS 备份密码').waitFor();
  panel = page.getByRole('region', { name: '原生检材搜索' });
  await historyLocate();
  await panel
    .getByText('请先解锁并切换到 iOS 解锁逻辑视图，再定位或重新查询', { exact: false })
    .waitFor();
  await unlock();
  await historyLocate();
  await page.getByLabel('命中字节窗口').waitFor();
  // Switch evidence while the slow native KDF is running; its result belongs only to that evidence.
  await add(slow);
  const slowId = (await invoke({ operation: 'workspace.get' })).evidence.find(
    (e: any) => e.sourcePath === slow,
  ).id;
  await page.getByLabel('iOS 备份密码').fill(password);
  await page.getByRole('button', { name: '解锁备份', exact: true }).click();
  await page.getByRole('main').getByRole('button', { name: 'encrypted', exact: true }).click();
  await page.getByLabel('iOS 检材视图').waitFor();
  assert.equal((await waitTask((t) => t.evidenceId === slowId && t.unlock)).state, 'succeeded');
  assert.equal(
    await page.getByRole('main').locator('.tree-item.active').textContent(),
    'encrypted',
  );
  await page.getByRole('main').getByRole('button', { name: 'slow', exact: true }).click();
  await page.getByRole('button', { name: '重新打开', exact: true }).click();
  await page.getByLabel('iOS 备份密码').waitFor();
  await page.getByLabel('iOS 备份密码').fill(password);
  await page.getByRole('button', { name: '解锁备份', exact: true }).click();
  await page.getByRole('button', { name: '取消解锁', exact: true }).click();
  await page.getByText('正在取消，等待原生确认', { exact: false }).first().waitFor();
  assert.equal((await waitTask((t) => t.evidenceId === slowId && t.unlock)).state, 'cancelled');
  await page.getByLabel('iOS 备份密码').waitFor();
  await page.getByLabel('iOS 备份密码').fill(password);
  await page.getByRole('button', { name: '解锁备份', exact: true }).click();
  await page.getByRole('button', { name: '取消解锁', exact: true }).waitFor();
  await page.getByRole('button', { name: '释放会话', exact: true }).click();
  await page.getByText('原生会话已释放', { exact: false }).waitFor();
  assert.equal(await page.getByLabel('iOS 检材视图').count(), 0);
  await page.getByRole('button', { name: '重新打开', exact: true }).click();
  await page.getByLabel('iOS 备份密码').waitFor();
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      passed: true,
      flows: [
        'wrong password and cleared input',
        'unlock / logical source / name and content search / text locate / hash / verified export',
        'raw view cannot locate logical history',
        'release / reopen / restart / stable logical history',
        'switch evidence during slow unlock',
        'cancelling waits for native confirmation',
        'release during unlock cannot revive logical view',
      ],
      pageErrors: errors,
    }),
  );
} finally {
  await app?.close();
  assert(root.startsWith(join(tmpdir(), 'mailuo-ios-desktop-')));
  await rm(root, { recursive: true, force: true });
}
