import { dockCategoryTab, openDockTab, openInspectorTab } from './workbench-navigation';
import assert from 'node:assert/strict';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { evidenceInfo, nativeVolumeSnapshots } from '@contracts';
import { writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type {
  AppRequest,
  CaseRecord,
  CaseRuntime,
  ContentStat,
  EvidenceRecord,
  FilePage,
  Workspace,
} from '@contracts';
import { hold, observeReportIpc, release, waitHeld } from '../tests/report-ipc-timing';
import {
  chineseText,
  dockerRoot,
  inspectSourceHashes,
  makeInspectFixtures,
} from './lc-inspect-e4-fixtures';

const cli = process.env.MAILUO_LC_CLI;
assert(cli, 'Set MAILUO_LC_CLI to the fixed LovelyCarve CLI');
const f = await makeInspectFixtures('desktop');
console.log(f.root);
const before = await inspectSourceHashes(f.source);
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
  BrowserWindow.getAllWindows()[0].setContentSize(1440, 1000),
);
const pageErrors: string[] = [],
  screenshots: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
const button = (name: string) => page.getByRole('button', { name, exact: true });
const cell = (name: string) => page.getByRole('cell', { name, exact: true });
const tab = (name: string) => dockCategoryTab(page, '检材检视分类', name);
const panel = page.getByRole('region', { name: '检材与索引', exact: true });
const smart = page.getByRole('region', { name: '智能文本', exact: true });
const hash = page.getByRole('region', { name: '整盘多算法哈希', exact: true });
async function call<T = unknown>(req: AppRequest) {
  const r = await page.evaluate((body) => window.mailuo!.invoke(body), req);
  assert(r.ok, r.ok ? '' : JSON.stringify(r.error));
  return r.data as T;
}
async function screenshot(name: string) {
  await page.screenshot({ path: join(f.root, name) });
  screenshots.push(name);
}

