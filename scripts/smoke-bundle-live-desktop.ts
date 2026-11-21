/** Import the existing authorized native package through Electron; no new collection. */
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const live = JSON.parse(await readFile(`artifacts/bundle-${version}-live.json`, 'utf8'));
const capture = resolve('.work', live.privateRunId);
assert(capture.startsWith(resolve('.work') + '\\'));
const info = JSON.parse(await readFile(join(capture, 'PRIVATE_RUN.json'), 'utf8'));
const root = await mkdtemp(resolve('.work', `bundle-live-ui-${version}-`)),
  env = { ...process.env, MAILUO_DATA_ROOT: join(root, 'workspace') } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
let app = await electron.launch({ args: [resolve('.')], env }),
  page = await app.firstWindow();
const errors: string[] = [];
async function call(r: any): Promise<any> {
  const v = await page.evaluate((r) => window.mailuo!.invoke(r), r);
  assert(v.ok, 'private Electron request');
  return v.data;
}
try {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('原生附件私有桌面验收');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as any;
  }, info.packagePath);
  await page.getByRole('button', { name: '导入附件包', exact: true }).click();
  await page.getByRole('button', { name: '开始导入附件包', exact: true }).click();
  await page
    .locator('.bundle-card')
    .filter({ hasText: '清单与附件核验通过' })
    .waitFor({ timeout: 90000 });
  await page.locator('.bundle-card').click();
  await page.waitForFunction(
    (n) => document.querySelectorAll('.bundle-table-wrap tbody tr').length === n,
    live.files,
  );
  await page.locator('.report-card').click();
  await page.getByRole('heading', { name: '主机与概览', exact: true }).waitFor();
  await page
    .getByRole('button', { name: `采集错误 ${live.reportedErrors}`, exact: true })
    .waitFor();
  await page
    .getByRole('button', { name: `日志缺口 ${live.reportedLogGaps}`, exact: true })
    .waitFor();
  assert.equal(await page.locator('.report-card code').textContent(), live.reportSha256);
  await page.screenshot({ path: join(root, 'desktop-report.png'), fullPage: true });
  const workspace = await call({ operation: 'workspace.get' }),
    caseId = workspace.cases[0].id,
    record = (await call({ operation: 'acquisition.bundles', caseId }))[0];
  assert.equal(workspace.evidence.length, 0);
  const rows = await call({
    operation: 'acquisition.attachments',
    caseId,
    bundleId: record.id,
    pageSize: 100,
  });
  assert.equal(rows.total, live.files);
  assert(rows.items.every((i: any) => ['verified', 'control'].includes(i.status)));
  await app.close();
  app = await electron.launch({ args: [resolve('.')], env });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await page.locator('.bundle-card').waitFor();
  assert.equal(
    (await call({ operation: 'acquisition.bundle', caseId, bundleId: record.id })).record.reportId,
    record.reportId,
  );
  assert.deepEqual(errors, []);
  await writeFile(
    `artifacts/bundle-${version}-live-desktop.json`,
    JSON.stringify(
      {
        passed: true,
        pageErrors: [],
        privateWorkspace: root.split(/[\\/]/).at(-1),
        privateCaptureId: live.privateRunId,
        reportSha256: live.reportSha256,
        files: live.files,
        checks: [
          'real native package selected and imported through production IPC',
          'all attachment states/count and report SHA correct',
          'native errors and gaps remain visible',
          'Electron restart retains package and report, no evidence rows',
          'actual screenshot only in private directory',
        ],
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, files: live.files }));
} catch (e) {
  await writeFile(
    join(root, 'validation-failure.txt'),
    String(e) + '\n' + (e instanceof Error ? e.stack : ''),
  );
  console.error('Private Electron package validation failed; diagnostics retained privately');
  process.exitCode = 1;
} finally {
  await app.close();
}
