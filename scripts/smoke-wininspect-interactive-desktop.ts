/** Electron + real bridge + synthetic live port and report. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';
import { _electron as electron } from 'playwright';
import type { AppRequest } from '@contracts';
import { syntheticReport } from '../tests/report-fixture';

const root = resolve('.');
const run = await mkdtemp(join(root, '.work', 'wi-interactive-desktop-'));
const original = join(run, 'report.json');
const raw = JSON.stringify(syntheticReport());
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
await writeFile(original, raw);
if (process.platform === 'win32') {
  const asset = 'native/win32-x64/file-attributes.exe';
  const destination = join(run, asset);
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(join(root, 'dist', asset), destination);
}
await build({
  entryPoints: ['tests/fixtures/wi-interactive-desktop.ts'],
  outfile: join(run, 'main.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
  define: { 'import.meta.url': 'undefined' },
});
const env: NodeJS.ProcessEnv = {
  ...process.env,
  MAILUO_REPO_ROOT: root,
  MAILUO_DATA_ROOT: join(run, 'workspace'),
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [join(run, 'main.cjs'), '--user-data-dir=' + join(run, 'profile')],
  env: Object.fromEntries(
    Object.entries(env).filter((item): item is [string, string] => item[1] !== undefined),
  ),
});
const page = await app.firstWindow();
page.setDefaultTimeout(10_000);
const pageErrors: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
const call = (request: AppRequest) =>
  page.evaluate((request) => window.mailuo!.invoke(request), request);
const probe = { operation: 'acquisition.liveInspect', request: { kind: 'probe' } } as const;
const button = (name: string) => page.getByRole('button', { name, exact: true });
async function noOverflow() {
  assert(
    await page.evaluate(() => {
      const selectors = ['html', 'main', '.live-panel', '.marks-content', '.offline-content'];
      return selectors.every((selector) =>
        [...document.querySelectorAll<HTMLElement>(selector)].every(
          (element) => element.scrollWidth <= element.clientWidth + 1,
        ),
      );
    }),
    'horizontal overflow',
  );
}
try {
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  assert.deepEqual((await call(probe)).ok, false);
  await button('创建案件').first().click();
  await page.getByLabel('案件名称').fill('WI 合成检视');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await button('现场采集').click();
  await button('进入本机检视').click();
  await button('探测本机检视能力').click();
  await page.getByText(/主机：SYNTHETIC-LIVE/).waitFor();
  await button('驱动器与快捷位置').click();
  await button('合成根').click();
  await page.getByLabel('搜索文件名').fill('*.exe');
  await button('限额搜索').click();
  await button('sample.exe').click();
  await page.getByText(/敏感导入：WriteProcessMemory/).waitFor();
  await noOverflow();
  await page.screenshot({ path: join(run, 'pe-dark.png') });
  await button('进程模块').click();
  await page.getByLabel('本机 PID').fill('42');
  await page.getByLabel('本机进程启动时间（RFC3339）').fill('2026-11-30T01:00:00.1234567Z');
  assert(await button('查询进程模块').isDisabled());
  await page.getByLabel(/我已核对目标/).check();
  await button('查询进程模块').click();
  await page.getByText(/映像 9007199254740993 B/).waitFor();
  await button('返回只读案件').click();
  const blocked = await call(probe);
  assert(!blocked.ok && blocked.error.code === 'WI_LIVE_MODE_FORBIDDEN');
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [file],
    })) as typeof dialog.showOpenDialog;
  }, original);
  await button('导入采集报告').click();
  await button('导入报告').click();
  await page.locator('.report-card').click();
  await page
    .locator('.report-sections')
    .getByRole('button', { name: /^进程 ·/ })
    .click();
  await page.locator('.report-table tbody tr').first().click();
  await button('标注此条目').click();
  await page.getByLabel('研判标签').selectOption('Suspicious');
  await page.getByLabel('研判备注').fill('测试标注');
  await button('保存本案标注').click();
  await page.getByText('测试标注', { exact: true }).waitFor();
  await page.getByLabel('筛选标签').selectOption('Handled');
  await page.getByText('0 / 1 条本案标注', { exact: true }).waitFor();
  await page.getByLabel('筛选标签').selectOption('Suspicious');
  await button('编辑标注').click();
  await page.getByLabel('研判备注').fill('已复核的合成备注');
  await button('保存本案标注').click();
  await page.getByText('已复核的合成备注', { exact: true }).waitFor();

  // Check both themes at the desktop minimum and a narrower emulated CSS viewport.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 730));
  await button('返回报告').click();
  await page.getByTitle('切换浅色主题').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await button('本案研判标注').click();
  await page.getByText('已复核的合成备注', { exact: true }).waitFor();
  await page.setViewportSize({ width: 680, height: 720 });
  await noOverflow();
  await page.screenshot({ path: join(run, 'marks-light-narrow.png') });
  await button('返回报告').click();

  await app.evaluate(
    ({ dialog }, destination) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [destination],
      })) as typeof dialog.showOpenDialog;
    },
    join(run, 'synthetic-output'),
  );
  await button('只读重导出（CSV / HTML / JSON）').click();
  await page.getByLabel('重导出格式').selectOption('json');
  await button('选择目录并导出').click();
  await page.getByText('report.json', { exact: true }).waitFor();
  await page
    .getByLabel('导出内容', { exact: true })
    .selectOption({ label: '含本案标注的派生导出' });
  await button('选择目录并导出').click();
  await page.getByText('本案标注 SHA-256', { exact: true }).waitFor();
  await page.getByText('report-with-case-marks.json', { exact: true }).waitFor();
  await noOverflow();
  await page.screenshot({ path: join(run, 'derived-light-narrow.png') });
  await button('返回原报告').click();
  await button('本案研判标注').click();
  await button('删除标注').click();
  await button('确认删除').click();
  await page.getByText('0 / 0 条本案标注', { exact: true }).waitFor();
  assert.equal(sha(await readFile(original)), sha(raw));
  assert.deepEqual(pageErrors, []);
  await writeFile(
    join(run, 'result.json'),
    JSON.stringify(
      {
        passed: true,
        pageErrors,
        sourceSha256: sha(raw),
        screenshots: ['pe-dark.png', 'marks-light-narrow.png', 'derived-light-narrow.png'],
      },
      null,
      2,
    ),
  );
} catch (error) {
  await page.screenshot({ path: join(run, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await app.close();
}
console.log(run);
