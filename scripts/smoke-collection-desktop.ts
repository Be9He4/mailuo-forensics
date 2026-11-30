import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { readFile, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { AcquisitionService } from '@modules/acquisition/src/service';
import {
  batch2Sources,
  batch2WideCount,
  batch2LongDetail,
} from '../tests/fixtures/wininspect-batch2-sources';
import { syntheticReport } from '../tests/report-fixture';
import { observeReportIpc, hold, release, waitHeld } from '../tests/report-ipc-timing';
import { writeFile } from 'node:fs/promises';
const v = JSON.parse(await readFile('package.json', 'utf8')).version,
  resultDir = resolve(process.env.MAILUO_COLLECTION_SMOKE_OUTPUT ?? 'artifacts'),
  root = await mkdtemp(resolve('.work', `collection-ui-${v}-`)),
  repo = new SqliteWorkspaceRepository(join(root, 'workspace')),
  caseId = randomUUID(),
  other = randomUUID(),
  runId = randomUUID();
repo.insertCase({ id: caseId, name: '采集合成界面验收', createdAt: '2026-10-28T00:00:01Z' });
repo.insertCase({ id: other, name: '隔离案件', createdAt: '2026-10-28T00:00:00Z' });
const raw = JSON.stringify(syntheticReport());
const reports = new AcquisitionService(
  repo,
  {
    read: async () => {
      throw new Error('合成界面回归不读取本机报告');
    },
  },
  randomUUID,
  () => '2026-10-28T00:01:00Z',
);
const report = reports.importVerified(caseId, {
  raw,
  name: 'synthetic-worker-report.json',
  sha256: createHash('sha256').update(raw).digest('hex'),
});
repo.saveCollectionJob({
  id: runId,
  caseId,
  days: 1,
  attachments: false,
  evtx: false,
  state: 'partial',
  startedAt: '2026-10-28T00:00:00Z',
  finishedAt: '2026-10-28T00:01:00Z',
  exitCode: 0,
  reportId: report.id,
  issues: Array.from({ length: 50 }, (_, index) => `合成任务告警 ${index + 1}`),
  completedStages: ['主机信息'],
  executableSha256: '0'.repeat(64),
  worker: {
    protocolVersion: '1.0.0',
    diagnostics: {
      protocolVersion: '1.0.0',
      runId,
      generatedAt: '2026-10-28T00:01:00Z',
      sources: [
        {
          stage: 'event_log',
          sourceId: 'System/query-1/1',
          label: 'System',
          status: 'empty',
          recordCount: '0',
        },
        {
          stage: 'event_log',
          sourceId: 'Security/query-2/1',
          label: 'Security',
          status: 'access-denied',
          code: '5',
          detail: '合成夹具：拒绝读取安全通道',
        },
        {
          stage: 'event_log',
          sourceId: 'PowerShell/query-3/1',
          label: 'PowerShell',
          status: 'truncated',
          truncated: true,
          recordCount: '18446744073709551615',
          code: '1460',
          detail: '合成夹具：查询达到时间上限',
        },
        ...batch2Sources(),
      ],
    },
  },
});
repo.close();
const env = { ...process.env, MAILUO_DATA_ROOT: join(root, 'workspace') } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
delete env.MAILUO_REPO_ROOT;
const app = await electron.launch({
  args: [resolve('.'), `--user-data-dir=${join(root, 'profile')}`],
  env,
});
const page = await app.firstWindow();
const errors: string[] = [];
try {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  const legacyDisclosure = page.getByText('查看本机现场采集', { exact: true });
  if (await legacyDisclosure.isVisible()) await legacyDisclosure.click();
  await page.locator('.collection-card').waitFor();
  await page.locator('.collection-card').click();
  assert.equal(await page.getByRole('button', { name: '查看本次报告' }).count(), 1);
  await page.getByText('逐源诊断 · 1283 个结果 / 1042 项受限', { exact: true }).click();
  const sources = page.getByRole('list', { name: '逐源诊断结果' });
  await page.getByLabel('诊断阶段').selectOption('event_log');
  assert.equal(await sources.getByRole('listitem').count(), 2);
  const diagnostics = await sources.innerText();
  for (const value of [
    'Security/query-2/1',
    '访问被拒绝',
    '错误或原因码 5',
    '已截断',
    '1460',
    '18446744073709551615',
    '合成夹具：查询达到时间上限',
  ])
    assert.ok(diagnostics.includes(value), value);
  await page.getByLabel('诊断状态').selectOption('all');
  assert.equal(await sources.getByRole('listitem').count(), 3);
  assert.ok((await sources.innerText()).includes('可读，无记录'));
  await page.getByLabel('诊断阶段').selectOption('baseline');
  const next = page.getByRole('button', { name: '下一页诊断' });
  assert.equal(await sources.getByRole('listitem').count(), 24);
  assert.ok((await sources.innerText()).includes(batch2WideCount));
  for (let i = 0; i < 6; i++) await next.click();
  assert.equal(await next.isDisabled(), true);
  assert.equal(await sources.getByRole('listitem').count(), 16);
  assert.ok((await sources.innerText()).includes(batch2LongDetail));
  await page.getByLabel('诊断状态').selectOption('access-denied');
  assert.equal(await sources.getByRole('listitem').count(), 20);
  assert.ok(
    (await sources.getByRole('listitem').first().innerText()).includes('synthetic/baseline/2'),
  );
  assert.ok((await sources.innerText()).includes('错误或原因码 5'));
  await page.getByLabel('诊断状态').selectOption('all');
  assert.ok(
    (await sources.getByRole('listitem').first().innerText()).includes('synthetic/baseline/0'),
  );
  const warnings = page.locator('.job-warnings');
  await warnings.getByText('任务告警（50）', { exact: true }).click();
  const nextWarning = warnings.getByRole('button', { name: '下一页告警' });
  await nextWarning.click();
  await nextWarning.click();
  assert.equal(await nextWarning.isDisabled(), true);
  assert.ok((await warnings.innerText()).includes('合成任务告警 50'));
  await warnings.getByText('任务告警（50）', { exact: true }).click();
  assert.equal(await page.getByLabel('采集最近天数').inputValue(), '1');
  assert.equal(await page.getByLabel('采集附件包', { exact: true }).isChecked(), false);
  assert.equal(await page.getByLabel('额外导出 EVTX').isEnabled(), false);
  await page.getByLabel('采集附件包', { exact: true }).check();
  assert.equal(await page.getByLabel('额外导出 EVTX').isEnabled(), true);
  await page.getByLabel('额外导出 EVTX').check();
  await page.getByLabel('采集附件包', { exact: true }).uncheck();
  assert.equal(await page.getByLabel('额外导出 EVTX').isChecked(), false);
  await page.screenshot({ path: join(resultDir, `collection-${v}-synthetic.png`), fullPage: true });
  await observeReportIpc(app);
  await hold(app, 'acquisition.collections');
  await page.getByRole('button', { name: '刷新采集历史', exact: true }).click();
  await waitHeld(app);
  await page.locator('.case-switch').click();
  await page.locator('.case-picker').getByRole('button', { name: '隔离案件', exact: true }).click();
  await release(app);
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.collection-card').count(), 0);
  assert.equal(await page.locator('.collection-detail').count(), 0);
  assert.deepEqual(errors, []);
  await writeFile(
    join(resultDir, `collection-${v}-synthetic-desktop.json`),
    JSON.stringify(
      {
        passed: true,
        pageErrors: [],
        checks: [
          'synthetic persisted history renders through production IPC',
          '1,283 structured diagnostics: stage/status filter, bounded DOM, tail page, exact u64, long detail',
          'paginated task warnings',
          'default days/JSON and EVTX dependency',
          'late history response suppressed after case switch',
          'synthetic screenshot only',
        ],
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} finally {
  await app.close();
}
