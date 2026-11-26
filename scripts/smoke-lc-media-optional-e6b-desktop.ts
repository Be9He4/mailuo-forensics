/** Production Electron + fixed CLI. Held IPC results are real, only delivery timing is varied. */
import assert from 'node:assert/strict';
import { access, cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type { AppRequest, CaseRecord, EvidenceRecord } from '@contracts';
import { hold, observeReportIpc, release, requests, waitHeld } from '../tests/report-ipc-timing';
import { openInspectorTab } from './workbench-navigation';
import { sha256, writeMediaFixtures } from './lc-e6b-fixtures';

await mkdir('.work', { recursive: true });
const root = await mkdtemp(resolve('.work/lc-e6b-desktop-'));
console.log(root);
const dataRoot = join(root, 'workspace'),
  source = join(root, 'e6b-media'),
  other = join(root, 'e6b-other');
await mkdir(source);
await mkdir(other);
const { image, media } = await writeMediaFixtures(source);
const otherImage = join(other, 'other.png');
await cp(image, otherImage);
const samples = [image, media, otherImage];
const hashes = () => Promise.all(samples.map(sha256));
const before = await hashes();
const env = {
  ...process.env,
  MAILUO_DATA_ROOT: dataRoot,
  MAILUO_LC_CLI: resolve(
    process.env.MAILUO_LC_CLI ?? 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli',
  ),
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [resolve('.'), `--user-data-dir=${join(root, 'electron-profile')}`],
  env,
});
const page = await app.firstWindow();
page.setDefaultTimeout(12_000);
const version = await app.evaluate(
  ({ app }) => app.getVersion() + ' / Electron ' + process.versions.electron,
);
await app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900),
);
const pageErrors: string[] = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
const checks: string[] = [];
let passed = false;
let appClosed = false;
let failure: string | undefined;
let after: string[] | undefined;
async function call<T>(request: AppRequest): Promise<T> {
  const result = await page.evaluate((r) => window.mailuo!.invoke(r), request);
  assert(result.ok, JSON.stringify(result));
  return result.data as T;
}
const button = (name: string) => page.getByRole('button', { name, exact: true });
const panel = page.locator('.media-tools');
const mediaPanel = panel.getByRole('region', { name: '原生媒体临时文件' });
const mediaPath = mediaPanel.locator('dd').first();
const recognizeError = panel.getByRole('region', { name: '图片识别' }).getByRole('alert');
const file = (name: string) => page.getByRole('cell', { name, exact: true });
const sidebarRow = (name: string) =>
  page.locator('.browser-sidebar .tree-item-row').filter({ hasText: name });
