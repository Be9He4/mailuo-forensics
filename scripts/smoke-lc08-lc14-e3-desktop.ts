import { dockCategoryTab, openDockTab, openInspectorTab } from './workbench-navigation';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type { AppRequest, CaseRecord, EvidenceRecord, FilePage, StoredDigest } from '@contracts';
import { hold, observeReportIpc, release, waitHeld } from '../tests/report-ipc-timing';
import { makeE3Fixtures, pixel } from './lc08-lc14-e3-fixtures';
import { sourceHashes } from './lc08-lc12-fixtures';

const cli = process.env.MAILUO_LC_CLI;
assert(cli, 'Set MAILUO_LC_CLI to the fixed LovelyCarve CLI');
const f = await makeE3Fixtures('desktop');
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
page.setDefaultTimeout(20_000);
await app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows()[0].setContentSize(1440, 1000),
);
const pageErrors: string[] = [],
  screenshots: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
const button = (name: string) => page.getByRole('button', { name, exact: true });
const cell = (name: string) =>
  page.locator('.file-table-wrap').getByRole('cell', { name, exact: true });
const tab = (name: string) => dockCategoryTab(page, '案件事实分类', name);
const section = (name: string) => page.getByRole('region', { name, exact: true });
const pane = page.locator('.preview-panel');
const facts = section('案件事实与标签');
async function call<T>(request: AppRequest) {
  const r = await page.evaluate((body) => window.mailuo!.invoke(body), request);
  assert(r.ok, r.ok ? '' : JSON.stringify(r.error));
  return r.data as T;
}
async function screenshot(file: string) {
  await page.screenshot({ path: join(f.root, file) });
  screenshots.push(file);
}

