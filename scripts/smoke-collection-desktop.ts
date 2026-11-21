import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { readFile, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { observeReportIpc, hold, release, waitHeld } from '../tests/report-ipc-timing';
import { writeFile } from 'node:fs/promises';
const v = JSON.parse(await readFile('package.json', 'utf8')).version,
  root = await mkdtemp(resolve('.work', `collection-ui-${v}-`)),
  repo = new SqliteWorkspaceRepository(join(root, 'workspace')),
  caseId = randomUUID(),
  other = randomUUID();
repo.insertCase({ id: caseId, name: '采集合成界面验收', createdAt: '2026-10-28T00:00:01Z' });
repo.insertCase({ id: other, name: '隔离案件', createdAt: '2026-10-28T00:00:00Z' });
repo.saveCollectionJob({
  id: randomUUID(),
  caseId,
  days: 1,
  attachments: false,
  evtx: false,
  state: 'partial',
  startedAt: '2026-10-28T00:00:00Z',
  finishedAt: '2026-10-28T00:01:00Z',
  exitCode: 1,
  issues: ['SYNTHETIC: 完整 JSON 已保留，附件失败'],
  completedStages: ['主机信息'],
  executableSha256: '0'.repeat(64),
});
repo.close();
const env = { ...process.env, MAILUO_DATA_ROOT: join(root, 'workspace') } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [resolve('.')], env });
const page = await app.firstWindow();
const errors: string[] = [];
try {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await page.locator('.collection-card').waitFor();
  await page.locator('.collection-card').click();
  assert.equal(await page.getByLabel('采集最近天数').inputValue(), '1');
  assert.equal(await page.getByLabel('采集附件包', { exact: true }).isChecked(), false);
  assert.equal(await page.getByLabel('额外导出 EVTX').isEnabled(), false);
  await page.getByLabel('采集附件包', { exact: true }).check();
  assert.equal(await page.getByLabel('额外导出 EVTX').isEnabled(), true);
  await page.getByLabel('额外导出 EVTX').check();
  await page.getByLabel('采集附件包', { exact: true }).uncheck();
  assert.equal(await page.getByLabel('额外导出 EVTX').isChecked(), false);
  await page.screenshot({ path: `artifacts/collection-${v}-synthetic.png`, fullPage: true });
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
    `artifacts/collection-${v}-synthetic-desktop.json`,
    JSON.stringify(
      {
        passed: true,
        pageErrors: [],
        checks: [
          'synthetic persisted history renders through production IPC',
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
