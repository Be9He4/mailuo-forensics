import { chooseEvidenceEntry, openInspectorTab } from './workbench-navigation';
/** Production Windows Electron UI, IPC, SQLite and real CLI search workflow. */
import { _electron as electron, expect } from 'playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Workspace } from '@contracts';
const root = await mkdtemp(join(tmpdir(), 'mailuo-search-desktop-'));
const version = JSON.parse(await readFile(resolve('package.json'), 'utf8')).version as string;
const source = join(root, 'source');
await mkdir(join(source, 'nested'), { recursive: true });
const known = Buffer.from('prefix TOKEN_030 中文 TOKEN_030 end <b>字面</b>');
await writeFile(join(source, 'nested', 'known.txt'), known);
const utf16 = Buffer.from('开头𠮷🙂 关键词 结尾', 'utf16le');
await writeFile(join(source, 'utf16.bin'), utf16);
const env = {
  ...process.env,
  MAILUO_DATA_ROOT: join(root, 'workspace'),
  MAILUO_LC_CLI:
    process.env.MAILUO_LC_CLI ??
    resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
const errors: string[] = [];
try {
  app = await electron.launch({
    args: [resolve('.'), '--user-data-dir=' + join(root, 'desktop-profile')],
    env,
  });
  let page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('真实搜索桌面合成验收');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, source);
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await chooseEvidenceEntry(page, '打开原生检材');
  await page.getByRole('button', { name: '登记检材', exact: true }).click();
  const panel = page.getByRole('region', { name: '原生检材搜索' });
  await panel.getByLabel('搜索关键词').fill('known');
  await panel.getByRole('button', { name: '搜索', exact: true }).click();
  await panel.getByRole('button', { name: '查看命中', exact: true }).first().click();
  await page.getByText('known.txt', { exact: true }).last().waitFor();
  await panel.getByLabel('搜索类型').selectOption('content');
  await panel.getByLabel('搜索关键词').fill('TOKEN_030');
  await panel.getByRole('button', { name: '搜索', exact: true }).click();
  await panel.getByRole('button', { name: '查看命中', exact: true }).first().click();
  const preview = page.getByLabel('命中字节窗口');
  await preview.waitFor();
  await expect(preview.locator('mark')).toHaveCount(9);
  await openInspectorTab(page, '文本');
  let text = page.getByLabel('命中文本窗口');
  await text.waitFor();
  assert.equal(await text.locator('mark').textContent(), 'TOKEN_030');
  assert((await text.textContent())!.includes('<b>字面</b>'));
  assert.equal(await text.locator('b').count(), 0);
  await openInspectorTab(page, '十六进制');
  await expect(preview.locator('mark')).toHaveCount(9);
  await openInspectorTab(page, '属性与时间');
  await page.getByRole('button', { name: 'SHA-256', exact: true }).click();
  await page.getByRole('button', { name: /任务中心/ }).click();
  await page.getByText(createHash('sha256').update(known).digest('hex'), { exact: true }).waitFor();
  await page.getByRole('button', { name: '关闭任务中心' }).click();
  const target = join(root, 'export.bin');
  await page.getByRole('button', { name: '导出…', exact: true }).click();
  await page.getByLabel('导出目标').fill(target);
  await page.getByRole('button', { name: '导出文件', exact: true }).click();
  for (let i = 0; i < 100; i++) {
    const response = await page.evaluate<{ data: Workspace }>(
      'window.mailuo.invoke({operation:"workspace.get"})',
    );
    if (
      response.data.tasks.some(
        (t: any) => t.fileOperation?.destination === target && t.state === 'succeeded',
      )
    )
      break;
    await page.waitForTimeout(50);
    if (i === 99) throw new Error('export not terminal');
  }
  assert.deepEqual(await readFile(target), known);
  for (let i = 0; i < 100; i++) {
    if (await page.getByRole('button', { name: 'SHA-256', exact: true }).isEnabled()) break;
    await page.waitForTimeout(50);
  }
  await panel.getByLabel('搜索关键词').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `artifacts/search-${version}-overview.png`, fullPage: true });
  await openInspectorTab(page, '十六进制');
  await preview.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `artifacts/search-${version}-desktop.png`, fullPage: true });
  await panel.getByLabel('搜索编码').selectOption('UTF-16LE');
  await panel.getByLabel('搜索关键词').fill('关键词');
  await panel.getByRole('button', { name: '搜索', exact: true }).click();
  await panel.getByRole('button', { name: '查看命中', exact: true }).first().click();
  await preview.waitFor();
  await expect(preview.locator('mark')).toHaveCount(6);
  await openInspectorTab(page, '文本');
  text = page.getByLabel('命中文本窗口');
  await text.waitFor();
  assert.equal(await text.locator('mark').textContent(), '关键词');
  assert((await text.textContent())!.includes('𠮷🙂'));
  const utfTarget = join(root, 'utf16-export.bin');
  await page.getByRole('button', { name: '导出…', exact: true }).click();
  await page.getByLabel('导出目标').fill(utfTarget);
  await page.getByRole('button', { name: '导出文件', exact: true }).click();
  for (let i = 0; i < 100; i++) {
    const response = await page.evaluate<{ data: Workspace }>(
      'window.mailuo.invoke({operation:"workspace.get"})',
    );
    if (
      response.data.tasks.some(
        (t) => t.fileOperation?.destination === utfTarget && t.state === 'succeeded',
      )
    )
      break;
    await page.waitForTimeout(50);
    if (i === 99) throw new Error('UTF-16LE export did not complete');
  }
  assert.deepEqual(await readFile(utfTarget), utf16);
  await text.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `artifacts/search-${version}-utf16-text.png`, fullPage: true });
  await openInspectorTab(page, '十六进制');
  await expect(preview.locator('mark')).toHaveCount(6);
  await app.close();
  app = await electron.launch({
    args: [resolve('.'), '--user-data-dir=' + join(root, 'desktop-profile')],
    env,
  });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.getByText('搜索历史', { exact: true }).click();
  await page.getByRole('button', { name: '查看命中列表', exact: true }).first().click();
  await page.getByRole('button', { name: '查看命中', exact: true }).first().waitFor();
  await page.getByRole('button', { name: '查看命中', exact: true }).first().click();
  await openInspectorTab(page, '文本');
  await expect(page.getByLabel('命中文本窗口').locator('mark')).toHaveText('关键词');
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      passed: true,
      version,
      flows: [
        'native filename search',
        'content search',
        'exact highlighted bytes',
        'hash',
        'verified export',
        'restart history',
        'UTF-8 and UTF-16LE bounded text highlights, non-BMP characters, raw export and history locate',
      ],
      pageErrors: errors,
    }),
  );
} finally {
  await app?.close();
  assert(root.startsWith(join(tmpdir(), 'mailuo-search-desktop-')));
  await rm(root, { recursive: true, force: true });
}