async function select(name: string) {
  if (!(await file(name).count())) await page.locator('td[aria-label]').first().click();
  await file(name).click();
  await openInspectorTab(page, '媒体与识别');
  await expect(panel).toBeVisible();
}
async function prepare() {
  await button('准备原生媒体临时文件').click();
  await expect(mediaPath).toContainText('lovelycarve-preview-cache');
  return (await mediaPath.innerText()).trim();
}
async function gone(path: string) {
  await expect
    .poll(async () =>
      access(path).then(
        () => false,
        () => true,
      ),
    )
    .toBe(true);
  await assert.rejects(access(path), { code: 'ENOENT' });
}
async function cacheFiles() {
  return (await readdir(dataRoot, { recursive: true })).filter((entry) =>
    /lovelycarve-preview-cache[\\/][^\\/]+[\\/]\.tmp/.test(entry),
  );
}
try {
  await observeReportIpc(app, [
    'files.qrScan',
    'files.ocrScan',
    'files.nativeMediaCreate',
    'files.nativeMediaRelease',
  ]);
  const { id: caseId, name } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'E6-B 合成验收',
  });
  for (const path of [source, other])
    await call<EvidenceRecord>({ operation: 'evidence.addNative', caseId, path });
  await page.reload();
  await page.locator('.case-switch').click();
  await page.locator('.case-picker').getByRole('button', { name, exact: true }).click();
  await button('检材分析').click();
  await sidebarRow('e6b-media').locator('.tree-item').click();
  await page.locator('td[aria-label]').first().waitFor();
  await select('tone.wav');
  await openInspectorTab(page, '范围读取');
  const range = page.getByRole('region', { name: '文件范围读取' });
  await range.getByLabel('起始字节').fill('1');
  await range.getByLabel('读取字节数').fill('3');
  await button('读取范围').click();
  await expect(range.getByRole('status')).toContainText('偏移 1 · 已读 3 字节');
  await expect(range.getByLabel('范围字节（十六进制）')).toHaveText('00000001  49 46 46');
  await button('读下一段').click();
  await expect(range.getByRole('status')).toContainText('偏移 4 · 已读 3 字节');
  await page.screenshot({ path: join(root, '00-ranged-read.png') });
  checks.push('manual decimal offset and next range; known WAV bytes');
  await openInspectorTab(page, '媒体与识别');
  await expect(panel.getByText('当前构建：二维码未启用 · OCR未启用')).toBeVisible();
  const first = await prepare();
  assert.deepEqual(await readFile(first), await readFile(media));
  await expect(mediaPanel.getByText('租约 ID')).toBeVisible();
  await page.screenshot({ path: join(root, '01-media-lease.png') });
  await button('释放原生媒体租约').click();
  await expect(mediaPanel.getByRole('status')).toContainText('已释放租约并删除临时文件');
  await gone(first);
  checks.push('managed temporary file, exact bytes, visible lease, manual deletion');

  const active = await prepare();
  await sidebarRow('e6b-other').locator('.tree-item').click();
  await expect(panel).toHaveCount(0);
  await gone(active);
  checks.push('active media lease removed on evidence switch');

  await sidebarRow('e6b-media').locator('.tree-item').click();
  await page.locator('td[aria-label]').first().waitFor();
  await select('tone.wav');
  await hold(app, 'files.nativeMediaCreate');
  await button('准备原生媒体临时文件').click();
  await waitHeld(app);
  assert.equal((await cacheFiles()).length, 1, 'real native copy exists before late delivery');
  await file('sample.png').click();
  await openInspectorTab(page, '媒体与识别');
  await release(app);
  await expect.poll(async () => (await cacheFiles()).length).toBe(0);
  await expect(mediaPath).toHaveCount(0);
  assert.equal(
    (await requests(app)).filter(
      (r) => r.operation === 'files.qrScan' || r.operation === 'files.ocrScan',
    ).length,
    0,
  );
  checks.push('late native lease reply released when file changes; scans are not automatic');

  await button('二维码识别').click();
  await expect(recognizeError).toContainText('internal');
  await expect(recognizeError).toContainText('二维码识别未启用');
  await expect(recognizeError).toContainText('just build-full');
  await page.screenshot({ path: join(root, '02-qr-disabled.png') });
  await button('文字识别（OCR）').click();
  await expect(recognizeError).toContainText('internal');
  await expect(recognizeError).toContainText('文字识别（OCR）未启用');
  await expect(recognizeError).toContainText('just build-full');
  await expect(panel).not.toContainText('0 个文字区域');
  await page.screenshot({ path: join(root, '03-ocr-disabled.png') });

  await hold(app, 'files.qrScan');
  await button('二维码识别').click();
  await waitHeld(app);
  await file('tone.wav').click();
  await openInspectorTab(page, '媒体与识别');
  await release(app);
  await expect(panel.getByText('当前构建：二维码未启用 · OCR未启用')).toBeVisible();
  await expect(recognizeError).toHaveCount(0);
  checks.push('QR/OCR native failures and code visible; QR reply discarded on file switch');

  const last = await prepare();
  await hold(app, 'files.ocrScan');
  await button('文字识别（OCR）').click();
  await waitHeld(app);
  await sidebarRow('e6b-media').click({ button: 'right', position: { x: 48, y: 12 } });
  await page
    .locator('.ui-menu-popover:popover-open')
    .getByRole('button', { name: '释放原生会话', exact: true })
    .click();
  await expect(page.getByText('原生会话已释放', { exact: false })).toBeVisible();
  await gone(last);
  await release(app);
  await expect(panel).toHaveCount(0);
  assert.equal(await page.getByText('文字识别（OCR）未启用', { exact: false }).count(), 0);
  checks.push('active media removed and held OCR reply discarded on session release');

  await button('能力矩阵与引擎状态').click();
  await expect(page.getByText('二维码未启用 · OCR未启用', { exact: true })).toBeVisible();
  await page.screenshot({ path: join(root, '04-engine-build.png') });
  await app.close();
  appClosed = true;
  assert.deepEqual(await cacheFiles(), []);
  after = await hashes();
  assert.deepEqual(after, before);
  assert.deepEqual(pageErrors, []);
  passed = true;
} catch (error) {
  failure = error instanceof Error ? error.stack : String(error);
  if (!page.isClosed()) await page.screenshot({ path: join(root, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (!appClosed) {
    await release(app).catch(() => {});
    await app.close();
  }
  await writeFile(
    join(root, 'result.json'),
    JSON.stringify(
      { passed, version, checks, pageErrors, sourceSha256: { before, after }, failure },
      null,
      2,
    ),
  );
}
