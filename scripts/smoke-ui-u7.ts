/** Production Electron; only synthetic case files, no live collection or remote sends. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { _electron as electron, expect, type Locator } from 'playwright/test';
import type { AppRequest, CaseRecord, EvidenceRecord, WechatScan } from '@contracts';
import { syntheticReport } from '../tests/report-fixture';
import { fixturePython } from './fixture-python';
import { buildSync } from 'esbuild';
import type { renderMetrics } from './ui-render-metrics';
import { resizeSmokeViewport } from './electron-smoke-viewport';

await mkdir('.work', { recursive: true });
const root = await mkdtemp(resolve('.work/ui-u7-'));
console.log('U7:', root);
const source = join(root, '检材'),
  memoryFile = join(root, '合成离线镜像.raw');
execFileSync(fixturePython(), [resolve('scripts/synthetic-wechat.py'), source]);
await writeFile(join(source, '记录.txt'), 'U7 SYNTHETIC ONLY');
await writeFile(memoryFile, Buffer.from('SYNTHETIC\0https://signal.example/test\0'));
const env = {
  ...process.env,
  MAILUO_DATA_ROOT: join(root, 'workspace'),
  MAILUO_REPO_ROOT: resolve('.'),
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [resolve('.'), '--user-data-dir=' + join(root, 'profile')],
  env,
});
try {
  const version = await app.evaluate(() => process.versions.electron);
  assert.equal(version, '45.0.0');
  const page = await app.firstWindow(),
    errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await page.context().newCDPSession(page);
  page.setDefaultTimeout(12000);
  const call = async <T>(request: AppRequest) => {
    const res = await page.evaluate((r) => window.mailuo!.invoke(r), request);
    assert(res.ok, JSON.stringify(res));
    return res.data as T;
  };
  const btn = (name: string) => page.getByRole('button', { name, exact: true });
  const nav = (name: string) =>
    page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('button', { name, exact: true })
      .click();
  const tab = async (name: RegExp) => {
    const target = page.getByRole('tab', { name });
    await target.press('Enter');
    await expect(target).toHaveAttribute('aria-selected', 'true');
  };
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: '双源对照 · 无障碍验收',
  });
  const { id: evidenceId } = await call<EvidenceRecord>({
    operation: 'evidence.addDirectory',
    caseId,
    path: source,
  });
  await call({
    operation: 'investigation.change',
    caseId,
    change: { kind: 'add', target: { kind: 'file', evidenceId, nodeId: '记录.txt' } },
  });
  await call({
    operation: 'investigation.change',
    caseId,
    change: {
      kind: 'save-note',
      note: {
        title: '时区复核记录',
        markdown: '逐条核对原始时间与来源。',
        itemIds: [],
        tagIds: [],
      },
    },
  });
  await call({
    operation: 'investigation.change',
    caseId,
    change: {
      kind: 'save-tag',
      tag: { name: '复核时间', category: 'verify', description: '尚未确认来源时区' },
    },
  });
  // Report export rejects the application source tree as well as the evidence root.
  const destination = await mkdtemp(join(tmpdir(), 'mailuo-u7-report-'));
  await call({
    operation: 'reports.export',
    caseId,
    destination,
    template: 'standard-case',
    format: 'all',
    sections: ['references', 'notes', 'tags'],
  });
  for (const host of ['终端甲', '终端乙']) {
    const base = syntheticReport(),
      path = join(root, host + '.json');
    await writeFile(
      path,
      JSON.stringify({
        ...base,
        host: { ...base.host, hostname: host },
        processes: [],
        files: [{ name: '合成报告.txt', path: 'C:/test/合成报告.txt', sha256: 'f'.repeat(64) }],
        timeline: [{ time: '2026-01-04T01:02:03.123456789', title: host + ' · 本地记录' }],
      }),
    );
    await call({ operation: 'acquisition.import', caseId, path });
  }
  await call({ operation: 'memory.register', caseId, path: memoryFile, raw: true });
  const scan = await call<WechatScan>({ operation: 'wechat.scan', evidenceId });
  const candidate = scan.candidates.find((c) => c.name === 'MicroMsg.db')!;
  await call({
    operation: 'wechat.prepare',
    evidenceId,
    scanId: scan.id,
    nodeId: candidate.nodeId,
  });
  await page.reload();
  // Compile the browser-only function without tsx's Node-side keepNames helper.
  const sourceJs = buildSync({
    entryPoints: ['scripts/ui-render-metrics.ts'],
    format: 'iife',
    globalName: 'audit',
    write: false,
  }).outputFiles[0].text;
  const metrics = await page.evaluateHandle<typeof renderMetrics>(
    '(()=>{' + sourceJs + ';return audit.renderMetrics})()',
  );
  const measure = (selector: string) => metrics.evaluate((read, sel) => read(sel), selector);
  type Result = ReturnType<typeof renderMetrics> & {
    name: string;
    width: number;
    height: number;
    theme: string;
    focus: boolean;
  };
  const states: Result[] = [];
  async function matrix(name: string, selector: string, interaction?: () => Promise<void>) {
    const surface = page.locator(selector);
    await expect(surface).toBeVisible();
    for (const [width, height] of [
      [1440, 900],
      [1024, 768],
      [960, 720],
    ]) {
      await resizeSmokeViewport(app, page, width, height);
      const { cssLayoutViewport } = await cdp.send('Page.getLayoutMetrics');
      assert.equal(cssLayoutViewport.clientWidth, width);
      assert.equal(cssLayoutViewport.clientHeight, height);
      for (const theme of ['dark', 'light']) {
        if ((await page.locator('html').getAttribute('data-theme')) !== theme)
          await btn('切换主题').click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        if (interaction) await interaction();
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        const audit = await measure(selector);
        assert(audit.samples > 0, name + ' empty audit');
        states.push({ name, width, height, theme, ...audit, focus: !!interaction });
        if (width === 960 || (width === 1440 && theme === 'dark'))
          await page.screenshot({ path: join(root, name + '-' + width + '-' + theme + '.png') });
        if (audit.issues.length) console.log(name, width, theme, audit.issues);
      }
    }
  }
  async function modal(trigger: Locator, title: string, inspect?: () => Promise<void>) {
    await expect(trigger).toBeEnabled();
    await trigger.press('Enter');
    const modal = page.getByRole('dialog', { name: title });
    await expect(modal).toBeVisible();
    await inspect?.();
    const controls = modal
      .locator(
        'button:enabled,input:enabled,select:enabled,textarea:enabled,summary,[tabindex="0"]',
      )
      .filter({ visible: true });
    await controls.last().focus();
    await page.keyboard.press('Tab');
    await expect(controls.first()).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(controls.last()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(modal).not.toBeVisible();
    await expect(trigger).toBeFocused();
  }
  async function modalMetrics(name: string) {
    const v = await measure('dialog:modal');
    const { width, height } = await page.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
    }));
    states.push({
      name,
      width,
      height,
      theme: (await page.locator('html').getAttribute('data-theme'))!,
      ...v,
      focus: true,
    });
    await page.screenshot({
      path: join(root, name + '-' + width + '-' + states.at(-1)!.theme + '.png'),
    });
  }
  await nav('综合研判');
  await page.getByRole('button', { name: /未归并／未知时区/ }).click();
  await page.getByRole('button', { name: /终端甲 · 本地记录/ }).click();
  await expect(page.getByRole('region', { name: '事件详情' })).toContainText('本地时区未知');
  await matrix('timeline', '.synthesis-page');
  await tab(/跨检材关联与关系图/);
  await btn('计算关联').click();
  await page.getByLabel('关联维度').selectOption('hash');
  await page.getByRole('table', { name: '跨检材关联结果' }).getByRole('button').first().click();
  await matrix('graph', '.synthesis-page', async () => {
    const node = page.locator('.graph-node[data-kind="file"]').first();
    await node.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.graph-selection')).toBeVisible();
  });
  await nav('调查与报告');
  await tab(/^调查篮/);
  await matrix('basket', '.investigation-page', () =>
    modal(btn('移除'), '确认移除', () => modalMetrics('remove')),
  );
  await tab(/^调查笔记/);
  await matrix('notes', '.investigation-page', () =>
    modal(btn('编辑'), '编辑调查笔记', () => modalMetrics('edit-note')),
  );
  await tab(/^标签管理/);
  await matrix('tags', '.investigation-page', () =>
    modal(btn('新建标签'), '新建案件标签', () => modalMetrics('new-tag')),
  );
  await tab(/^报告生成与历史/);
  await page.getByLabel('导出批次').selectOption({ index: 1 });
  await expect(page.locator('.investigation-receipt code')).toHaveCount(4);
  await matrix('reports', '.investigation-page');
  await tab(/^智能辅助/);
  const assistant = page.locator('.assistant');
  await assistant.getByRole('checkbox', { name: /调查篮.*记录.txt/ }).check();
  await assistant.getByRole('button', { name: /预览所选摘要/ }).click();
  await btn('生成草稿').click();
  await expect(assistant.locator('article').first()).toContainText('AI 草稿 · 待人工复核');
  await matrix('assistant', '.investigation-page', () =>
    modal(btn('拒绝草稿').first(), '拒绝这条草稿？', () => modalMetrics('reject')),
  );
  await btn('能力矩阵与引擎状态').click();
  await page.locator('.assistant-settings summary').click();
  await page.getByLabel('处理方式').selectOption('remote-openai-optin');
  await matrix('settings', '.assistant-settings');
  await nav('调查与报告');
  await call({
    operation: 'assistant.configure',
    config: {
      provider: 'remote-openai-optin',
      model: 'synthetic',
      endpoint: 'https://example.invalid/v1',
      remoteEnabled: true,
    },
  });
  await tab(/^智能辅助/);
  await assistant.getByRole('checkbox', { name: /调查篮.*记录.txt/ }).check();
  await assistant.getByRole('button', { name: /预览所选摘要/ }).click();
  await matrix('outbound', '.assistant', () =>
    modal(btn('复核外发载荷'), '确认本次外发', () => modalMetrics('confirm-send')),
  );
  await nav('案件概览');
  const workflow = page.locator('.workflow-form');
  await workflow.getByLabel('模板').selectOption('wechat');
  await workflow
    .getByLabel('数据库密钥（可选）')
    .fill(Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0')).join(''));
  await btn('启动工作流').click();
  const steps = page.getByRole('dialog', { name: '工作流步骤' });
  await expect(steps.getByText('微信专项分析 · 成功', { exact: true })).toBeVisible({
    timeout: 60000,
  });
  await steps.getByRole('button', { name: '关闭' }).click();
  await matrix('workflow', '.workflow:has(.workflow-form)', () =>
    modal(page.locator('main .workflow-run').first(), '工作流步骤', async () => {
      const artifacts = steps.locator('details').first();
      await artifacts.locator('summary').click();
      await modalMetrics('workflow-steps');
    }),
  );
  await nav('检材分析');
  await btn('内存分析').click();
  await expect(page.locator('.memory-data code')).toHaveText(/^[a-f0-9]{64}$/);
  await btn('运行分析').click();
  await expect(page.locator('.memory-row').first()).toBeVisible();
  await matrix('memory', '.memory-workspace');
  await btn('返回检材分析').click();
  await expect(btn('内存分析')).toBeFocused();
  await btn('微信专项分析').click();
  await btn('扫描微信目录').click();
  await expect(page.locator('.candidate').first()).toBeVisible();
  const keyBtn = page.locator('.candidate').filter({ hasText: 'MSG0.db' }).getByRole('button');
  await matrix('wechat', '.wechat-workspace', () =>
    modal(keyBtn, '解密微信数据库副本', () => modalMetrics('decrypt')),
  );
  const copies = page.getByLabel('已保存数据库');
  const messageCopy = copies.locator('option').filter({ hasText: 'MSG0.db' }).first();
  await copies.selectOption((await messageCopy.getAttribute('value'))!);
  await page.getByLabel('关键词', { exact: true }).fill('蓝鲸');
  await btn('应用筛选').click();
  await expect(page.locator('.wechat-row')).toHaveCount(1);
  await btn('定位附件').click();
  await expect(page.getByRole('img', { name: '检材原始附件预览' })).toBeVisible();
  await matrix('wechat-message', '.wechat-workspace');
  await btn('返回检材').click();
  await expect(btn('微信专项分析')).toBeFocused();
  const failures = states.filter((s) => s.issues.length);
  await writeFile(
    join(root, 'receipt.json'),
    JSON.stringify(
      { version, states, pageErrors: errors, passed: !failures.length && !errors.length },
      null,
      2,
    ),
  );
  assert.deepEqual(errors, []);
  assert.equal(failures.length, 0, JSON.stringify(failures.slice(0, 3)));
  console.log(states.length + ' rendered states passed');
} finally {
  await app.close();
}
