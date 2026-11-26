import { chooseEvidenceEntry, openInspectorTab } from './workbench-navigation';
/** Real UI-to-application smoke test. Browser and dev server share one Cloud network context. */
import { spawn, execFile } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import type { AppRequest, AppResponse, CaseRecord, EvidenceRecord } from '@contracts';
async function api<T>(request: AppRequest): Promise<T> {
  const response = await fetch('http://127.0.0.1:5173/api/invoke', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  });
  const result = (await response.json()) as AppResponse;
  assert(result.ok, JSON.stringify(result));
  return result.data as T;
}
const playwrightModule = process.env.MAILUO_PLAYWRIGHT_MODULE ?? 'playwright';
const { chromium } = await import(playwrightModule);
const root = await mkdtemp(join(tmpdir(), 'mailuo-ui-'));
const source = join(root, 'evidence');
await mkdir(source);
const contents = 'MAILUO_SYNTHETIC_EVIDENCE\n电子证据来源核对\n';
await writeFile(join(source, '验证.txt'), contents);
const reportPath = join(root, 'report.json');
await writeFile(
  reportPath,
  JSON.stringify({
    tool: 'LovelyWinInspect synthetic UI fixture',
    started: null,
    finished: null,
    lookback_days: 7,
    host: { hostname: 'SYNTHETIC-UI-HOST' },
    processes: [],
    connections: [],
    persistence: [],
    accounts: [],
    group_members: [],
    sessions: [],
    events: [],
    log_gaps: [],
    files: [],
    baseline: [],
    findings: [],
    timeline: [],
    stages: [],
    errors: [],
    unknown_field: 'retained',
  }),
);
const server = spawn(process.execPath, ['--import', 'tsx', 'scripts/dev.ts', '--web'], {
  env: { ...process.env, MAILUO_DATA_ROOT: join(root, 'workspace') },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
server.stdout.on('data', (chunk) => (output += String(chunk)));
server.stderr.on('data', (chunk) => (output += String(chunk)));
let browser: any;
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(output);
    try {
      const response = await fetch('http://127.0.0.1:5173/api/invoke', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"operation":"workspace.get"}',
      });
      if (((await response.json()) as { ok?: boolean }).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert(ready, output);
  assert.equal(
    (await fetch('http://127.0.0.1:4318/api/invoke', { method: 'POST', body: '{}' })).status,
    403,
  );
  assert.equal(
    (
      await fetch('http://127.0.0.1:5173/api/invoke', {
        method: 'POST',
        headers: { origin: 'https://untrusted.invalid', 'content-type': 'application/json' },
        body: '{"operation":"workspace.get"}',
      })
    ).status,
    403,
  );
  browser = await chromium.launch({
    executablePath: process.env.MAILUO_TEST_CHROMIUM,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage({
    viewport: { width: 1520, height: 1000 },
    deviceScaleFactor: 1,
  });
  const errors: string[] = [];
  page.on('pageerror', (error: Error) => errors.push(error.message));
  await page.goto('http://127.0.0.1:5173', { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await mkdir('artifacts', { recursive: true });
  await page.screenshot({ path: 'artifacts/overview-dark.png', fullPage: true });
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('Cloud 合成流程验证');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await chooseEvidenceEntry(page, '登记文件夹');
  await page.getByLabel('本机绝对路径').fill(source);
  await page.getByRole('button', { name: '登记检材', exact: true }).click();
  await page.getByRole('cell', { name: '验证.txt', exact: true }).click();
  await page.getByText('MAILUO_SYNTHETIC_EVIDENCE', { exact: false }).waitFor();
  await openInspectorTab(page, '属性与时间');
  await page.getByRole('button', { name: 'SHA-256', exact: true }).click();
  await page.getByRole('button', { name: /任务中心/ }).click();
  await page
    .getByText(createHash('sha256').update(contents).digest('hex'), { exact: true })
    .waitFor();
  await page.screenshot({ path: 'artifacts/evidence-dark.png', fullPage: true });
  await page.getByRole('button', { name: '关闭任务中心' }).click();
  // Explicit rendering fixture: only the deleted flag is altered, bytes still come from the real source.
  await page.route('**/api/invoke', async (route: any) => {
    if (route.request().postDataJSON()?.operation !== 'files.list') return route.continue();
    const response = await route.fetch();
    const payload = await response.json();
    if (payload.ok) for (const item of payload.data.items) item.deleted = item.name === '验证.txt';
    await route.fulfill({ response, json: payload });
  });
  await page.getByRole('button', { name: '案件概览', exact: true }).click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  const deleted = page.locator('tbody tr').filter({ hasText: '验证.txt' });
  await deleted.getByText('已删除', { exact: true }).waitFor();
  await deleted.click();
  await page.getByText('MAILUO_SYNTHETIC_EVIDENCE', { exact: false }).waitFor();
  await page.screenshot({ path: 'artifacts/deleted-row-fixture.png' });
  await page.unroute('**/api/invoke');
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await page.getByRole('button', { name: '导入采集报告', exact: true }).click();
  await page.getByLabel('报告绝对路径').fill(reportPath);
  await page.getByRole('button', { name: '导入报告', exact: true }).click();
  await page.getByRole('heading', { name: 'SYNTHETIC-UI-HOST', exact: true }).click();
  await page.getByRole('heading', { name: '主机与概览', exact: true }).waitFor();
  await page.getByRole('button', { name: '查看原始 JSON', exact: true }).click();
  await page.locator('.report-raw pre').waitFor();
  assert.equal(
    JSON.parse(await page.locator('.report-raw pre').innerText()).unknown_field,
    'retained',
  );
  await page.getByRole('button', { name: /能力矩阵/ }).click();
  await page.getByLabel('搜索能力').fill('fs_docker_prepare');
  await page.getByText('files docker get', { exact: true }).waitFor();
  await page.getByText('files docker build', { exact: true }).waitFor();
  await page.getByRole('button', { name: '切换主题' }).click();
  await page.screenshot({ path: 'artifacts/capabilities-light.png', fullPage: true });
  if (process.env.MAILUO_LC_CLI) {
    const otherSource = join(root, 'evidence2');
    await mkdir(otherSource);
    await writeFile(join(otherSource, 'secondary.txt'), 'SECOND_EVIDENCE');
    const nativeCase = await api<CaseRecord>({
      operation: 'cases.create',
      name: '原生重开切换合成验收',
    });
    const first = await api<EvidenceRecord>({
      operation: 'evidence.addNative',
      caseId: nativeCase.id,
      path: source,
    });
    const second = await api<EvidenceRecord>({
      operation: 'evidence.addNative',
      caseId: nativeCase.id,
      path: otherSource,
    });
    await page.reload();
    await page.getByRole('button', { name: /原生重开切换合成验收/ }).waitFor();
    await page.getByRole('button', { name: '检材分析', exact: true }).click();
    await page.getByRole('button', { name: '重新打开', exact: true }).waitFor();
    let release!: () => void;
    let arrived!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const closeReceived = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    let released = false;
    const lateLists: unknown[] = [];
    await page.route('**/api/invoke', async (route: any) => {
      const request = route.request().postDataJSON();
      if (released && request.operation === 'files.list') lateLists.push(request);
      if (request.operation === 'evidence.closeNative' && request.evidenceId === first.id) {
        const response = await route.fetch(); // Real close completes; only response timing is controlled.
        arrived();
        await gate;
        await route.fulfill({ response });
      } else if (request.operation === 'evidence.closeNative' && request.evidenceId === second.id) {
        // Explicit failure fixture: test that a rejected close cannot trigger a new load.
        await route.fulfill({
          json: {
            ok: false,
            error: { code: 'TEST_CLOSE_FAILED', message: 'synthetic close failure' },
          },
        });
      } else await route.continue();
    });
    try {
      await page.getByRole('button', { name: '重新打开', exact: true }).click();
      await closeReceived;
      await page
        .locator('.browser-sidebar')
        .getByRole('button', { name: 'evidence2', exact: true })
        .click();
      await page.getByRole('cell', { name: '文件夹', exact: true }).first().click();
      await page.getByRole('cell', { name: 'secondary.txt', exact: true }).waitFor();
      const response = page.waitForResponse(
        (response: any) => response.request().postDataJSON()?.operation === 'evidence.closeNative',
      );
      released = true;
      release();
      await response;
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      assert(await page.getByRole('cell', { name: 'secondary.txt', exact: true }).isVisible());
      assert.deepEqual(
        lateLists,
        [],
        'Old reopen must not load after the evidence selection changes',
      );
      await page.getByRole('button', { name: '重新打开', exact: true }).click();
      await page.getByText('TEST_CLOSE_FAILED', { exact: false }).waitFor();
      assert.deepEqual(lateLists, [], 'Failed close must stop before another list request');
    } finally {
      release();
      await page.unroute('**/api/invoke');
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      passed: true,
      flows: [
        'empty workspace',
        'create case',
        'register real directory',
        'read real preview',
        'verify known SHA-256',
        'import real JSON file',
        'view retained raw report',
        'search actual baseline',
        'theme switch',
        'deleted row fixture retains readable preview',
        ...(process.env.MAILUO_LC_CLI
          ? [
              'switch evidence while real close response is delayed',
              'close failure fixture stops reload',
            ]
          : []),
      ],
      pageErrors: errors,
    }),
  );
} finally {
  await browser?.close();
  if (process.platform === 'win32' && server.exitCode === null && server.pid) {
    await new Promise<void>((resolve, reject) => {
      execFile('taskkill', ['/PID', String(server.pid), '/T', '/F'], (error) =>
        error ? reject(error) : resolve(),
      );
    });
  } else server.kill('SIGTERM');
  await new Promise<void>((resolve) => {
    if (server.exitCode !== null) resolve();
    else server.once('exit', () => resolve());
  });
  await rm(root, { recursive: true, force: true });
}
