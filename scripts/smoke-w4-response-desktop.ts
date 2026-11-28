import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';
import { _electron as electron } from 'playwright';
import type { AppRequest } from '@contracts';
import { win32AttributesAsset } from '@adapters/wininspect-worker-reparse';

const root = resolve('.');
const run = await mkdtemp(resolve(process.argv[2] ?? '.work', 'w4-synthetic-'));
if (process.platform === 'win32') {
  await mkdir(dirname(join(run, win32AttributesAsset)), { recursive: true });
  await copyFile(join(root, 'dist', win32AttributesAsset), join(run, win32AttributesAsset));
}
await build({
  entryPoints: ['tests/fixtures/w4-response-desktop.ts'],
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
delete env.MAILUO_DEV_URL;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [join(run, 'main.cjs'), '--user-data-dir=' + join(run, 'profile')],
  env: Object.fromEntries(
    Object.entries(env).filter((pair): pair is [string, string] => pair[1] !== undefined),
  ),
});
const errors: string[] = [];
const page = await app.firstWindow();
page.setDefaultTimeout(10000);
try {
  assert.equal(await app.evaluate(() => process.versions.electron), '45.0.0');
  page.on('pageerror', (error) => errors.push(error.message));
  const invoke = (request: AppRequest) =>
    page.evaluate((request) => window.mailuo!.invoke(request), request);
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  const denied = { ok: false, error: { code: 'WI_RESPONSE_MODE_FORBIDDEN' } };
  const blocked = await invoke({ operation: 'response.readAudit' });
  assert(!blocked.ok && blocked.error.code === denied.error.code);
  await page.getByRole('button', { name: '现场处置', exact: true }).click();
  await page.getByRole('button', { name: '读取主机与令牌' }).click();
  await page.getByText(/SYNTHETIC-W4/).waitFor();
  await page.getByRole('button', { name: '确认主机并进入处置' }).click();
  await page.getByLabel('目标').selectOption({ label: '合成计划任务' });
  await page.getByLabel('动作').selectOption('delete_task');
  for (const persisted of [true, false]) {
    await page.getByRole('button', { name: '运行无写预检' }).click();
    await page.getByText('合成：已启用').waitFor();
    await page.getByRole('button', { name: '核对并确认执行' }).click();
    const dialog = page.getByRole('dialog', { name: '二次确认处置' });
    await dialog.getByText('7'.repeat(64)).waitFor();
    await dialog.getByRole('button', { name: '确认执行' }).click();
    await page.getByRole('heading', { name: '部分成功' }).waitFor();
    await page.getByText(persisted ? '审计已落盘' : /auditPersisted: false/).waitFor();
  }
  await page.getByRole('button', { name: '读取处置审计' }).click();
  await page.getByText('结构核验通过 · 1 条记录').waitFor();
  const auditPanel = page.getByRole('region', { name: '处置审计' });
  await auditPanel.locator('summary').click();
  await auditPanel.getByText('合成：已启用').waitFor();
  await auditPanel.getByText('合成：未删除').waitFor();
  await auditPanel.getByText('合成任务仍登记').waitFor();
  await page.screenshot({ path: join(run, 'response-result.png'), fullPage: true });
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  const inCollection = await invoke({ operation: 'response.readAudit' });
  assert(inCollection.ok);
  const deniedTarget = await invoke({ operation: 'response.targets', sessionId: 'a'.repeat(36) });
  assert(!deniedTarget.ok && deniedTarget.error.code === denied.error.code);
  await page.getByRole('button', { name: '案件概览', exact: true }).click();
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  const final = await invoke({ operation: 'response.readAudit' });
  assert(!final.ok && final.error.code === denied.error.code);
  const audit = await readFile(join(run, 'workspace', 'response-audit.jsonl'), 'utf8');
  assert.equal(audit.trim().split('\n').length, 1);
  assert.deepEqual(errors, []);
} catch (error) {
  await page.screenshot({ path: join(run, 'failure.png'), fullPage: true }).catch(() => {});
  await writeFile(
    join(run, 'failure.txt'),
    (await page
      .locator('main')
      .innerText()
      .catch(() => '')) +
      '\n' +
      String(error),
  );
  throw error;
} finally {
  await app.close();
}
await writeFile(
  join(run, 'result.json'),
  JSON.stringify(
    {
      passed: true,
      synthetic: true,
      pageErrors: errors,
      receiptStatus: 'partial',
      auditWriteFailureDisplayed: true,
      auditPersistedEntries: 1,
    },
    null,
    2,
  ),
);
console.log(join(run, 'result.json'));
