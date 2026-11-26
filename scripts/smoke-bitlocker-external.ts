import {
  chooseEvidenceEntry,
  openInspectorTab,
  openPreviewProvenance,
} from './workbench-navigation';
/** Actual Windows Electron/preload/IPC/CLI; only the file chooser is redirected. */
import assert from 'node:assert/strict';
import { _electron as electron, type Page } from 'playwright';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { externalInput, fileSha } from './external-bitlocker';
const { oracle, credential, version, source, suffix } = await externalInput();
const root = await mkdtemp(join(dirname(source.path), 'external-desktop-'));
const env = {
  ...process.env,
  MAILUO_DATA_ROOT: join(root, 'workspace'),
  MAILUO_LC_CLI: resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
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
async function launch() {
  app = await electron.launch({ args: [resolve('.')], cwd: resolve('.'), env });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
}
async function terminal(predicate: (t: any) => boolean) {
  for (let n = 0; n < 3600; n++) {
    const t = (await invoke({ operation: 'workspace.get' })).tasks.find(predicate);
    if (t && !['running', 'cancelling'].includes(t.state)) return t;
    await page.waitForTimeout(50);
  }
  throw new Error('actual desktop task deadline');
}
async function unlock() {
  await page.getByLabel('BitLocker 恢复密码').fill(credential);
  await page.getByRole('button', { name: '解锁分区', exact: true }).click();
  await page.getByText('索引就绪', { exact: false }).waitFor({ timeout: 180000 });
}
async function browseFile(path: string) {
  const parent = page.getByRole('button', { name: '上级目录', exact: true });
  while (await parent.isEnabled()) {
    await parent.click();
    await page.waitForTimeout(100);
  }
  for (const name of path.split('/').filter(Boolean)) {
    const row = page
      .locator('table.data-table tbody tr')
      .filter({ has: page.getByText(name, { exact: true }) });
    for (let n = 0; !(await row.count()); n++) {
      assert(n < 100);
      const next = page.getByRole('button', { name: '下一页', exact: true });
      // Index readiness and the directory response are separate UI updates.
      // Wait for the requested row or an available next page before deciding.
      await page.waitForFunction((name) => {
        const rows = [...document.querySelectorAll('table.data-table tbody tr')];
        return (
          rows.some((r) =>
            [...r.querySelectorAll('td span')].some((s) => s.textContent === name),
          ) ||
          [...document.querySelectorAll('button')].some(
            (b) => b.textContent?.trim() === '下一页' && !b.disabled,
          )
        );
      }, name);
      if (await row.count()) break;
      assert(await next.isEnabled(), `missing ${path}`);
      await next.click();
      await page.waitForTimeout(100);
    }
    await row.click();
    await page.waitForTimeout(100);
  }
  await page.locator('.preview-panel').waitFor();
}
let evidence: any, partition: any;
try {
  await launch();
  await page!.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page!.getByLabel('案件名称').fill(oracle.sampleId + ' 验收');
  await page!.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page!.getByRole('button', { name: '检材分析', exact: true }).click();
  await app!.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, source.path);
  await chooseEvidenceEntry(page!, '打开原生检材');
  await page!.getByRole('button', { name: '登记检材', exact: true }).click();
  await page!.getByLabel('当前分区').waitFor();
  evidence = (await invoke({ operation: 'workspace.get' })).evidence[0];
  const state = await invoke({ operation: 'bitlocker.status', evidenceId: evidence.id });
  partition = state.partitions.find(
    (p: any) =>
      BigInt(p.startLba) * BigInt(oracle.partition.sectorSize) === BigInt(oracle.partition.offset),
  );
  assert(partition);
  await page!.getByLabel('当前分区').selectOption(String(partition.id));
  await page!.getByLabel('BitLocker 恢复密码').fill(
    Array(8)
      .fill(credential === Array(8).fill('111111').join('-') ? '222222' : '111111')
      .join('-'),
  );
  await page!.getByRole('button', { name: '解锁分区', exact: true }).click();
  await page!.getByRole('alert').filter({ hasText: 'BitLocker 解锁失败' }).waitFor();
  assert.equal(await page!.getByLabel('BitLocker 恢复密码').inputValue(), '');
  await page!.getByLabel('BitLocker 恢复密码').fill(credential);
  await page!.getByRole('button', { name: '解锁分区', exact: true }).click();
  await page!.getByRole('button', { name: '取消解锁', exact: true }).click();
  assert.equal((await terminal((t) => t.unlock && t.state === 'cancelled')).state, 'cancelled');
  await unlock();
  checks.push('actual recovery-password failure/cleared input/cancel/unlock/index');
  const selected = [
    oracle.files.find((f) => f.path === oracle.search.path)!,
    oracle.files.find((f) => !f.deleted && f.path !== oracle.search.path && BigInt(f.size) > 0)!,
  ];
  assert(selected[1]);
  for (const [i, file] of selected.entries()) {
    await browseFile(file.path);
    const before = (await invoke({ operation: 'workspace.get' })).tasks.map((t: any) => t.id);
    await openInspectorTab(page!, '属性与时间');
    await page!.getByRole('button', { name: 'SHA-256', exact: true }).click();
    const hash = await terminal((t) => t.fileOperation?.mode === 'hash' && !before.includes(t.id));
    assert.equal(hash.state, 'succeeded', JSON.stringify(hash));
    assert.equal(hash.result, file.sha256);
    assert.equal(hash.fileOperation.result.node.path, `ntfs:part:${partition.id}:${file.inode}`);
    const output = join(root, `ui-${i}.bin`);
    await page!.getByRole('button', { name: '导出…', exact: true }).click();
    await page!.getByLabel('导出目标').fill(output);
    await page!.getByRole('button', { name: '导出文件', exact: true }).click();
    const exported = await terminal((t) => t.fileOperation?.destination === output);
    assert.equal(exported.state, 'succeeded');
    assert(exported.fileOperation.result.outputVerified);
    assert.equal(await fileSha(output), file.sha256);
  }
  checks.push('oracle target and second ordinary file: actual UI preview/hash/verified export');
  const deleted = oracle.files.find((f) => f.deleted);
  if (deleted) {
    await browseFile(deleted.path);
    await page!.locator('.preview-panel').getByText('已删除', { exact: true }).waitFor();
    const oldTasks = (await invoke({ operation: 'workspace.get' })).tasks.map((t: any) => t.id);
    await openInspectorTab(page!, '属性与时间');
    await page!.getByRole('button', { name: 'SHA-256', exact: true }).click();
    const hashed = await terminal(
      (t) => t.fileOperation?.mode === 'hash' && !oldTasks.includes(t.id),
    );
    assert.equal(hashed.result, deleted.sha256);
    assert.equal(hashed.fileOperation.result.node.deleted, true);
    checks.push(
      'independently identified deleted file remains readable; UI marker and file hash are correct',
    );
  }
  const panel = page!.getByRole('region', { name: '原生检材搜索' });
  for (const mode of ['name', 'content']) {
    await panel.getByLabel('搜索类型').selectOption(mode);
    await panel
      .getByLabel('搜索关键词')
      .fill(mode === 'name' ? oracle.search.name : oracle.search.query);
    await panel.getByRole('button', { name: '搜索', exact: true }).click();
    const hit = panel
      .locator('tbody tr')
      .filter({ has: page!.getByRole('cell').filter({ hasText: oracle.search.path }) })
      .first();
    await hit.getByRole('button', { name: '查看命中', exact: true }).click({ timeout: 180000 });
    await page!.locator('.preview-panel').getByText(oracle.search.name, { exact: true }).waitFor();
  }
  checks.push('actual UI scoped name/content search and locate');
  await page!.screenshot({
    path: resolve(`artifacts/bitlocker-${version}-external${suffix}-desktop.png`),
    fullPage: true,
  });
  await page!.getByRole('button', { name: '重新打开', exact: true }).click();
  await page!.getByLabel('当前分区').selectOption(String(partition.id));
  await page!.getByLabel('BitLocker 恢复密码').waitFor();
  await app!.close();
  await launch();
  await page!.getByRole('button', { name: '检材分析', exact: true }).click();
  await page!.getByLabel('当前分区').selectOption(String(partition.id));
  await page!.getByLabel('BitLocker 恢复密码').waitFor();
  await unlock();
  const search = page!.getByRole('region', { name: '原生检材搜索' });
  await search.getByText('搜索历史', { exact: true }).click();
  await search.getByRole('button', { name: '查看命中列表', exact: true }).first().click();
  await search.getByRole('button', { name: '查看命中', exact: true }).first().click();
  await openPreviewProvenance(page!);
  await page!.locator('.preview-source').filter({ hasText: 'BitLocker 解锁文件' }).waitFor();
  checks.push('reopen and restart relock; persisted search history and re-unlock locate');
  assert.deepEqual(errors, []);
  assert.equal(await fileSha(source.path), source.sha256);
  const report = {
    passed: true,
    version,
    sampleId: oracle.sampleId,
    root,
    checks,
    pageErrors: errors,
    sourceSha256: source.sha256,
    scope:
      'Recovery-password oracle sample via selected RAW or standalone VHDX; genuine Electron bridge; sector size recorded in oracle',
  };
  await writeFile(
    resolve(`artifacts/bitlocker-${version}-external${suffix}-desktop.json`),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.error(
    'previewFile',
    await page!
      .locator('.preview-panel strong')
      .first()
      .textContent()
      .catch(() => null),
  );
  console.error('alerts', await page!.getByRole('alert').allTextContents());
  await page!.screenshot({
    path: resolve(`artifacts/bitlocker-${version}-external${suffix}-desktop-failure.png`),
    fullPage: true,
  });
  throw error;
} finally {
  await app?.close();
}
