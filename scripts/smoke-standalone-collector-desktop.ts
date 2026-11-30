/** Production Electron bridge, native bundle adapter and SQLite; all evidence is synthetic. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { buildSyntheticCollector } from '../tests/collector-fixture';
import type { AppRequest, BundleRecord, CollectionRunRecord } from '@contracts';

const repo = resolve('.');
const run = await mkdtemp(join(repo, '.work', 'collector-desktop-'));
const source = join(run, 'field-package');
const collector = await buildSyntheticCollector(join(run, 'synthetic-kit'));
const collected = await collector.invoke(
  ['collect', '--out-dir', source, '--days', '7', '--attachments', '--evtx'],
  'partial',
);
assert.equal(collected.code, 3, collected.stderr);
const env: NodeJS.ProcessEnv = {
  ...process.env,
  MAILUO_REPO_ROOT: repo,
  MAILUO_DATA_ROOT: join(run, 'workspace'),
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [repo, '--user-data-dir=' + join(run, 'profile')],
  env: Object.fromEntries(
    Object.entries(env).filter((p): p is [string, string] => p[1] !== undefined),
  ),
});
const page = await app.firstWindow();
const pageErrors: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
page.setDefaultTimeout(15_000);
const button = (name: string) => page.getByRole('button', { name, exact: true });
async function invoke(request: AppRequest) {
  const result = await page.evaluate((request) => window.mailuo!.invoke(request), request);
  assert(result.ok, JSON.stringify(result));
  return result.data;
}
try {
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await button('创建案件').first().click();
  await page.getByLabel('案件名称').fill('独立采集合成包');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await button('现场采集').click();
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, source);
  await button('导入附件包').click();
  await button('开始导入附件包').click();
  const card = page.locator('.bundle-card').filter({ hasText: '清单与附件核验通过' });
  await card.waitFor({ timeout: 60_000 });
  await card.click();
  const details = page.getByRole('region', { name: '附件包详情' });
  await details.getByText(/独立采集端导入/).waitFor();
  await details.getByText(/采集部分成功/).waitFor();
  await details.getByText(/2026-11-30T09:00:00.123456789\+08:00/).waitFor();
  await details.getByText(/逐源诊断 · 1 个结果 \/ 1 项受限/).click();
  const sources = details.getByRole('list', { name: '逐源诊断结果' });
  await sources.getByText('合成安全通道').waitFor();
  await sources.getByText('访问被拒绝', { exact: true }).waitFor();
  const ws = (await invoke({ operation: 'workspace.get' })) as { cases: { id: string }[] };
  const bundle = (await invoke({
    operation: 'acquisition.bundle',
    caseId: ws.cases[0].id,
    bundleId: (await card.getAttribute('data-bundle-id'))!,
  })) as { record: BundleRecord; run: CollectionRunRecord };
  assert.equal(bundle.run.origin, 'standalone');
  assert.equal(bundle.run.exitCode, 7);
  assert.equal(bundle.run.diagnostics?.sources[0].recordCount, '18446744073709551615');
  const report = (await invoke({
    operation: 'acquisition.raw',
    caseId: ws.cases[0].id,
    reportId: bundle.record.reportId!,
  })) as { raw: string };
  assert.equal(report.raw, await readFile(join(source, 'report.json'), 'utf8'));
  await details.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(run, 'imported-diagnostics.png') });
  assert.deepEqual(pageErrors, []);
  await writeFile(
    join(run, 'result.json'),
    JSON.stringify(
      {
        passed: true,
        pageErrors,
        electron: await app.evaluate(() => process.versions.electron),
        origin: bundle.run.origin,
        outcome: bundle.run.collectorReceipt?.outcome,
        manifestState: bundle.record.manifestState,
        sourceRunId: bundle.run.collectorReceipt?.runId,
        screenshot: 'imported-diagnostics.png',
      },
      null,
      2,
    ),
  );
} catch (error) {
  await page.screenshot({ path: join(run, 'failure.png') }).catch(() => {});
  await writeFile(
    join(run, 'failure.txt'),
    await page
      .locator('main')
      .innerText()
      .catch(() => ''),
  );
  throw error;
} finally {
  await app.close();
}
console.log(run);
