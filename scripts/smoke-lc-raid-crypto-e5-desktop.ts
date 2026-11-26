import { openDockTab } from './workbench-navigation';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type { AppRequest, CaseRecord, EvidenceRecord, FilePage } from '@contracts';
import { hold, observeReportIpc, release, waitHeld } from '../tests/report-ipc-timing';
import { makeRaidCryptoFixtures } from './lc-raid-crypto-e5-fixtures';
import { inspectSourceHashes } from './lc-inspect-e4-fixtures';
import { sha256 } from './lc08-lc12-fixtures';

assert(process.env.MAILUO_LC_CLI, 'Set MAILUO_LC_CLI to the fixed baseline CLI');
const f = await makeRaidCryptoFixtures('desktop');
console.log(f.root);
const before = await inspectSourceHashes(f.sources);
const env = { ...process.env, MAILUO_DATA_ROOT: f.workspace } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const desktop = await electron.launch({
  args: [resolve('.'), `--user-data-dir=${join(f.root, 'profile')}`],
  env,
});
const page = await desktop.firstWindow();
page.setDefaultTimeout(20_000);
await desktop.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900),
);
const pageErrors: string[] = [],
  screenshots: string[] = [],
  verified: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
const buttons = (name: string) => page.getByRole('button', { name, exact: true });
const cell = (name: string) => page.getByRole('cell', { name, exact: true });
const tab = (name: string) => page.locator('.ui-tab').filter({ hasText: new RegExp(`^${name}$`) });
const panel = page.getByRole('region', { name: '派生镜像', exact: true });
const view = () => panel.getByLabel('活动只读视图');
const waitActive = (label: string) => expect(view().locator('option:checked')).toHaveText(label);
const original = async () => {
  await view().selectOption('original');
  await waitActive('原始镜像');
};
const snap = async (name: string) => {
  await page.screenshot({ path: join(f.root, name) });
  screenshots.push(name);
};
async function call<T = unknown>(request: AppRequest): Promise<T> {
  const r = await page.evaluate((body) => window.mailuo!.invoke(body), request);
  if (!r.ok) assert.fail(`${request.operation}: ${JSON.stringify(r.error)}`);
  return r.data as T;
}
let succeeded = false;
try {
  const caseId = (await call<CaseRecord>({ operation: 'cases.create', name: 'E5 · 合成夹具' })).id;
  const add = (name: string) =>
    call<EvidenceRecord>({ operation: 'evidence.addNative', caseId, path: join(f.sources, name) });
  const evidence = new Map<string, EvidenceRecord>();
  for (const name of [
    'luks1.img',
    'corestorage.img',
    'shadow.img',
    'raid-0.img',
    'raid-1.img',
    'bitlocker.img',
    'memory.img',
  ]) {
    const e = await add(name);
    evidence.set(name, e);
    await call({ operation: 'evidence.closeNative', evidenceId: e.id });
  }
  await observeReportIpc(desktop);
  await page.reload();
  await buttons('检材分析').click();
  async function open(name: string) {
    await buttons(name).click();
    await openDockTab(page, '派生镜像');
    await expect(view()).toBeVisible();
  }
  await open('luks1.img');
  await panel.getByLabel('口令', { exact: true }).fill('lovelycarve-test');
  await buttons('解锁容器').click();
  await waitActive('LUKS');
  const lookup = async () =>
    (
      await call<FilePage>({
        operation: 'files.list',
        evidenceId: evidence.get('luks1.img')!.id,
        path: '',
        page: 0,
        pageSize: 50,
      })
    ).items.find((item) => /^part:/.test(item.path));
  const luksRoot = await lookup();
  if (luksRoot) await cell(luksRoot.name).click();
  await expect(page.getByRole('cell', { name: /^hello\.txt$/i })).toBeVisible();
  await snap('01-luks-decrypted.png');
  await original();
  verified.push('LUKS unlock and original');

  await open('corestorage.img');
  await panel.getByLabel('格式', { exact: true }).selectOption('filevault');
  await buttons('检视 FileVault').click();
  await expect(panel.getByText(/E5 Synthetic LV/)).toBeVisible();
  await expect(panel.getByText(/FVDE-WEAK-KDF-ITERATIONS/)).toBeVisible();
  await snap('02-filevault-inventory.png');
  verified.push('FileVault evidence and audit findings');

  // Delay a real native result after main has handled it. No fake data.
  await hold(desktop, 'filevault.inspect');
  await buttons('检视 FileVault').click();
  await waitHeld(desktop);
  await buttons('shadow.img').click();
  await release(desktop);
  await openDockTab(page, '派生镜像');
  await expect(panel.getByText(/E5 Synthetic LV/)).toHaveCount(0);
  await tab('NTFS 卷影副本').click();
  await hold(desktop, 'shadowCopies.list');
  await buttons('枚举卷影副本').click();
  await waitHeld(desktop);
  await buttons('释放会话').click();
  await release(desktop);
  await expect(panel).toHaveCount(0);
  await buttons('重新打开').click();
  await openDockTab(page, '派生镜像');
  await tab('NTFS 卷影副本').click();
  await expect(panel.getByText(/11223344-5566/)).toHaveCount(0);
  await buttons('枚举卷影副本').click();
  await expect(panel.getByText(/11223344-5566/)).toBeVisible();
  await buttons('打开快照').click();
  await expect(view().locator('option:checked')).toHaveText(/^卷影副本 /);
  await snap('03-shadow-view.png');
  await original();
  verified.push('VSS open and restore, late replies after evidence switch and session release');

  await openDockTab(page, '检材与索引');
  await tab('卷索引').click();
  await buttons('打开原生案件').click();
  await expect(tab('卷索引')).toHaveAttribute('aria-selected', 'true');
  await expect(buttons('刷新卷索引')).toBeVisible();
  await snap('04-index-tab-retained.png');
  verified.push('E4 index tab remains selected');

  await open('raid-0.img');
  await tab('多盘 RAID').click();
  const dockViewport = await page.locator('.evidence-dock-body').boundingBox();
  assert(dockViewport);
  for (const control of [
    panel.getByRole('combobox', { name: '列 0', exact: true }),
    panel.getByRole('combobox', { name: '列 1', exact: true }),
    buttons('自动识别 RAID'),
    panel.getByText('手工阵列几何', { exact: true }),
  ]) {
    const box = await control.boundingBox();
    assert(
      box && box.y >= dockViewport.y && box.y + box.height <= dockViewport.y + dockViewport.height,
      'RAID member controls and primary action fit in the initial dock viewport',
    );
  }
  const second = evidence.get('raid-1.img')!.id;
  await panel.getByRole('combobox', { name: '列 1', exact: true }).selectOption(second);
  await buttons('自动识别 RAID').click();
  await waitActive('mailuo:0');
  await expect(panel.getByText(/阵列元数据/)).toBeVisible();
  await snap('05-raid-detected.png');
  await original();
  await panel.getByRole('combobox', { name: '列 1', exact: true }).selectOption(second);
  await panel.getByText('手工阵列几何', { exact: true }).click();
  await panel.getByLabel('成员数据起点（512 B 扇区）').fill('16');
  await buttons('手工组装 RAID').click();
  await waitActive('手工 RAID 1');
  await original();
  verified.push('RAID auto and manual activate independent read-only views');

  // The established four-primary-session limit still applies.
  await buttons('释放会话').click();
  await expect(panel).toHaveCount(0);
  await open('bitlocker.img');
  await tab('BitLocker 进阶').click();
  await panel.getByLabel('已登记内存镜像').selectOption(evidence.get('memory.img')!.id);
  await buttons('扫描 VMK').click();
  await expect(panel.getByText(/偏移 1337/)).toBeVisible();
  await buttons('用此 VMK 解锁').click();
  await expect(view().locator('option:checked')).toHaveText(/^BitLocker 明文分区 /);
  await expect(panel.getByText(/本次恢复密钥/)).toBeVisible();
  await buttons('清除').click();
  const destination = join(f.root, 'verified-plaintext.raw');
  await desktop.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, destination);
  await buttons('导出明文镜像…').click();
  await openDockTab(page, '检材与索引');
  await openDockTab(page, '派生镜像');
  await tab('BitLocker 进阶').click();
  await expect(panel.getByText(/已导出 .* 字节/)).toBeVisible({ timeout: 20000 });
  assert((await readFile(destination)).length > 0);
  await expect(panel.getByText('SHA-256 ' + (await sha256(destination)))).toBeVisible();
  await expect(page.getByText(/CASE_BUSY/)).toHaveCount(0);
  await expect(page.getByText(/已解锁 · 只读派生视图/)).toBeVisible();
  await expect(cell('file-with-12345')).toBeVisible();
  await snap('06-bitlocker-export-receipt.png');
  await original();
  verified.push('VMK scan, single-action unlock, verified export receipt across tabs and original');
  assert.deepEqual(pageErrors, []);
  succeeded = true;
} catch (error) {
  await snap('failure.png');
  throw error;
} finally {
  await release(desktop);
  await desktop.close();
  assert.deepEqual(await inspectSourceHashes(f.sources), before);
  await writeFile(
    join(f.root, 'result.json'),
    JSON.stringify(
      {
        succeeded,
        verified,
        pageErrors,
        screenshots,
        sourceSha256: before,
        sourceUnchanged: true,
      },
      null,
      2,
    ),
  );
}
