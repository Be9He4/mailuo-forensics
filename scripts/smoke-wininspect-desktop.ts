/** Actual Electron import of this run's private live report; all screenshots stay private. */
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { parseLosslessJson } from '@domain/json';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const captureVersion = process.env.MAILUO_CAPTURE_VERSION ?? version;
const live = JSON.parse(await readFile(`artifacts/wininspect-${captureVersion}-live.json`, 'utf8'));
const validationRoot = await mkdtemp(resolve('.work', `wininspect-desktop-${version}-`));
const privateRoot = resolve('.work', live.privateRunId);
assert(
  privateRoot.startsWith(resolve('.work') + '\\') || privateRoot.startsWith(resolve('.work') + '/'),
);
if (live.import.state !== 'passed') {
  await writeFile(
    `artifacts/wininspect-${version}-desktop.json`,
    JSON.stringify({ passed: false, executed: false, reason: 'report-size-limit' }, null, 2),
  );
  throw new Error('Report exceeds current import limit; desktop import not executed');
}
const reportPath = join(privateRoot, 'report.json'),
  bytes = await readFile(reportPath),
  report = parseLosslessJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as any;
const expected = createHash('sha256').update(bytes).digest('hex');
const env = { ...process.env, MAILUO_DATA_ROOT: join(validationRoot, 'workspace') } as Record<
  string,
  string
>;
delete env.ELECTRON_RUN_AS_NODE;
let app = await electron.launch({ args: [resolve('.')], env }),
  page = await app.firstWindow();
const errors: string[] = [];
const invoke = async (request: any): Promise<any> => {
  const response = await page.evaluate((r) => window.mailuo!.invoke(r), request);
  assert(response.ok, 'private report desktop operation');
  return response.data;
};
try {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('采集器真实报告验收');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as any;
  }, reportPath);
  await page.getByRole('button', { name: '导入采集报告', exact: true }).click();
  await page.getByRole('button', { name: '导入报告', exact: true }).click();
  await page.locator('.report-card').waitFor();
  assert.equal(await page.locator('.report-card').count(), 1);
  assert.equal(await page.locator('.report-card code').innerText(), expected);
  assert.deepEqual((await page.locator('.report-card strong').allTextContents()).map(Number), [
    report.processes.length,
    report.findings.length,
    report.errors.length + report.log_gaps.length,
  ]);
  await page.locator('.report-card').click();
  await page.getByRole('heading', { name: '主机与概览', exact: true }).waitFor();
  assert.equal(await page.locator('.report-raw').count(), 0);
  await page
    .locator('.report-sections')
    .getByRole('button', { name: /^进程 ·/ })
    .click();
  await page.locator('.report-table tbody tr').first().waitFor();
  assert.equal(
    await page.locator('.report-table tbody tr').count(),
    Math.min(50, report.processes.length),
  );
  await page.getByRole('button', { name: `采集错误 ${report.errors.length}`, exact: true }).click();
  await page.waitForFunction(
    (n) => document.querySelectorAll('.report-table tbody tr').length === n,
    report.errors.length,
  );
  await page
    .getByRole('button', { name: `日志缺口 ${report.log_gaps.length}`, exact: true })
    .click();
  await page.waitForFunction(
    (n) => document.querySelectorAll('.report-table tbody tr').length === n,
    report.log_gaps.length,
  );
  if (report.shadow_copies === null) {
    await page
      .locator('.report-sections')
      .getByRole('button', { name: /^卷影副本 ·/ })
      .click();
    await page.getByText('无法读取（原报告为 null）', { exact: false }).waitFor();
  }
  await page.getByRole('button', { name: '查看原始 JSON', exact: true }).click();
  await page.locator('.report-raw pre').waitFor();
  assert.equal(await page.locator('.report-raw pre').textContent(), bytes.toString('utf8'));
  await page.getByRole('button', { name: '关闭原始 JSON', exact: true }).click();
  await page.screenshot({ path: join(validationRoot, 'desktop-report.png'), fullPage: true });
  const workspace = await invoke({ operation: 'workspace.get' }),
    record = workspace.acquisitions[0];
  assert.equal(record.sha256, expected);
  assert.equal(record.finished, report.finished);
  await app.close();
  app = await electron.launch({ args: [resolve('.')], env });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await page.locator('.report-card').waitFor();
  assert.equal(await page.locator('.report-card code').innerText(), expected);
  const reopened = await invoke({
    operation: 'acquisition.get',
    caseId: record.caseId,
    reportId: record.id,
  });
  assert.deepEqual(reopened.report, report);
  assert.equal(reopened.record.finished, report.finished);
  assert.deepEqual(errors, []);
  await writeFile(
    `artifacts/wininspect-${version}-desktop.json`,
    JSON.stringify(
      {
        passed: true,
        executed: true,
        privateRunId: live.privateRunId,
        captureVersion,
        hostCollectionExecuted: false,
        validationWorkspace: validationRoot.split(/[\\/]/).at(-1),
        pageErrors: [],
        reportSha256: expected,
        checks: [
          'actual UI imports the private native Release report',
          'displayed counts and byte hash match original file',
          'structured overview, paginated processes, native errors/gaps and null shadow copies visible',
          'raw text only loaded on demand, all bytes and source times preserved',
          'Electron restart retains report and case binding',
        ],
        screenshots: 'Private case directory only',
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, privateRunId: live.privateRunId }));
} catch (error) {
  await writeFile(
    join(validationRoot, 'desktop-validation-failure.txt'),
    String(error) + '\n' + errors.join('\n'),
  );
  console.error(
    'Desktop live report validation failed; diagnostics retained in private run directory',
  );
  process.exitCode = 1;
} finally {
  await app.close();
}
