/** Production Electron/IPC against a synthetic mirror and the fixed Release CLI. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type { AppRequest, CaseRecord, EvidenceRecord } from '@contracts';
import { e6cRequests, e6cRows, installE6cSafeIpc } from '../tests/fixtures/lc-e6c-safe-ipc';
import { e6cEnvironment, e6cRepo } from './lc-e6c-environment';
import { syntheticFat12 } from './synthetic-fat12';

const { root, log, cliPath, cliSha256 } = await e6cEnvironment('desktop');
const dataRoot = join(root, 'workspace');
const evidenceRoot = join(root, 'evidence');
const mountRoot = join(root, 'mount-targets');
await Promise.all([evidenceRoot, mountRoot].map((p) => mkdir(p)));
const source = join(evidenceRoot, 'fixture.img');
const original = syntheticFat12([Buffer.from('E6-C desktop synthetic fixture')]);
await writeFile(source, original, { flag: 'wx' });
const env = { ...process.env, MAILUO_DATA_ROOT: dataRoot, MAILUO_LC_CLI: cliPath } as Record<
  string,
  string
>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [e6cRepo, '--user-data-dir=' + join(root, 'electron-profile')],
  env,
});
const checks: string[] = [];
const pageErrors: string[] = [];
let passed = false;
let appVersion: string | undefined;
let failure: string | undefined;
try {
  const page = await app.firstWindow();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.setDefaultTimeout(12_000);
  appVersion = await app.evaluate(() => process.versions.electron);
  assert.equal(appVersion, '45.0.0');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900),
  );
  await installE6cSafeIpc(app, randomUUID());

  async function call<T>(request: AppRequest) {
    const reply = await page.evaluate((arg) => window.mailuo!.invoke(arg), request);
    assert(reply.ok, JSON.stringify(reply));
    return reply.data as T;
  }
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const mountDialog = page.getByRole('dialog', { name: '只读挂载与共享', exact: true });
  const diskDialog = page.getByRole('dialog', { name: '物理磁盘枚举', exact: true });
  const { id: caseId, name } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'E6-C 合成验收',
  });
  await call({ operation: 'evidence.addDirectory', caseId, path: evidenceRoot });
  const item = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId,
    path: source,
  });
  await page.reload();
  await page.locator('.case-switch').click();
  await page.locator('.case-picker').getByRole('button', { name, exact: true }).click();
  await button('检材分析').click();

  await button('添加检材').click();
  await button('物理磁盘枚举').click();
  await expect(diskDialog.getByRole('button', { name: '确认枚举' })).toBeVisible();
  await expect(diskDialog).toContainText('权限不足时');
  await page.screenshot({ path: join(log, '01-disks-consent.png') });
  await diskDialog.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(button('添加检材')).toBeFocused();
  assert(!(await e6cRequests(app)).some(({ operation }) => operation === 'disks.list'));
  checks.push('LC-011: visible explicit consent, close returns focus, no native disk call');

  await button(item.name).click();
  await page.getByRole('cell', { name: '分区0', exact: true }).dblclick();
  await expect(page.getByRole('cell', { name: /known\.txt/i })).toBeVisible();
  await button('只读挂载与共享').click();
  await expect(mountDialog.getByText('本会话没有只读挂载。')).toBeVisible();
  await mountDialog.getByRole('button', { name: '列出可用盘符' }).click();
  await expect(mountDialog.getByRole('status')).toHaveText('请选择可用盘符。');
  await mountDialog.getByRole('button', { name: '推荐盘符' }).click();
  await expect(mountDialog.getByRole('status')).toHaveText('已选择推荐盘符。');
  await mountDialog.getByRole('button', { name: '只读挂载当前目录' }).click();
  const projection = page.getByRole('dialog', { name: '创建只读挂载', exact: true });
  await expect(projection).toContainText('Dokany');
  await projection.getByRole('button', { name: '取消' }).click();
  assert(!(await e6cRequests(app)).some(({ operation }) => operation === 'mounts.create'));
  checks.push('LC-090/092/095/096: live readbacks and cancel-before-dispatch for projection');

  await mountDialog.getByText('使用文件夹挂载点', { exact: true }).click();
  const target = mountDialog.getByRole('textbox', { name: '专用根目录' });
  await target.fill(evidenceRoot);
  const createFolder = async () => {
    await mountDialog.getByRole('button', { name: '创建挂载文件夹', exact: true }).click();
    await page
      .getByRole('dialog', { name: '确认创建挂载文件夹', exact: true })
      .getByRole('button', { name: '确认创建挂载文件夹', exact: true })
      .click();
  };
  await createFolder();
  await expect(mountDialog.getByRole('alert')).toContainText('EVIDENCE_WRITE');
  await expect(mountDialog.getByRole('alert')).toContainText('不得位于已登记证据源内');
  await page.screenshot({ path: join(log, '02-protected-target.png') });
  await target.fill(mountRoot);
  await createFolder();
  await expect(mountDialog.getByRole('status')).toHaveText('已创建空文件夹挂载点。');
  await expect(mountDialog.getByRole('combobox', { name: '挂载点' })).toHaveValue(/mailuo-mount-/);
  checks.push('LC-097: real folder creation via IPC, registered source rejects with clear error');

  for (const [mode, action, confirm, op] of [
    ['local', '创建 SMB 共享', '确认创建 SMB 共享', 'mounts.share'],
    ['shared', '取消共享', '确认取消共享', 'mounts.unshare'],
    ['shared', '卸载', '确认卸载', 'mounts.delete'],
  ] as const) {
    await e6cRows(app, mode);
    await mountDialog.getByRole('button', { name: '刷新挂载' }).click();
    const open = () => mountDialog.getByRole('button', { name: action, exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: confirm, exact: true });
    const before = await e6cRequests(app);
    await open();
    await expect(confirmation).toBeVisible();
    if (op === 'mounts.share') {
      await expect(confirmation).toContainText('暴露');
      await page.screenshot({ path: join(log, '03-share-confirmation-fixture-row.png') });
    }
    await confirmation.getByRole('button', { name: '取消', exact: true }).click();
    assert.equal(
      (await e6cRequests(app)).filter(({ operation }) => operation === op).length,
      before.filter(({ operation }) => operation === op).length,
    );
    await open();
    await confirmation.getByRole('button', { name: confirm, exact: true }).click();
    await expect(mountDialog.getByRole('alert')).toContainText('MOUNT_NOT_OWNED');
    assert(
      (await e6cRequests(app)).some(({ operation, confirmed }) => operation === op && confirmed),
    );
  }
  await e6cRows(app, '');
  checks.push(
    'LC-091/093/094: fixture rows only; cancel does not dispatch; confirmed synthetic IDs rejected by real application',
  );
  await mountDialog.getByRole('button', { name: '关闭', exact: true }).click();

  await button('能力矩阵与引擎状态').click();
  await expect(page.getByText('153/153 项已接入', { exact: true })).toBeVisible();
  const query = page.getByRole('textbox', { name: '搜索能力' });
  for (const id of ['011', ...Array.from({ length: 8 }, (_, i) => '0' + (90 + i))]) {
    await query.fill('LC-' + id);
    const row = page.getByRole('row').filter({ hasText: 'LC-' + id });
    await expect(row.getByText('已接入', { exact: true })).toBeVisible();
    await expect(row.getByText('Windows x64 · 隔离 VM 实测通过', { exact: true })).toBeVisible();
  }
  await page.getByRole('row').filter({ hasText: 'LC-097' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(log, '04-matrix.png') });
  checks.push('Matrix: 153/153 mapped, nine E6-C rows labeled Windows x64 VM-verified');

  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setContentSize(960, 720),
  );
  await button('检材分析').click();
  const narrowOpener = page.getByRole('button', { name: '展开案件检材', exact: true });
  if (await narrowOpener.isVisible()) await narrowOpener.click();
  await button(item.name).click();
  if (!(await button('只读挂载与共享').isVisible()) && (await narrowOpener.isVisible()))
    await narrowOpener.click();
  await button('只读挂载与共享').click();
  await expect(mountDialog).toBeVisible();
  assert(await mountDialog.evaluate((element) => element.scrollWidth <= element.clientWidth));
  await page.screenshot({ path: join(log, '05-narrow-mounts.png') });
  await page.keyboard.press('Escape');
  await expect(mountDialog).toBeHidden();
  checks.push('960×720: mount dialog fits, Escape closes');
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(await readFile(source), original);
  passed = true;
} catch (error) {
  failure = String(error);
  throw error;
} finally {
  try {
    await app.close();
  } finally {
    await writeFile(
      join(log, 'result.json'),
      JSON.stringify(
        {
          passed,
          appVersion,
          cliSha256,
          pageErrors,
          checks,
          failure,
        },
        null,
        2,
      ) + '\n',
    );
  }
}
