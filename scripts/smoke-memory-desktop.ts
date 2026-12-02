/** Production Electron 45 with generated fixtures and a test-only CLI peer. Run after pnpm build. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type { AppRequest, CaseRecord, MemoryIndex } from '@contracts';
import { syntheticReport } from '../tests/report-fixture';
import { elfCore, ex05Sha, highAddress, memoryPeerPath } from '../tests/fixtures/memory-images';
import { fixturePython } from './fixture-python';

const root = await mkdtemp(join(tmpdir(), 'mailuo-ex05-desktop-'));
const offline = join(root, 'offline');
const output = join(root, 'output');
await Promise.all([mkdir(offline), mkdir(output)]);
const path = join(offline, 'synthetic-memory.core');
const wi = join(offline, 'report.json');
const waitingSource = join(offline, 'cancel-test.raw');
await writeFile(waitingSource, 'EX05-PEER-FIXTURE WAIT');
const payload = Buffer.concat([
  Buffer.from('EX05-PEER-FIXTURE\0'),
  ...Array.from({ length: 33 }, (_, i) => Buffer.from(`https://signal-${i}.example/test\0`)),
  Buffer.from(ex05Sha + '\0'),
  Buffer.from('UTF16-SMOKE-EX05', 'utf16le'),
  Buffer.alloc(2),
]);
const coreAddress = '18446744073709000000';
await writeFile(path, elfCore(payload, true, coreAddress));
await writeFile(
  wi,
  JSON.stringify({
    ...syntheticReport(),
    processes: [
      {
        name: 'ex05-agent.exe',
        pid: 4242,
        command_line: 'ex05-agent.exe --synthetic',
        sha256: ex05Sha,
      },
    ],
    connections: [{ remote_addr: '192.0.2.10' }],
    timeline: [{ time: '2026-01-01T00:05:06.123456789Z', title: 'SYNTHETIC WI TIME' }],
  }),
);
const sha = async (path: string) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
const before = await sha(path);
const env = {
  ...process.env,
  MAILUO_DATA_ROOT: join(root, 'workspace'),
  MAILUO_VOL3_CMD: resolve(memoryPeerPath),
} as Record<string, string>;
if (process.platform === 'win32') {
  env.MAILUO_VOL3_CMD = execFileSync(fixturePython(), ['-c', 'import sys; print(sys.executable)'], {
    encoding: 'utf8',
  }).trim();
  env.PYTHONPATH = resolve('tests/fixtures/memory-windows-peer');
  env.PYTHONDONTWRITEBYTECODE = '1';
  env.MAILUO_TEST_MEMORY_NODE = process.execPath;
  env.MAILUO_TEST_MEMORY_ROOT = offline;
}
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const launch = () =>
  electron.launch({ args: [resolve('.'), '--user-data-dir=' + join(root, 'profile')], env });
const errors: string[] = [];
const widths: { label: string; overflow: number }[] = [];
let app = await launch();
let page = await app.firstWindow();
function watch() {
  page.on('pageerror', (e) => errors.push(e.message));
}
watch();
const desktopVersion = await app.evaluate(() => process.versions.electron);
assert.match(desktopVersion, /^45\./);
const nav = (name: string) =>
  page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name, exact: true })
    .click();
const memory = () => page.getByRole('region', { name: '内存分析工作台' });
const memoryEntry = () => page.getByRole('button', { name: '内存分析', exact: true }).click();
const detail = () => memory().getByRole('region', { name: '内存记录详情' });
const pick = (target: string) =>
  app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, target);
async function call<T>(request: AppRequest) {
  const result = await page.evaluate((request) => window.mailuo!.invoke(request), request);
  if (!result.ok) throw new Error(result.error.code + ': ' + result.error.message);
  return result.data as T;
}
async function size(width: number) {
  await page.setViewportSize({ width, height: 850 });
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
}
async function width(label: string) {
  const overflow = await page.evaluate(() =>
    Math.max(
      0,
      ...[
        document.documentElement,
        ...document.querySelectorAll<HTMLElement>(
          '.main-shell,.memory-workspace,.memory-panel,.memory-table',
        ),
      ].map((element) => element.scrollWidth - element.clientWidth),
    ),
  );
  widths.push({ label, overflow });
  assert.equal(overflow, 0, label);
}
try {
  await size(1360);
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('EX05 桌面合成验收');
  await page.getByRole('dialog').getByRole('button', { name: '创建案件', exact: true }).click();
  const {
    cases: [{ id: caseId }],
  } = await call<{ cases: CaseRecord[] }>({ operation: 'workspace.get' });
  await nav('检材分析');
  await memoryEntry();
  await expect(memory().getByRole('heading', { name: '从离线镜像开始' })).toBeVisible();
  await expect(memory().getByLabel('引擎状态')).toContainText('CLI 探针已通过');
  await pick(path);
  await memory().getByRole('button', { name: '登记内存镜像' }).click();
  await expect(memory()).toContainText(before);
  await expect(memory()).toContainText('elf-core');
  await memory().getByText('头部与地址段').click();
  await expect(memory()).toContainText(coreAddress);
  await memory().getByRole('button', { name: '运行分析' }).click();
  await expect(memory().getByText(/已完成 · [3-9]\d 条/)).toBeVisible();
  await memory().getByRole('button', { name: '下一页' }).click();
  await expect(memory().getByRole('button', { name: /UTF16-SMOKE-EX05/ })).toBeVisible();
  await memory().getByRole('button', { name: '上一页' }).click();
  await expect(memory().getByRole('button', { name: /signal-0\.example/ })).toBeVisible();

  await memory().getByLabel('分析项').selectOption('pslist');
  await memory().getByRole('button', { name: '运行分析' }).click();
  await memory().getByRole('button', { name: 'ex05-agent.exe', exact: true }).click();
  await expect(detail()).toContainText(highAddress);
  await detail().getByRole('button', { name: '加入调查篮', exact: true }).click();
  await expect(detail().getByRole('button', { name: '已加入调查篮', exact: true })).toBeVisible();
  await pick(output);
  await memory().getByRole('button', { name: '导出分析结果' }).click();
  await expect(memory().getByText('已导出至', { exact: false })).toBeVisible();
  const directory = join(output, (await readdir(output))[0]);
  assert.equal(
    await readFile(join(directory, 'manifest_sha256.txt'), 'utf8'),
    (await sha(join(directory, 'memory.json'))) + '  memory.json\n',
  );
  await width('dark-wide');
  await page.screenshot({ path: join(root, 'memory-dark-wide.png') });
  await size(680);
  await width('dark-narrow');
  await page.getByRole('button', { name: '切换主题' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await width('light-narrow');
  await page.screenshot({ path: join(root, 'memory-light-narrow.png') });
  await size(1280);
  await pick(waitingSource);
  await memory().getByRole('button', { name: '登记内存镜像' }).click();
  await expect(memory().getByText(waitingSource, { exact: true })).toBeVisible();
  await memory().getByLabel('分析项').selectOption('pslist');
  await memory().getByRole('button', { name: '运行分析' }).click();
  await expect(memory().getByText('运行中 · 活动进程', { exact: true })).toBeVisible();
  await memory().getByRole('button', { name: '取消分析' }).click();
  await page.getByRole('button', { name: '确认取消', exact: true }).click();
  await expect(memory().getByText(/已取消 · 0 条/)).toBeVisible();
  await nav('调查与报告');
  await expect(page.getByRole('row').filter({ hasText: '离线内存分析记录' })).toContainText(
    'ex05-agent.exe',
  );
  await page.getByRole('button', { name: '回跳原记录', exact: true }).click();
  await expect(detail()).toContainText(highAddress);

  await call({ operation: 'acquisition.import', caseId, path: wi });
  await nav('综合研判');
  const timeRow = page.getByRole('row').filter({ hasText: '离线内存镜像 · synthetic-memory.core' });
  await expect(timeRow).toContainText('ex05-agent.exe');
  await expect(timeRow).toContainText('2026-01-01T03:05:06.123456789+03:00');
  await page.getByRole('tab', { name: /跨检材关联/ }).click();
  await page.getByRole('button', { name: '计算关联' }).click();
  await page.getByLabel('关联维度').selectOption('process');
  await expect(page.getByText('pid:4242', { exact: true }).first()).toBeVisible();
  await page.getByLabel('关联维度').selectOption('hash');
  await expect(page.getByText('text:sha256:' + ex05Sha, { exact: true }).first()).toBeVisible();
  await app.close();

  app = await launch();
  page = await app.firstWindow();
  watch();
  await nav('检材分析');
  await memoryEntry();
  const persisted = await call<MemoryIndex>({ operation: 'memory.list', caseId });
  const original = persisted.images.find((image) => image.sha256 === before);
  assert(original);
  await memory().getByLabel('已登记镜像').selectOption(original.id);
  await expect(memory()).toContainText(before);
  await memory().getByRole('button', { name: 'ex05-agent.exe', exact: true }).click();
  await expect(detail()).toContainText(highAddress);
  assert.deepEqual(
    persisted.runs.map((r) => r.state),
    ['cancelled', 'succeeded', 'succeeded'],
  );
  await nav('调查与报告');
  await page.getByRole('button', { name: '回跳原记录', exact: true }).click();
  await expect(detail()).toContainText(highAddress);
  assert.equal(await sha(path), before);
  assert.deepEqual(errors, []);
  const receipt = {
    desktopVersion,
    pageErrors: errors,
    widths,
    evidenceUnchanged: true,
    builtinAndSyntheticVolatility: true,
    cancellation: true,
    jsonManifest: true,
    basketAndSynthesis: true,
    builtinHashTextCorrelation: true,
    persistedRunCount: persisted.runs.length,
    directory: root,
  };
  await writeFile(join(root, 'receipt.json'), JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify(receipt, null, 2));
} finally {
  await app.close().catch(() => {});
  console.log('EX05 synthetic desktop artifacts:', root);
}
