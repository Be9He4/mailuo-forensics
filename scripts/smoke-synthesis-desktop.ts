/** WSLg production Electron + pinned native CLI, with only synthetic source bytes. Run after pnpm build. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type {
  AppRequest,
  AcquisitionRecord,
  CaseRecord,
  EvidenceRecord,
  InvestigationDocument,
  TaskRecord,
  TimelinePage,
  SynthesisEvent,
  CorrelationResult,
} from '@contracts';
import { syntheticReport } from '../tests/report-fixture';
import { observeReportIpc, hold, release, waitHeld } from '../tests/report-ipc-timing';
import { resizeSmokeViewport } from './electron-smoke-viewport';
import { fixturePython } from './fixture-python';

const root = await mkdtemp(join(tmpdir(), 'mailuo-synthesis-desktop-'));
console.log('EX02 smoke:', root);
const evidence = join(root, 'evidence'),
  inbox = join(root, 'inbox'),
  output = join(root, 'output');
const dataRoot = join(root, 'workspace');
await Promise.all([evidence, inbox, output].map((dir) => mkdir(dir)));
const original = join(evidence, 'synth-a.img'),
  modified = join(evidence, 'synth-b.img'),
  reportFile = join(inbox, 'synth-report.json');
await cp('third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1', original);
execFileSync(fixturePython(), [resolve('scripts/make-lc08-lc12-e2-ntfs.py'), modified], {
  env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
});
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const hash = async (path: string) => digest(await readFile(path));
const nativeCLI = process.env.MAILUO_LC_CLI;
assert(nativeCLI, 'Set MAILUO_LC_CLI to the fixed LovelyCarve CLI');
const env = {
  ...process.env,
  MAILUO_DATA_ROOT: dataRoot,
  MAILUO_LC_CLI: resolve(nativeCLI),
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [resolve('.'), '--user-data-dir=' + join(root, 'profile')],
  env,
});
const page = await app.firstWindow();
page.setDefaultTimeout(15_000);
const pageErrors: string[] = [];
const widths: { state: string; overflow: number }[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
const electronVersion = await app.evaluate(() => process.versions.electron);
assert.match(electronVersion, /^45\./);
const nav = (name: string) =>
  page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name, exact: true })
    .click();
const tab = (name: string) => page.getByRole('tab', { name, exact: true }).click();
async function call<T>(request: AppRequest): Promise<T> {
  const response = await page.evaluate((req) => window.mailuo!.invoke(req), request);
  if (!response.ok) throw new Error(JSON.stringify(response.error));
  return response.data as T;
}
async function task(request: AppRequest) {
  const { id } = await call<TaskRecord>(request);
  await expect
    .poll(
      async () => {
        const result = await call<TaskRecord>({ operation: 'tasks.get', taskId: id });
        if (result.state === 'failed' || result.state === 'cancelled')
          throw new Error(JSON.stringify(result));
        return result.state;
      },
      { timeout: 120_000 },
    )
    .toBe('succeeded');
}
async function fit(state: string) {
  const overflow = await page.evaluate(() => {
    const nodes = [
      document.documentElement,
      ...document.querySelectorAll(
        '.main-shell, main, .synthesis-page, .synth-pane, .network-graph, .synth-table',
      ),
    ];
    return Math.max(0, ...nodes.map((n) => n.scrollWidth - n.clientWidth));
  });
  widths.push({ state, overflow });
  assert.equal(overflow, 0, state);
  await page.screenshot({ path: join(root, state + '.png') });
}
async function artifact(name: string) {
  const { readdir } = await import('node:fs/promises');
  for (const dir of await readdir(output)) {
    const path = join(output, dir, name);
    const bytes = await readFile(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (bytes) {
      const manifest = await readFile(join(output, dir, 'manifest_sha256.txt'), 'utf8');
      assert.equal(manifest, digest(bytes) + '  ' + name + '\n');
      return bytes.toString('utf8');
    }
  }
  throw new Error('missing ' + name);
}
try {
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await resizeSmokeViewport(app, page, 1360, 900);
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'EX02 合成研判',
  });
  const evidenceIds: string[] = [];
  const rawTimeline: TimelinePage[] = [];
  const expectedImageHashes = await Promise.all([original, modified].map(hash));
  for (const path of [original, modified]) {
    const { id: evidenceId } = await call<EvidenceRecord>({
      operation: 'evidence.addNative',
      caseId,
      path,
    });
    evidenceIds.push(evidenceId);
    await task({ operation: 'timeline.build', evidenceId });
    const nativePage = await call<TimelinePage>({
      operation: 'timeline.page',
      evidenceId,
      filter: {},
      page: 0,
      pageSize: 100,
    });
    rawTimeline.push(nativePage);
    const file = nativePage.items.find((row) => row.content.endsWith('/file-with-12345'));
    assert(file?.nodeId, 'timeline fixture node is missing');
    await call({ operation: 'timeline.locate', evidenceId, nodeId: file.nodeId });
    await task({ operation: 'files.hash', evidenceId, path: file.nodeId });
  }
  const fixture = syntheticReport();
  const time = rawTimeline[0].items[0].epochSeconds;
  const day = new Date(time * 1000).toISOString().slice(0, 10);
  const exact = new Date(time * 1000).toISOString().replace('.000Z', '.123456789Z');
  const raw = JSON.stringify({
    ...fixture,
    timeline: [
      { time: exact, title: 'WI 纳秒合成事件', detail: 'precision-marker' },
      { time: '2025-01-04T01:02:03.123456789', title: 'WI 未知时区合成事件' },
    ],
    files: [
      {
        name: 'file-with-12345',
        path: 'C:\\Users\\alice\\file-with-12345',
        sha256: digest('12345'),
      },
    ],
    processes: [{ pid: 102, name: 'synthetic.exe', user: 'alice' }],
    connections: [{ remote_addr: '192.0.2.48', remote_port: 443 }],
  });
  await writeFile(reportFile, raw);
  const wi = await call<AcquisitionRecord>({
    operation: 'acquisition.import',
    caseId,
    path: reportFile,
  });
  await call({
    operation: 'investigation.change',
    caseId,
    change: {
      kind: 'save-note',
      note: {
        title: '合成人工线索',
        markdown: '192.0.2.48:443\naccount: alice',
        itemIds: [],
        tagIds: [],
      },
    },
  });
  await call({
    operation: 'acquisition.marks',
    caseId,
    reportId: wi.id,
    action: { kind: 'save', section: 'timeline', index: 0, tag: 'Suspicious', note: '合成标注' },
  });
  const derivedDir = join(dataRoot, 'wi-offline-SYN7H1');
  await mkdir(derivedDir);
  await writeFile(
    join(derivedDir, 'derived-analysis.json'),
    JSON.stringify({
      ruleVersion: '1.0.0',
      referenceTime: exact,
      sourceReportSha256: wi.sha256,
      findings: [],
      timeline: [
        {
          time: exact,
          title: 'W3 派生合成事件',
          detail: '独立保存的派生时间线',
          source: 'Synthetic fixture',
          severity: 'Low',
          tactic: null,
        },
      ],
      summary: { findings: 0, timeline: 1, highOrCritical: 0, logGaps: [] },
    }),
  );
  await page.reload();
  await nav('综合研判');
  const workbench = page.getByRole('region', { name: '综合研判', exact: true });
  const ready = async () => {
    await workbench.getByRole('button', { name: '应用筛选' }).waitFor();
    await expect(workbench.getByRole('button', { name: '应用筛选' })).toBeEnabled();
  };
  const events = page.getByRole('table', { name: '统一时间线事件' });
  await ready();
  await expect(events.getByRole('cell', { name: /synth-a.img/ }).first()).toBeAttached();
  await expect(events.getByRole('cell', { name: /synth-b.img/ }).first()).toBeAttached();
  await expect(workbench.getByRole('button', { name: '下一页', exact: true })).toBeEnabled();
  await workbench.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(workbench.getByText(/第 2 \/ /)).toBeVisible();
  await workbench.getByText(/时间线来源 · 4 项已选/).click();
  await workbench.getByLabel(/调查笔记与本案标注/).check();
  await workbench.getByLabel('事件类型').selectOption('笔记创建');
  await workbench.getByRole('button', { name: '应用筛选' }).click();
  await expect(events.getByRole('button', { name: '合成人工线索' })).toBeVisible();
  await workbench.getByLabel('事件类型').selectOption('');
  await workbench.getByLabel(/起始日期/).fill(day);
  await workbench.getByLabel(/结束日期/).fill(day);
  await workbench.getByLabel('关键词').fill('precision-marker');
  await workbench.getByRole('button', { name: '应用筛选' }).click();
  await expect(events.getByRole('button', { name: /WI 纳秒合成事件/ })).toBeVisible();
  await expect(events.getByRole('row')).toHaveCount(2);
  await app.evaluate(({ dialog }, dest) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [dest],
    })) as typeof dialog.showOpenDialog;
  }, output);
  const doExport = async () => {
    await workbench.getByRole('button', { name: '导出当前分组' }).click();
    await expect(workbench.getByText(/与 SHA-256 清单/)).toBeVisible();
  };
  await doExport();
  const csv = await artifact('timeline.csv');
  assert(csv.includes('123456789Z') && csv.includes(wi.id) && !csv.includes('未知时区合成事件'));
  await workbench.getByLabel('时间线导出格式').selectOption('json');
  await doExport();
  const json = JSON.parse(await artifact('timeline.json')) as { events: SynthesisEvent[] };
  assert.equal(json.events[0].sortEpochNs, (BigInt(time) * 1_000_000_000n + 123456789n).toString());
  await workbench.getByLabel('关键词').fill('');
  await workbench.getByRole('button', { name: /未归并／未知时区/ }).click();
  await expect(events.getByRole('button', { name: /WI 未知时区合成事件/ })).toBeVisible();
  await events.getByRole('button', { name: /WI 未知时区合成事件/ }).click();
  await expect(workbench.getByRole('region', { name: '事件详情' })).toContainText('本地时区未知');
  await workbench.getByRole('button', { name: '加入调查篮', exact: true }).click();
  await expect(workbench.getByRole('button', { name: '已加入调查篮' })).toBeVisible();
  await fit('1360-dark-unknown');

  await tab('跨检材关联与关系图');
  await workbench.getByLabel('纳入人工记录').check();
  await workbench.getByRole('button', { name: '计算关联' }).click();
  await workbench.getByLabel('关联维度').selectOption('path');
  const results = workbench.getByRole('table', { name: '跨检材关联结果' });
  await results.getByRole('button', { name: 'name:file-with-12345', exact: true }).click();
  const detail = workbench.getByRole('region', { name: '关联详情' });
  await expect(detail).toContainText(/不同 SHA256|不同 SHA-256/);
  const graph = workbench.getByRole('region', { name: '关联关系图' });
  await graph.locator('.graph-node[data-kind="evidence"]').first().click();
  await expect(graph.locator('.graph-edge.lit').first()).toBeVisible();
  await expect(
    workbench.getByRole('region', { name: '命中来源' }).getByText('定位依据'),
  ).toBeVisible();
  await graph.getByRole('button', { name: '放大' }).click();
  await expect(graph.getByRole('button', { name: '重置 · 120%' })).toBeVisible();
  const svg = graph.locator('svg[viewBox="0 0 752 292"]');
  await svg.scrollIntoViewIfNeeded();
  const point = await svg.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    for (const dy of [0.25, 0.35, 0.45, 0.55])
      for (const dx of [0.32, 0.38, 0.62]) {
        const x = bounds.x + dx * bounds.width,
          y = bounds.y + dy * bounds.height;
        if (document.elementFromPoint(x, y) === element) return { x, y };
      }
    return null;
  });
  assert(point, 'graph background is not hit-testable');
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x + 30, point.y + 7, { steps: 4 });
  await page.mouse.up();
  await expect(svg.locator(':scope > g')).not.toHaveAttribute('transform', /^translate\(0 0\)/);
  await graph.getByRole('button', { name: /重置/ }).click();
  await detail.getByRole('button', { name: '加入调查篮', exact: true }).click();
  await expect(detail.getByRole('button', { name: '已加入调查篮' })).toBeVisible();
  await workbench.getByRole('button', { name: '保存只读运行快照' }).click();
  await expect(workbench.getByText(/correlation.json 与 SHA-256 清单/)).toBeVisible();
  const saved = JSON.parse(await artifact('correlation.json')) as { results: CorrelationResult[] };
  assert(
    saved.results.some(
      (row) => row.dimension === 'hash' && row.key === 'sha256:' + digest('12345'),
    ),
  );
  assert(saved.results.some((row) => row.dimension === 'network' && row.key === 'ip:192.0.2.48'));
  assert(saved.results.some((row) => row.dimension === 'account' && row.key === 'account:alice'));
  assert(saved.results.some((row) => row.dimension === 'time'));
  await fit('1360-dark-graph');

  await resizeSmokeViewport(app, page, 960, 720);
  await graph.scrollIntoViewIfNeeded();
  await fit('960-dark-graph');
  await page.locator('[title="切换浅色主题"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await graph.scrollIntoViewIfNeeded();
  await fit('960-light-graph');
  await tab('统一时间线');
  await fit('960-light-timeline');
  await workbench.getByRole('button', { name: 'UTC 已归并' }).click();
  await workbench.getByLabel('关键词').fill('W3 派生合成事件');
  await workbench.getByRole('button', { name: '应用筛选' }).click();
  await events.getByRole('button', { name: /W3 派生合成事件/ }).click();
  await workbench.getByRole('button', { name: '回跳原来源' }).click();
  await expect(
    page.getByRole('heading', { name: /W3 派生时间线 · W3 派生合成事件/ }),
  ).toBeVisible();
  await nav('综合研判');
  await ready();
  await workbench.getByLabel('关键词').fill('precision-marker');
  await workbench.getByRole('button', { name: '应用筛选' }).click();
  await events.getByRole('button', { name: /WI 纳秒合成事件/ }).click();
  await workbench.getByRole('button', { name: '回跳原来源' }).click();
  await expect(page.locator('.report-detail')).toContainText('WI 纳秒合成事件');
  await nav('综合研判');
  await ready();
  await workbench.getByLabel('关键词').fill('file-with-12345');
  await workbench.getByRole('button', { name: '应用筛选' }).click();
  await events
    .getByRole('button', { name: /file-with-12345/ })
    .first()
    .click();
  await workbench.getByRole('button', { name: '回跳原来源' }).click();
  await expect(page.getByRole('region', { name: '已定位时间线事件' })).toContainText(
    'file-with-12345',
  );
  await nav('调查与报告');
  const basket = await call<InvestigationDocument>({ operation: 'investigation.get', caseId });
  assert.equal(basket.items.filter((item) => item.target.kind === 'synthesis').length, 2);
  const basketRow = page.getByRole('row').filter({ hasText: 'name:file-with-12345' });
  await basketRow.getByRole('button', { name: '回跳原记录' }).click();
  await expect(workbench.getByRole('region', { name: '已保存的调查篮引用' })).toContainText(
    'name:file-with-12345',
  );

  // Hold an actual A reply after the production handler returns it.
  await call<CaseRecord>({ operation: 'cases.create', name: 'EX02 隔离案件' });
  await page.reload();
  await expect(page.getByRole('button', { name: /EX02/ }).first()).toBeVisible();
  async function selectCase(label: string) {
    await page.locator('.case-switch').click();
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(page.locator('.case-switch')).toContainText(label);
  }
  await selectCase('EX02 合成研判');
  await nav('综合研判');
  await ready();
  await observeReportIpc(app, ['synthesis.timeline']);
  await hold(app, 'synthesis.timeline');
  await workbench.getByLabel('关键词').fill('precision-marker');
  await workbench.getByRole('button', { name: '应用筛选' }).click();
  await waitHeld(app);
  await selectCase('EX02 隔离案件');
  await expect(page.locator('.case-switch')).toContainText('EX02 隔离案件');
  await release(app);
  await ready();
  await expect(workbench.getByText('当前筛选没有事件。')).toBeVisible();
  await expect(workbench.getByText('WI 纳秒合成事件')).toHaveCount(0);
  await expect(workbench.getByRole('alert')).toHaveCount(0);

  for (const [i, evidenceId] of evidenceIds.entries()) {
    const after = await call<TimelinePage>({
      operation: 'timeline.page',
      evidenceId,
      filter: {},
      page: 0,
      pageSize: 100,
    });
    assert.deepEqual(after, rawTimeline[i]);
  }
  const after = await Promise.all([original, modified, reportFile].map(hash));
  const before = [...expectedImageHashes, digest(raw)];
  assert.deepEqual(after, before);
  assert.deepEqual(pageErrors, []);
  const receipt = {
    electronVersion,
    evidenceIds,
    reportId: wi.id,
    before,
    after,
    pageErrors,
    widths,
    lateCaseReplyDiscarded: true,
  };
  await writeFile(join(root, 'result.json'), JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify(receipt));
} catch (error) {
  await page.screenshot({ path: join(root, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await app.close();
}
