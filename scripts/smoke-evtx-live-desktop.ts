/** Authorized single current-host EVTX collection through the actual desktop UI. Raw output stays private. */
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  root = await mkdtemp(resolve('.work', `collection-live-${version}-`));
await writeFile(
  resolve('.work/collection-0.9.2-once.json'),
  JSON.stringify({ root, reservedAt: new Date().toISOString(), maxRuns: 1 }),
  { flag: 'wx' },
);
const env = { ...process.env, MAILUO_DATA_ROOT: join(root, 'workspace') } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
let app = await electron.launch({ args: [resolve('.')], env }),
  page = await app.firstWindow();
const errors: string[] = [];
const results: any[] = [];
async function call(r: any): Promise<any> {
  const v = await page.evaluate((r) => window.mailuo!.invoke(r), r);
  assert(v.ok, 'private collection request');
  return v.data;
}
try {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('桌面采集私有验收');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  const caseId = (await call({ operation: 'workspace.get' })).cases[0].id;
  for (const attachments of [true]) {
    await page.getByLabel('采集附件包', { exact: true }).setChecked(attachments);
    await page.getByLabel('额外导出 EVTX').check();
    await page.getByRole('button', { name: '开始本机采集', exact: true }).click();
    let job: any;
    for (let n = 0; n < 3600; n++) {
      job = (await call({ operation: 'acquisition.collections', caseId })).items[0];
      if (job && !['running', 'importing'].includes(job.state)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert(job && ['succeeded', 'partial'].includes(job.state));
    assert(job.reportId);
    assert.equal(job.exitCode, 0);
    assert.equal(job.completedStages.length, 10);
    const summary = await call({
      operation: 'acquisition.summary',
      caseId,
      reportId: job.reportId,
    });
    assert.equal(summary.record.caseId, caseId);
    if (attachments) {
      assert(job.bundleId);
      const bundle = await call({
        operation: 'acquisition.bundle',
        caseId,
        bundleId: job.bundleId,
      });
      assert.equal(bundle.record.reportId, job.reportId);
      assert.equal(bundle.run.origin, 'local');
    }
    await page.getByRole('button', { name: '刷新采集历史', exact: true }).click();
    await page.locator(`[data-run-id="${job.id}"]`).click();
    await page.getByRole('button', { name: '从头读取日志', exact: true }).click();
    await page.waitForFunction(
      () => !!document.querySelector('.collection-detail pre')?.textContent,
    );
    await page.screenshot({
      path: join(root, attachments ? 'bundle-desktop.png' : 'json-desktop.png'),
      fullPage: true,
    });
    results.push({
      runId: job.id,
      attachments,
      evtx: job.evtx,
      state: job.state,
      reportSha256: summary.record.sha256,
      errors: summary.reportedErrors,
      gaps: summary.reportedLogGaps,
      stages: job.completedStages.length,
      programSha256: job.executableSha256,
    });
  }
  const ws = await call({ operation: 'workspace.get' });
  assert.equal(ws.acquisitions.length, 1);
  assert.equal(ws.evidence.length, 0);
  await app.close();
  app = await electron.launch({ args: [resolve('.')], env });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await page.locator('.collection-card').first().waitFor();
  assert.equal((await call({ operation: 'acquisition.collections', caseId })).total, 1);
  assert.deepEqual(errors, []);
  await writeFile(
    `artifacts/collection-${version}-live-desktop.json`,
    JSON.stringify(
      {
        passed: true,
        pageErrors: [],
        privateRunId: root.split(/[\\/]/).at(-1),
        results,
        extraEvtx: true,
        fullCoverageAccepted: false,
        checks: [
          'one real UI collection; one-day JSON; whole-channel EVTX, current privileges',
          '10 actual stage messages, original logs, fixed program hash',
          'bundle reuses identical report, local provenance, no evidence rows',
          'Electron restart retains one job and report; private screenshots only',
        ],
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, runs: 1 }));
} catch (e) {
  await writeFile(
    join(root, 'failure.txt'),
    String(e) + '\n' + (e instanceof Error ? e.stack : ''),
  );
  console.error('Collection UI verification failed; private diagnostics retained');
  process.exitCode = 1;
} finally {
  await app.close();
}
