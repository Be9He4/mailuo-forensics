import { openDockTab } from './workbench-navigation';
/** Audit the U2 views in production Electron on WSLg with only synthetic evidence. */
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { _electron as electron, expect } from 'playwright/test';
import type { AppRequest, CaseRecord, CaseRuntime, EvidenceRecord, FilePage } from '@contracts';

assert(process.env.MAILUO_LC_CLI, 'Set MAILUO_LC_CLI to the fixed CLI');
await mkdir('.work', { recursive: true });
const output = await mkdtemp(resolve('.work/ui-u2-desktop-'));
console.log('U2 artifacts:', output);
const scratch = join(output, 'scratch');
const tree = join(scratch, 'tree');
await mkdir(tree, { recursive: true });
await writeFile(join(tree, 'sample.txt'), 'Synthetic U2 evidence\n');
await mkdir(join(tree, 'nested'));

const image = join(scratch, 'fixture.ext4');
await writeFile(image, '');
await truncate(image, 8 * 1024 * 1024);
execFileSync('mkfs.ext4', ['-q', '-F', '-d', tree, image]);
const env = { ...process.env, MAILUO_DATA_ROOT: join(scratch, 'workspace') } as Record<
  string,
  string
>;
delete env.MAILUO_DEV_URL;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [
    resolve('.'),
    `--user-data-dir=${join(scratch, 'profile')}`,
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=9222',
  ],
  env,
});
const page = await app.firstWindow();
page.setDefaultTimeout(15_000);
await app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows()[0].setContentSize(1440, 900),
);
const pageErrors: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
const button = (name: string) => page.getByRole('button', { name, exact: true });
const tab = (name: string) => page.locator('.ui-tab').getByText(name, { exact: true });
const cell = (name: string) =>
  page.locator('.file-table-wrap').getByRole('cell', { name, exact: true });
const guide = page.locator('.native-case-guide');
const counts: Record<string, Record<string, number>> = {};

async function call<T = unknown>(request: AppRequest) {
  const response = await page.evaluate((body) => window.mailuo!.invoke(body), request);
  assert(response.ok, JSON.stringify(response));
  return response.data as T;
}

async function auditView(view: string) {
  for (const theme of ['dark', 'light'] as const) {
    if ((await page.evaluate(() => document.documentElement.dataset.theme ?? 'dark')) !== theme) {
      await button('切换主题').click();
    }
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const name = `${view}-${theme}`;
    await page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' });
    const { stdout } = await promisify(execFile)(
      resolve(process.env.MAILUO_UI_DETECTOR ?? '.github/skills/impeccable/scripts/impeccable'),
      ['detect', '--cdp', '9222', '--json'],
    ).catch((error) => {
      if (error.code !== 2 || !error.stdout) throw error;
      return { stdout: String(error.stdout) };
    });
    await writeFile(join(output, name + '.json'), stdout);
    const findings = JSON.parse(stdout) as { antipattern: string }[];
    counts[name] = {};
    for (const { antipattern } of findings) {
      counts[name][antipattern] = (counts[name][antipattern] ?? 0) + 1;
    }
  }
}

