import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import { handoffNote, seedBookmarkHandoff } from '../tests/fixtures/bookmark-handoff';

assert(process.argv[2], 'Supply an existing directory for the demo HTML and screenshots');
const output = resolve(process.argv[2]);
const root = await mkdtemp(join(tmpdir(), 'mailuo-bookmark-handoff-'));
const fixture = await seedBookmarkHandoff(root);
const destination = join(output, 'mailuo-bookmarks.html');
const abandoned = join(output, 'abandoned.html');
const env: Record<string, string> = {
  ...process.env,
  MAILUO_DATA_ROOT: fixture.dataRoot,
  MAILUO_REPO_ROOT: resolve('.'),
  MAILUO_LC_CLI: join(root, 'engine-not-installed'),
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
try {
  app = await electron.launch({
    args: [resolve('.'), `--user-data-dir=${join(root, 'profile')}`],
    env,
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const pickCase = async (name: string) => {
    await page.locator('.case-switch').click();
    await page.locator('.case-picker').getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  };
  await pickCase('交接演示 <案件>');
  const panel = page.getByRole('region', { name: '案件书签' });
  const button = panel.getByRole('button', { name: '导出所选书签' });
  const select = panel.getByRole('checkbox', { name: '选择书签：/待复核.txt' });
  await expect(button).toBeDisabled();
  await select.check();

  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' });
  });
  await button.click();
  await expect(button).toBeEnabled();
  await expect(panel.getByRole('status')).toHaveCount(0);

  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = () =>
      new Promise((done) => {
        Reflect.set(globalThis, 'finishBookmarkSaveDialog', done);
      });
  });
  await button.click();
  await expect
    .poll(() => app!.evaluate(() => typeof Reflect.get(globalThis, 'finishBookmarkSaveDialog')))
    .toBe('function');
  await pickCase('另一案件');
  await app.evaluate((_, filePath) => {
    const finish = Reflect.get(globalThis, 'finishBookmarkSaveDialog');
    Reflect.deleteProperty(globalThis, 'finishBookmarkSaveDialog');
    finish({ canceled: false, filePath });
  }, abandoned);
  await expect(button).toBeDisabled();
  await pickCase('交接演示 <案件>');
  await expect(button).toBeDisabled();
  await select.check();

  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, destination);
  await button.click();
  await expect(panel.getByRole('status')).toContainText('已导出 1 项');
  await assert.rejects(access(abandoned), { code: 'ENOENT' });
  await panel.screenshot({ path: join(output, 'bookmark-panel.png') });

  const report = app.waitForEvent('window');
  await app.evaluate(({ BrowserWindow }, path) => {
    const window = new BrowserWindow({
      show: false,
      width: 1180,
      height: 690,
      webPreferences: { sandbox: true },
    });
    void window.loadFile(path);
  }, destination);
  const html = await report;
  await expect(html.getByRole('heading', { name: '案件书签清单' })).toBeVisible();
  await expect(html.getByRole('row')).toHaveCount(2);
  await expect(html.getByRole('row').nth(1)).toContainText('已移除登记 · 历史引用');
  assert.equal(await html.locator('.note').textContent(), handoffNote);
  await expect(html.locator('img, script')).toHaveCount(0);
  await html.screenshot({ path: join(output, 'bookmark-report.png'), fullPage: true });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, destination }));
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