try {
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'E3 · 合成检材',
  });
  const add = (path: string) =>
    call<EvidenceRecord>({ operation: 'evidence.addNative', caseId, path });
  const e = await add(f.image);
  await add(f.other);
  const evidenceId = e.id;
  const list = (path: string) =>
    call<FilePage>({ operation: 'files.list', evidenceId, path, page: 0, pageSize: 100 });
  const volume = (await list('')).items.find((r) => r.kind === 'directory')!;
  const nodes = (await list(volume.path)).items;
  const nodeId = nodes.find((node) => node.name === 'pixel.png')!.path;
  const noteNode = nodes.find((node) => node.name === 'note.txt')!.path;
  await observeReportIpc(app);
  await page.reload();
  await button('检材分析').click();
  await button(basename(f.image)).click();
  await hold(app, 'files.flatList');
  await openDockTab(page, '递归平铺');
  await waitHeld(app);
  const flat = section('递归平铺浏览');
  await expect(flat.getByLabel('扩展名')).toBeDisabled();
  await expect(flat.getByLabel('定位根')).toBeDisabled();
  await release(app);
  await expect(flat.getByLabel('扩展名')).toBeEnabled();
  await expect(flat.getByLabel('定位根')).toBeEnabled();
  await openDockTab(page, '案件事实与标签');
  await tab('原生案件选项').click();
  await expect(facts.locator('.native-case-guide').getByRole('status')).toContainText('尚未打开');
  await expect(
    facts.locator('.native-case-guide').getByText('CASE_NOT_OPEN', { exact: true }),
  ).toBeHidden();
  await facts.locator('.native-case-guide').getByText('技术详情', { exact: true }).click();
  await expect(
    facts.locator('.native-case-guide').getByText('CASE_NOT_OPEN', { exact: true }),
  ).toBeVisible();
  await facts.locator('.native-case-guide').getByText('技术详情', { exact: true }).click();
  await facts.getByRole('button', { name: '打开原生案件', exact: true }).click();
  // Opening the native case remounts the facts panel and refreshes the root.
  // Do not navigate into the stale root row before that transition.
  await expect(facts.getByRole('status').filter({ hasText: '没有匹配的原生记录。' })).toBeVisible();
  await cell(volume.name).click();
  await cell('pixel.png').click();
  await expect(pane.locator('.preview-title-row strong')).toHaveText('pixel.png');

  await openInspectorTab(page, '多算法哈希');
  const hash = section('多算法哈希');
  for (const label of ['MD5', 'SHA-1', 'SHA-256', 'SM3'])
    await expect(hash.getByRole('checkbox', { name: label, exact: true })).toBeChecked();
  await button('计算哈希').click();
  for (const algo of ['md5', 'sha1', 'sha256', 'sm3'])
    await expect(
      hash.getByText(createHash(algo).update(pixel).digest('hex'), { exact: true }),
    ).toBeVisible();
  await expect(hash.getByText(`已计算 ${pixel.length} 字节`)).toBeVisible();
  await hash.getByRole('button', { name: '保存到原生案件' }).click();
  await expect(hash.getByText('已保存到原生案件')).toBeVisible();
  await screenshot('01-multi-hash.png');

  await openInspectorTab(page, '类型识别');
  const type = section('内容类型识别');
  await button('运行 Magika').click();
  await expect(type.getByText('image/png', { exact: true })).toBeVisible();
  await expect(type.getByText('Magika 模型推断')).toBeVisible();
  await pane.locator('.preview-meta-bar > summary').click();
  await expect(pane.locator('.preview-source')).toBeVisible();
  await expect(pane.locator('.preview-source')).not.toContainText('偏移');
  await type.getByRole('button', { name: '保存到原生案件' }).click();
  await expect(type.getByText('已保存到原生案件')).toBeVisible();

  await openInspectorTab(page, '原生标签');
  const label = section('原生标签');
  await label.getByLabel('文件标签').fill('待核对');
  await button('保存标签').click();
  await expect(label.getByText('已保存原生标签')).toBeVisible();
  await button('移除标签').click();
  await expect(label.getByText('已移除原生标签')).toBeVisible();
  await expect(label.getByLabel('文件标签')).toHaveValue('');
  await label.getByLabel('文件标签').fill('图像证据');
  await button('保存标签').click();
  await expect(label.getByText('已保存原生标签')).toBeVisible();

  if (!(await facts.isVisible())) await openDockTab(page, '案件事实与标签');
  if ((await tab('文件哈希').getAttribute('aria-selected')) !== 'true')
    await tab('文件哈希').click();
  await expect(facts.getByRole('cell', { name: 'pixel.png', exact: true })).toBeVisible();
  await expect(facts.getByText(/SM3 · [0-9a-f]{64}/)).toBeVisible();
  await button('查询所选文件').click();
  await expect(facts.getByLabel('节点 ID 查询')).toHaveValue(nodeId);
  await expect(facts.getByText(/SHA-256 · [0-9a-f]{64}/)).toBeVisible();
  await tab('文件类型').click();
  await expect(facts.getByRole('cell', { name: 'pixel.png', exact: true })).toBeVisible();
  await expect(facts.getByText(/png · image\/png/)).toBeVisible();
  await button('查询所选文件').click();
  await expect(facts.getByText(/png · image\/png/)).toBeVisible();
  await screenshot('02-file-types.png');

  await tab('原生文件标签').click();
  await expect(facts.getByText('图像证据', { exact: true })).toBeVisible();
  await expect(facts.getByRole('cell', { name: 'pixel.png', exact: true })).toBeVisible();
  await call({ operation: 'cases.nativeLock', caseId, evidenceId, locked: true });
  await button('使用所选文件').click();
  await facts.getByLabel('原生标签文本').fill('锁定期间不得写入');
  await button('保存单条标签').click();
  await expect(facts.getByRole('alert')).toContainText('CASE_LOCKED');
  await expect(facts.getByRole('alert')).toContainText('案件已锁定');
  assert.deepEqual(await call({ operation: 'evidence.tagsList', evidenceId }), {
    [nodeId]: '图像证据',
  });
  await call({ operation: 'cases.nativeLock', caseId, evidenceId, locked: false });
  await button('准备整表替换').click();
  const editor = facts.getByLabel('替换草稿 · 节点 ID → 标签（JSON）');
  const draft = JSON.stringify({ [noteNode]: '替换后标签' }, null, 2);
  await editor.fill(draft);
  await cell('note.txt').click();
  await expect(editor).toHaveValue(draft);
  await cell('pixel.png').click();
  await expect(editor).toHaveValue(draft);
  await button('检查并确认替换').click();
  const confirm = page.getByRole('dialog', { name: '替换此检材的全部原生标签？' });
  await expect(confirm).toBeVisible();
  await screenshot('03-replace-confirmation.png');
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await expect(button('检查并确认替换')).toBeFocused();
  const readTags = () =>
    call<Record<string, string>>({ operation: 'evidence.tagsList', evidenceId });
  assert.deepEqual(await readTags(), { [nodeId]: '图像证据' });
  await expect(facts.getByText('图像证据', { exact: true })).toBeVisible();
  await button('检查并确认替换').click();
  await button('确认覆盖标签').click();
  await expect(facts.getByText('已替换此检材的全部原生标签', { exact: true })).toBeVisible();
  await expect(facts.getByText('替换后标签', { exact: true })).toBeVisible();
  await expect(facts.getByText('图像证据', { exact: true })).toHaveCount(0);
  await expect(label.getByLabel('文件标签')).toHaveValue('');
  assert.deepEqual(await readTags(), { [noteNode]: '替换后标签' });

  await tab('原生案件选项').click();
  for (const [key, value] of [
    ['e3.review', 'ready'],
    ['other.option', 'present'],
  ]) {
    await facts.getByLabel('选项键', { exact: true }).fill(key);
    await facts.getByLabel('选项值', { exact: true }).fill(value);
    await button('保存案件选项').click();
    await expect(facts.getByText(`已保存 ${key}`, { exact: true })).toBeVisible();
    await expect(facts.getByRole('button', { name: key, exact: true })).toBeVisible();
  }
  await facts.getByLabel('选项键前缀').fill('e3.');
  await button('按前缀查询').click();
  await expect(facts.getByRole('button', { name: 'e3.review', exact: true })).toBeVisible();
  await expect(facts.getByRole('button', { name: 'other.option', exact: true })).toHaveCount(0);
  await screenshot('04-case-options.png');

  await openInspectorTab(page, '多算法哈希');
  await hold(app, 'files.multiHash');
  await button('计算哈希').click();
  await waitHeld(app);
  await cell('note.txt').click();
  await expect(pane.locator('.preview-title-row strong')).toHaveText('note.txt');
  await release(app);
  await expect(hash.getByRole('button', { name: '计算哈希' })).toBeEnabled();
  await expect(hash.getByRole('button', { name: '保存到原生案件' })).toHaveCount(0);

  await hold(app, 'evidence.tagsList');
  await tab('原生文件标签').click();
  await waitHeld(app);
  await button(basename(f.other)).click();
  await release(app);
  await openDockTab(page, '案件事实与标签');
  await tab('原生文件标签').click();
  await expect(facts.locator('.native-case-guide').getByRole('status')).toContainText('尚未打开');
  await expect(
    facts.locator('.native-case-guide').getByText('CASE_NOT_OPEN', { exact: true }),
  ).toBeHidden();
  await facts.locator('.native-case-guide').getByText('技术详情', { exact: true }).click();
  await expect(
    facts.locator('.native-case-guide').getByText('CASE_NOT_OPEN', { exact: true }),
  ).toBeVisible();
  await facts.locator('.native-case-guide').getByText('技术详情', { exact: true }).click();
  await expect(facts.getByText('替换后标签', { exact: true })).toHaveCount(0);
  await button(basename(f.image)).click();
  await openDockTab(page, '案件事实与标签');
  await expect(facts.getByText(/SM3 · [0-9a-f]{64}/)).toBeVisible();
  const digests = await call<Record<string, StoredDigest>>({
    operation: 'evidence.digestsList',
    evidenceId,
  });
  assert.equal(Object.keys(digests).length, 1);
  const tags = await readTags();
  assert.deepEqual(tags, { [noteNode]: '替换后标签' });
  const options = await call({ operation: 'cases.nativeOptionsList', evidenceId, prefix: 'e3.' });

  await hold(app, 'evidence.tagsList');
  await tab('原生文件标签').click();
  await waitHeld(app);
  await tab('原生案件选项').click();
  await release(app);
  await expect(facts.getByRole('button', { name: 'e3.review', exact: true })).toBeVisible();
  await expect(facts.getByText('替换后标签', { exact: true })).toHaveCount(0);

  await hold(app, 'evidence.tagsList');
  await tab('原生文件标签').click();
  await waitHeld(app);
  await button('释放会话').click();
  await expect(facts).toHaveCount(0);
  await release(app);
  await expect(facts).toHaveCount(0);
  const after = await sourceHashes(f.sources);
  assert.deepEqual(after, before);
  assert.deepEqual(pageErrors, []);
  await writeFile(
    join(f.root, 'result.json'),
    JSON.stringify(
      {
        cli,
        platform: process.platform,
        arch: process.arch,
        screenshots,
        pageErrors,
        sourceSha256: { before, after },
        digests,
        tags,
        options,
        tagReplacementCancel: 'unchanged',
        tagReplacementConfirm: 'persisted',
        lateReplies: [
          'files.multiHash / file switch',
          'evidence.tagsList / evidence switch',
          'evidence.tagsList / tab switch',
          'evidence.tagsList / session release',
        ],
      },
      null,
      2,
    ),
  );
  console.log('生产 Electron 流程通过 · 0 pageErrors · 源镜像不变');
} finally {
  await app.close();
}