try {
  const { id: caseId } = await call<CaseRecord>({ operation: 'cases.create', name: 'U2 合成案件' });
  const { id: evidenceId } = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId,
    path: image,
  });
  const root = await call<FilePage>({
    operation: 'files.list',
    evidenceId,
    path: '',
    page: 0,
    pageSize: 100,
  });
  const volume = root.items.find(({ name }) => name === '分区0');
  assert(volume);
  const { items } = await call<FilePage>({
    operation: 'files.list',
    evidenceId,
    path: volume.path,
    page: 0,
    pageSize: 100,
  });
  const nodeId = items.find(({ name }) => name === 'sample.txt')!.path;
  await call({
    operation: 'bookmarks.save',
    caseId,
    evidenceId,
    target: { kind: 'file', nodeId },
    note: 'U2 合成书签',
  });
  await page.reload();

  await expect(page.getByText('工作区案件会话')).toBeVisible();
  await expect(page.getByText('各检材的原生分析库')).toBeVisible();
  await expect(
    page.getByRole('region', { name: '案件书签' }).getByText('U2 合成书签'),
  ).toBeVisible();
  const runtime = page.getByRole('region', { name: '案件运行态' });
  await expect(runtime.getByText(caseId, { exact: true })).toBeHidden();
  await runtime.getByText('会话详情与锁说明').click();
  await expect(runtime.getByText(caseId, { exact: true })).toBeVisible();
  await expect(runtime.getByText('case.db / facts.db', { exact: true })).toBeVisible();
  await runtime.getByText('会话详情与锁说明').click();
  await auditView('overview');

  await button('能力矩阵与引擎状态').click();
  await expect(page.getByText('基线已锁定')).toHaveClass(/tone-ok/);
  await auditView('about-header');
  const query = page.getByRole('textbox', { name: '搜索能力' });
  await query.fill('LC-153');
  await expect(page.getByText('Linux 差分已验 · Windows 待复验', { exact: true })).toBeVisible();
  await page.getByText('Linux 差分已验 · Windows 待复验', { exact: true }).scrollIntoViewIfNeeded();
  await auditView('about-matrix');
  await query.fill('LC-082');
  await expect(page.getByText('双平台已验', { exact: true })).toBeVisible();
  await query.fill('LC-011');
  await expect(page.getByText('153/153 项已接入', { exact: true })).toBeVisible();
  await expect(page.getByText(/limited · 已有端到端入口/)).toBeVisible();
  await query.clear();
  const modules = page.getByRole('region', { name: '引擎功能模块' });
  await expect(modules.getByText('提供案件列表、创建与删除的 IPC 接口。')).toBeVisible();
  await modules.getByText('上游原文', { exact: true }).first().click();
  await expect(modules.getByText('case_list/create/delete IPC')).toBeVisible();
  await auditView('about');
  await page.getByText('第三方开源许可与署名', { exact: true }).click();
  const notices = page.getByRole('region', { name: '开源许可' });
  await expect(notices.getByText('Noto Sans CJK SC（Noto 项目）· SIL OFL 1.1')).toBeVisible();
  await expect(
    notices.getByText('cf727b2bb09002e2513762cf3989cd3bccf0d8f8', { exact: true }),
  ).toBeVisible();
  await auditView('about-notices');

  await button('检材分析').click();
  await button('fixture.ext4').click();
  await cell('分区0').click();
  await cell('sample.txt').click();
  await openDockTab(page, '案件事实与标签');
  await expect(guide.getByRole('status')).toContainText('尚未打开');
  await expect(guide.getByText('CASE_NOT_OPEN', { exact: true })).toBeHidden();
  await guide.getByText('技术详情', { exact: true }).click();
  await expect(guide.getByText('CASE_NOT_OPEN', { exact: true })).toBeVisible();
  await guide.getByText('技术详情', { exact: true }).click();
  await expect(page.getByRole('region', { name: '案件事实与标签' }).getByRole('alert')).toHaveCount(
    0,
  );
  await auditView('facts-unmounted');
  await openDockTab(page, '检材与索引');
  await tab('卷索引').click();
  await expect(guide.getByRole('status')).toContainText('尚未打开');
  await expect(guide.getByText('CASE_NOT_OPEN', { exact: true })).toBeHidden();
  await guide.getByText('技术详情', { exact: true }).click();
  await expect(guide.getByText('CASE_NOT_OPEN', { exact: true })).toBeVisible();
  await guide.getByText('技术详情', { exact: true }).click();
  await auditView('indexes-unmounted');
  await guide.getByRole('button', { name: '打开原生案件' }).click();
  await expect
    .poll(async () => {
      const runtime = await call<CaseRuntime>({ operation: 'cases.runtime', caseId });
      return JSON.stringify(
        runtime.native.find((row) => row.evidenceId === evidenceId)?.record?.snapshots ?? [],
      );
    })
    .toContain('part:0');

  await button('刷新卷索引').click();
  await expect(page.getByText('未命名分区 · ext4')).toBeVisible();
  if (!(await cell('sample.txt').isVisible())) await cell('分区0').click();
  await cell('sample.txt').click();
  await expect(page.getByText(/所选：sample.txt/)).toBeVisible();
  await auditView('indexes-mounted');

  await call({
    operation: 'evidence.tagsEdit',
    evidenceId,
    upserts: { [nodeId]: '合成标签' },
    deleteNodeIds: [],
  });
  await openDockTab(page, '案件事实与标签');
  await tab('原生文件标签').click();
  await expect(page.getByRole('cell', { name: '合成标签', exact: true })).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: '案件事实与标签' })
      .getByRole('cell', { name: 'sample.txt', exact: true }),
  ).toBeVisible();
  await auditView('facts-mounted');
  await cell('nested').click();
  const facts = page.getByRole('region', { name: '案件事实与标签' });
  const knownTag = facts.getByRole('row').filter({ hasText: '合成标签' });
  await expect(knownTag.getByRole('cell', { name: '未解析路径', exact: true })).toBeVisible();
  await expect(knownTag.getByRole('button', { name: nodeId, exact: true })).toBeVisible();

  assert.deepEqual(pageErrors, []);
  const accessibility = [
    'low-contrast',
    'skipped-heading',
    'tiny-text',
    'side-tab',
    'script-error',
  ];
  assert(
    Object.entries(counts).every(
      ([name, view]) =>
        accessibility.every((key) => !view[key]) &&
        (!/^(overview|about)-/.test(name) || !view['nested-cards']),
    ),
    JSON.stringify(counts),
  );
} finally {
  await writeFile(join(output, 'result.json'), JSON.stringify({ counts, pageErrors }, null, 2));
  await app.close();
  await rm(scratch, { recursive: true, force: true });
}