try {
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'E4 · 合成检材',
  });
  const add = (path: string) =>
    call<EvidenceRecord>({ operation: 'evidence.addNative', caseId, path });
  const { id: evidenceId } = await add(f.image);
  await add(f.ios);
  const docker = await add(f.docker);
  const list = (id: string, path = '') =>
    call<FilePage>({ operation: 'files.list', evidenceId: id, path, page: 0, pageSize: 100 });
  const volume = (await list(evidenceId)).items.find((node) => node.path === 'part:0')!;
  const children = (await list(evidenceId, volume.path)).items;
  const nodeId = children.find((node) => node.name === 'gbk.txt')!.path;
  const inode = (await call<ContentStat>({ operation: 'files.contentStat', evidenceId, nodeId }))
    .inode!;
  const group = (await list(docker.id)).items.find((node) => node.path === 'host-docker:')!;
  const container = (await list(docker.id, group.path)).items.find(
    (node) => node.path === dockerRoot,
  )!;
  assert(volume && nodeId && inode && container);
  await observeReportIpc(desktop);
  await page.reload();
  await button('能力矩阵与引擎状态').click();
  const modules = page.getByRole('region', { name: '引擎功能模块' });
  await expect(modules.getByText('案件工作区')).toBeVisible();
  await expect(modules.getByText('计划中')).toBeVisible();
  await screenshot('01-engine-modules.png');

  await button('检材分析').click();
  await button(basename(f.image)).click();
  await cell(volume.name).click();
  await cell('gbk.txt').click();
  await openInspectorTab(page, '智能文本');
  await expect(smart.getByText('GBK', { exact: true })).toBeVisible();
  assert.equal(await smart.locator('pre.smart-text').textContent(), chineseText);
  await screenshot('02-smart-text.png');
  await openInspectorTab(page, '内容探针');
  const probe = page.getByRole('region', { name: '内容探针' });
  await expect(probe.getByText('text/plain', { exact: true })).toBeVisible();
  await expect(probe.getByText(inode, { exact: true })).toBeVisible();

  await hold(desktop, 'files.textPreview');
  await openInspectorTab(page, '智能文本');
  await waitHeld(desktop);
  await cell('utf16le.txt').click();
  await expect(page.locator('.preview-title-row strong')).toHaveText('utf16le.txt');
  await release(desktop);
  await expect(smart.getByText('UTF-16LE', { exact: true })).toBeVisible();
  assert.equal(await smart.locator('pre.smart-text').textContent(), chineseText);

  await openDockTab(page, '检材与索引');
  await expect(panel.getByText('8388608 字节', { exact: true }).first()).toBeVisible();
  await button('读取 Windows 盘符').click();
  await expect(panel.getByText('原生未找到 Windows 盘符映射。')).toBeVisible();
  // Observe the real running task snapshot before allowing the next workspace poll through.
  await hold(desktop, 'workspace.get');
  await button('计算整盘哈希').click();
  const elapsed = hash.getByText(/^已用时 \d+:\d{2}$/);
  await expect(elapsed).toBeVisible();
  const initialElapsed = await elapsed.innerText();
  await expect(elapsed).not.toHaveText(initialElapsed);
  await expect(button('任务中心')).toContainText('1 项进行中');
  await hash.getByRole('button', { name: '打开任务中心' }).click();
  const drawer = page.getByRole('region', { name: '任务中心', exact: true });
  const hashTask = drawer.locator('.task-row').filter({ hasText: '整盘多算法哈希' });
  await expect(hashTask).toBeVisible();
  await expect(hashTask.locator('.task-progress-bar')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await release(desktop);
  await tab('有界目录树').click();
  await tab('检材概览').click();
  const sha256 = before[basename(f.image)]!;
  await expect(hash.getByText(sha256, { exact: true })).toBeVisible({ timeout: 15000 });
  await expect(hash.getByText('SM3', { exact: true }).last()).toBeVisible();
  await hash.getByText(sha256, { exact: true }).scrollIntoViewIfNeeded();
  await screenshot('03-image-hash.png');

  await tab('有界目录树').click();
  await panel.getByLabel('深度').fill('3');
  await button('读取目录树').click();
  await expect(panel.getByText(/\/nested\/deeper\/marker\.txt/)).toBeVisible();
  await panel.getByLabel('条数上限').fill('1');
  await button('读取目录树').click();
  await expect(panel.getByText(/结果已截断/)).toBeVisible();

  await tab('卷索引').click();
  await expect(panel.locator('.native-case-guide').getByRole('status')).toContainText('尚未打开');
  await expect(
    panel.locator('.native-case-guide').getByText('CASE_NOT_OPEN', { exact: true }),
  ).toBeHidden();
  await panel.locator('.native-case-guide').getByText('技术详情', { exact: true }).click();
  await expect(
    panel.locator('.native-case-guide').getByText('CASE_NOT_OPEN', { exact: true }),
  ).toBeVisible();
  await panel.locator('.native-case-guide').getByText('技术详情', { exact: true }).click();
  await panel.getByRole('button', { name: '打开原生案件', exact: true }).click();
  await expect(tab('卷索引')).toHaveAttribute('aria-selected', 'true');
  const readSnapshots = async () => {
    const runtime = await call<CaseRuntime>({ operation: 'cases.runtime', caseId });
    return (runtime.native.find((e) => e.evidenceId === evidenceId)?.record?.snapshots ?? []) as {
      volumeKey: string;
      indexed: boolean;
    }[];
  };
  await expect
    .poll(
      async () => (await readSnapshots()).some((i) => i.volumeKey === volume.path && i.indexed),
      { timeout: 15000 },
    )
    .toBe(true);
  await button('刷新卷索引').click();
  const volumeInput = panel.getByLabel('原生卷编号（volId）');
  await expect(volumeInput).toHaveValue('');
  await expect(panel.getByText('未命名分区 · ext4')).toBeVisible();
  const selectedFile = page
    .locator('.file-table-wrap')
    .getByRole('cell', { name: 'utf16le.txt', exact: true });
  if (!(await selectedFile.isVisible())) await cell(volume.name).click();
  await selectedFile.click();
  await expect(panel.getByText(/所选：utf16le.txt/)).toBeVisible();
  const rows = nativeVolumeSnapshots.parse(await readSnapshots());
  assert(rows.every((row) => !Object.hasOwn(row, 'volId')));
  const direct = new LovelyCarveSession(cli, { cwd: f.direct, requireV3: true });
  try {
    const info = evidenceInfo.parse(await direct.request('images open', { path: f.image }));
    assert(
      !Object.hasOwn(info, 'volId') &&
        info.partitions.every((part) => !Object.hasOwn(part, 'volId')),
    );
    const volumes = (await direct.request('indexes volumes list', { imageId: info.id })) as {
      volumeKey: string;
      volId: number | string;
    }[];
    const matchedVolume = volumes.find((row) => row.volumeKey === volume.path);
    assert(matchedVolume);
    await volumeInput.fill(String(matchedVolume.volId));
  } finally {
    await direct.close();
  }
  await panel.getByLabel('元数据地址（MetaAddr）', { exact: true }).fill(inode);
  await button('反查节点').click();
  await expect(panel.getByText('节点 ID：' + nodeId, { exact: true })).toBeVisible();
  await screenshot('04-index-lookup.png');
  await button('删除卷索引').click();
  const confirm = page.getByRole('dialog', { name: '删除卷索引？' });
  await expect(confirm).toBeVisible();
  await screenshot('05-index-confirm.png');
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await expect(button('删除卷索引')).toBeFocused();
  assert((await readSnapshots()).some((i) => i.volumeKey === volume.path));
  await button('删除卷索引').click();
  await button('确认删除索引').click();
  await expect(panel.getByText('已删除卷索引 ' + volume.path, { exact: true })).toBeVisible();
  assert(!(await readSnapshots()).some((i) => i.volumeKey === volume.path));

  await tab('检材概览').click();
  await hold(desktop, 'evidence.driveLetters');
  await button('读取 Windows 盘符').click();
  await waitHeld(desktop);
  await button(basename(f.ios)).click();
  await release(desktop);
  await expect(panel.getByText('原生未找到 Windows 盘符映射。')).toHaveCount(0);
  await openDockTab(page, '检材与索引');
  await tab('Docker 与 iOS').click();
  await button('执行 iOS 审计').click();
  await expect(panel.getByText(/ios-backup-forensic/).first()).toBeVisible();
  const unencrypted = panel.getByRole('row').filter({ hasText: 'IOS-BACKUP-UNENCRYPTED' });
  await expect(unencrypted.getByText(/备份清单标为未加密/)).toBeVisible();
  await unencrypted.getByText('上游原文与证据', { exact: true }).click();
  await expect(unencrypted.getByText(/^Backup is not encrypted/)).toBeVisible();
  await screenshot('06-ios-audit.png');

  await button(basename(f.docker)).click();
  await cell(group.name).click();
  await cell(container.name).click();
  await openDockTab(page, '检材与索引');
  await tab('Docker 与 iOS').click();
  await button('查看容器状态').click();
  await expect(panel.getByText('就绪', { exact: true })).toBeVisible();
  await button('构建容器视图').click();
  await expect(panel.getByText('就绪', { exact: true })).toBeVisible();
  await screenshot('07-docker-view.png');

  const after = await inspectSourceHashes(f.source);
  assert.deepEqual(after, before);
  assert.deepEqual(pageErrors, []);
  const { tasks } = await call<Workspace>({ operation: 'workspace.get' });
  const receipt = tasks.find(
    (t) => t.evidenceId === evidenceId && t.journalKind === 'image-multi-hash',
  );
  assert.equal(receipt?.state, 'succeeded');
  assert.equal(JSON.parse(receipt.result!).sha256, sha256);
  await writeFile(
    join(f.root, 'result.json'),
    JSON.stringify(
      {
        cli,
        pageErrors,
        screenshots,
        receipt,
        sourceSha256: { before, after },
        lateReplies: ['files.textPreview / file switch', 'evidence.driveLetters / evidence switch'],
        indexDelete: { cancel: 'unchanged', confirm: 'removed' },
      },
      null,
      2,
    ),
  );
  console.log('生产 Electron 流程通过 · 0 pageErrors · 源样本 SHA-256 不变');
} finally {
  await desktop.close();
}
