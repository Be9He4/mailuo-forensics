/** Run the built Electron app against disposable evidence and a loopback-only protocol peer. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import { assistantKinds, type AppRequest, type InvestigationDocument } from '@contracts';
import { assistantPeer } from '../tests/assistant-peer';
const root = await mkdtemp(join(tmpdir(), 'mailuo-ex06-desktop-'));
const source = join(root, 'source');
await mkdir(source);
const filename = '合成核查记录.txt';
await writeFile(join(source, filename), 'EX06 SYNTHETIC ONLY');
const peer = await assistantPeer();
const env = { ...process.env, MAILUO_DATA_ROOT: join(root, 'workspace') } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [resolve('.'), '--user-data-dir=' + join(root, 'profile')],
  env,
});
try {
  const version = await app.evaluate(() => process.versions.electron);
  assert.match(version, /^45\./);
  const page = await app.firstWindow();
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const call = async <T>(request: AppRequest) => {
    const r = await page.evaluate((payload) => window.mailuo!.invoke(payload), request);
    if (!r.ok) throw Error(JSON.stringify(r.error));
    return r.data as T;
  };
  const assistant = page.getByRole('region', { name: '智能辅助工作台' });
  const tab = (name: RegExp) => page.getByRole('tab', { name }).click();
  const enter = async () => {
    await page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('button', { name: '调查与报告', exact: true })
      .click();
    await tab(/^智能辅助/);
  };
  const settings = async () => {
    await page.getByRole('button', { name: '能力矩阵与引擎状态' }).click();
    await page.locator('.assistant-settings summary').click();
  };
  const widths: { theme: string; width: number; overflow: number }[] = [];
  const checkWidth = async (width: number, theme: string) => {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const overflow = await page.evaluate(() =>
      Math.max(
        0,
        ...[
          document.documentElement,
          ...document.querySelectorAll<HTMLElement>(
            '.main-shell,.investigation-content,.assistant,.assistant fieldset,.assistant .review,.assistant article',
          ),
        ].map((e) => e.scrollWidth - e.clientWidth),
      ),
    );
    widths.push({ width, theme, overflow });
    assert.equal(overflow, 0);
    await page.screenshot({ path: join(root, 'assistant-' + theme + '-' + width + '.png') });
  };
  await page.setViewportSize({ width: 1340, height: 900 });
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('合成调查 · EX06');
  await page.getByRole('dialog').getByRole('button', { name: '创建案件', exact: true }).click();
  const {
    cases: [{ id: caseId }],
  } = await call<{ cases: { id: string }[] }>({ operation: 'workspace.get' });
  const { id: evidenceId } = await call<{ id: string }>({
    operation: 'evidence.addDirectory',
    caseId,
    path: source,
  });
  await call({
    operation: 'investigation.change',
    caseId,
    change: { kind: 'add', target: { kind: 'file', evidenceId, nodeId: filename } },
  });
  for (const mode of ['offline', 'loopback']) {
    if (mode === 'loopback') {
      await settings();
      await page.getByLabel('处理方式').selectOption('local-loopback-openai');
      await page.getByLabel('模型服务地址').fill(peer.endpoint);
      await page.getByLabel('模型标识').fill('fixture/1');
      await page.getByRole('button', { name: '应用提供方设置' }).click();
      await expect(
        page.getByRole('status').filter({ hasText: '本次应用会话已应用此设置' }),
      ).toBeVisible();
    }
    await enter();
    await assistant.getByRole('checkbox', { name: new RegExp(filename) }).check();
    for (const kind of assistantKinds) {
      await assistant.getByLabel('辅助任务').selectOption(kind);
      await assistant.getByRole('button', { name: /预览所选摘要/ }).click();
      await expect(assistant.locator('.preview')).toContainText(filename);
      await assistant.getByRole('button', { name: '生成草稿', exact: true }).click();
      const article = assistant.locator('article').first();
      await expect(article).toContainText('AI 草稿 · 待人工复核');
      await expect(article).toContainText('已锚定引用');
      const text = mode + ' ' + kind + ' · 人工已比对原记录';
      await article.getByLabel('复核正文').fill(text);
      if (mode === 'offline' && kind === 'report') {
        await checkWidth(1340, 'dark');
        await checkWidth(680, 'dark');
        await page.getByRole('button', { name: '切换主题' }).click();
        await checkWidth(680, 'light');
      }
      await article.getByRole('button', { name: '采纳为调查笔记' }).click();
      await expect(article).toContainText('已采纳为调查笔记');
      await expect(article).toContainText(text);
      if (mode === 'loopback' && kind === 'tasks') {
        await article.getByRole('button', { name: '选择调查工作流' }).click();
        await expect(
          page.getByRole('region', { name: '自动工作流' }).getByLabel('模板'),
        ).toBeFocused();
        assert.deepEqual(await call({ operation: 'workflow.list', caseId }), []);
        await enter();
        await assistant.getByRole('checkbox', { name: new RegExp('调查篮.*' + filename) }).check();
      }
    }
    await tab(/^调查笔记/);
    await expect(page.locator('.note-body').filter({ hasText: mode + ' report' })).toContainText(
      '人工已比对原记录',
    );
    if (mode === 'offline') {
      assert.equal(peer.requests.length, 0);
      await page.setViewportSize({ width: 1340, height: 900 });
    }
  }
  assert.equal(peer.requests.length, 3);
  const notes = (await call<InvestigationDocument>({ operation: 'investigation.get', caseId }))
    .notes;
  assert.equal(notes.length, 6);
  assert(notes.every((n) => n.origin === 'assistant-reviewed' && n.itemIds.length === 1));
  // Exercise the real opt-in dialog without transmitting to an external host.
  await settings();
  await page.getByLabel('处理方式').selectOption('remote-openai-optin');
  await page.getByLabel('模型服务地址').fill('https://example.invalid/v1');
  await page.getByLabel('模型标识').fill('synthetic');
  await page.getByLabel('启用外部端点').check();
  await page.getByRole('button', { name: '应用提供方设置' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: '本次应用会话已应用此设置' }),
  ).toBeVisible();
  await enter();
  await assistant.getByRole('checkbox', { name: new RegExp('调查篮.*' + filename) }).check();
  await assistant.getByRole('button', { name: /预览所选摘要/ }).click();
  await assistant.getByRole('button', { name: '复核外发载荷' }).click();
  const dialog = page.getByRole('dialog', { name: '确认本次外发' });
  await expect(dialog).toContainText('https://example.invalid/v1/chat/completions');
  await expect(dialog).toContainText('SHA-256');
  await expect(dialog).not.toContainText(filename);
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(dialog).not.toBeVisible();
  assert.deepEqual(pageErrors, []);
  const receipt = {
    version,
    widths,
    pageErrors,
    offlineNotes: notes.filter((n) => n.assistant?.provider === 'offline-deterministic').length,
    loopbackNotes: notes.filter((n) => n.assistant?.provider === 'local-loopback-openai').length,
    workflowNavigationWithoutExecution: true,
    loopbackRequests: peer.requests.length,
    remotePreviewDismissed: true,
  };
  await writeFile(join(root, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify(receipt, null, 2));
} finally {
  await app.close();
  await peer.close();
  console.log('EX06 desktop artifacts:', root);
}
