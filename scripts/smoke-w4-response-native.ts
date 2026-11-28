/** Exercise the locked production port through the real UI, stopping before execution. */
import assert from 'node:assert/strict';
import { access, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';

const run = await mkdtemp(resolve(process.argv[2] ?? '.work', 'desktop-native-'));
const workspace = join(run, 'workspace');
const env = { ...process.env, MAILUO_DATA_ROOT: workspace };
delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
delete (env as NodeJS.ProcessEnv).MAILUO_DEV_URL;
const app = await electron.launch({
  args: [resolve('.'), '--user-data-dir=' + join(run, 'profile')],
  env,
});
const pageErrors: string[] = [];
const page = await app.firstWindow();
page.on('pageerror', (error) => pageErrors.push(error.message));
page.setDefaultTimeout(45_000);
let count = 0;
try {
  const version = await app.evaluate(() => process.versions.electron);
  assert.equal(version, '45.0.0');
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await page.getByRole('button', { name: '现场处置', exact: true }).click();
  await page.getByRole('button', { name: '读取主机与令牌' }).click();
  await page.getByText('锁定程序 SHA-256').waitFor();
  await page.getByRole('button', { name: '确认主机并进入处置' }).click();
  const options = page.getByLabel('目标', { exact: true }).locator('option');
  await options.nth(1).waitFor({ state: 'attached' });
  count = (await options.count()) - 1;
  const scheduledTask = await options.evaluateAll((rows) => {
    const task = rows.find((row) => row.textContent?.trim().startsWith('计划任务 ·'));
    return (task as HTMLOptionElement | undefined)?.value;
  });
  assert(scheduledTask, 'no real readable Task Scheduler target');
  await page.getByLabel('目标', { exact: true }).selectOption(scheduledTask);
  await page.getByLabel('动作', { exact: true }).selectOption('disable_task');
  await page.getByRole('button', { name: '运行无写预检' }).click();
  await page.getByRole('heading', { name: '预检 · 禁用计划任务' }).waitFor();
  await page.getByText('xmlSha256', { exact: true }).waitFor();
  await page.screenshot({ path: join(run, 'preflight.png'), fullPage: true });
  await page.getByRole('button', { name: '核对并确认执行' }).click();
  const confirm = page.getByRole('dialog', { name: '二次确认处置' });
  const fingerprint = await confirm.locator('code').textContent();
  assert.match(fingerprint?.trim() ?? '', /^[a-f\d]{64}$/);
  await page.screenshot({ path: join(run, 'confirmation.png'), fullPage: true });
  await confirm.getByRole('button', { name: '取消' }).click();
  await page.getByRole('button', { name: '读取处置审计' }).click();
  await page.getByText('尚未生成审计文件').waitFor();
  await page.getByRole('button', { name: '退出处置会话' }).click();
  await page.getByText('只读案件模式 · 处置未开启').waitFor();
  assert.deepEqual(pageErrors, []);
  await assert.rejects(access(join(workspace, 'response-audit.jsonl')), { code: 'ENOENT' });
  await assert.rejects(access(join(workspace, 'response-state')), { code: 'ENOENT' });
  await writeFile(
    join(run, 'result.json'),
    JSON.stringify(
      {
        passed: true,
        version,
        pageErrors,
        targetCount: count,
        nativePreflightAction: 'disable_task',
        confirmedFingerprintDisplayed: true,
        confirmedExecutionDispatched: false,
        responseStateCreated: false,
        responseAuditCreated: false,
      },
      null,
      2,
    ),
  );
} catch (error) {
  await page.screenshot({ path: join(run, 'failure.png'), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await app.close();
}
console.log(join(run, 'result.json'));
