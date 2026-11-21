import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type {
  AppRequest,
  CaseRecord,
  CaseRuntime,
  EvidenceRecord,
  TaskRecord,
  TimelinePage,
  Workspace,
} from '@contracts';

const appRoot = resolve(process.argv[2]);
const run = resolve(process.argv[3]);
const fixtures = join(run, 'fixtures');
await mkdir(fixtures);
execFileSync('python', ['scripts/make-timeline-usn-fixtures.py', fixtures], { windowsHide: true });
const fixture = join(fixtures, 'populated.img');
const original = join(fixtures, 'no-journal.img');
await cp('third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1', original);
const oracle = JSON.parse(
  execFileSync('python', ['scripts/read-ntfs-time-fixture.py', original], {
    encoding: 'utf8',
    windowsHide: true,
  }),
) as { directoryIndex: string; standardInformation: string; mftFileName: string };
const workspace = join(run, 'workspace');
const env = { ...process.env, MAILUO_REPO_ROOT: appRoot, MAILUO_DATA_ROOT: workspace } as Record<
  string,
  string
>;
for (const key of ['MAILUO_LC_CLI', 'MAILUO_DEV_URL', 'ELECTRON_RUN_AS_NODE']) delete env[key];
const desktop = await electron.launch({
  executablePath: join(appRoot, 'electron/electron.exe'),
  args: [appRoot, `--user-data-dir=${join(run, 'profile')}`],
  env,
});
const page = await desktop.firstWindow();
const errors: string[] = [];
page.on('pageerror', (error) => errors.push(error.message));
async function invoke(request: AppRequest) {
  return page.evaluate((body) => window.mailuo!.invoke(body), request);
}
async function call<T>(request: AppRequest): Promise<T> {
  const response = await invoke(request);
  assert(response.ok, response.ok ? '' : JSON.stringify(response.error));
  return response.data as T;
}
async function waitTask(id: string) {
  await expect
    .poll(async () => {
      const task = (await call<Workspace>({ operation: 'workspace.get' })).tasks.find(
        (item) => item.id === id,
      );
      return task?.state === 'failed' ? task.error : task?.state;
    })
    .toBe('succeeded');
}
try {
  const { id: caseId } = await call<CaseRecord>({ operation: 'cases.create', name: '时间线验收' });
  const add = async (path: string) =>
    (await call<EvidenceRecord>({ operation: 'evidence.addNative', caseId, path })).id;
  const evidenceId = await add(fixture);
  await add(original);
  await add(join(fixtures, 'truncated-usn.img'));
  const protectedExport = await invoke({
    operation: 'timeline.export',
    evidenceId,
    filter: {},
    destination: fixture,
  });
  assert(!protectedExport.ok && protectedExport.error.code === 'EVIDENCE_WRITE');
  await page.reload();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  const sidebar = page.locator('.browser-sidebar .tree-item');
  await sidebar.filter({ hasText: 'populated.img' }).click();
  await page.getByRole('button', { name: '打开 NTFS 时间线' }).click();
  const panel = page.getByRole('region', { name: 'NTFS 时间线' });
  await panel.getByRole('button', { name: '建立时间线', exact: true }).click();
  const types = panel.getByLabel('事件类型');
  await expect(types).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByRole('button', { name: '下一页事件' })).toBeEnabled();
  await panel.getByRole('button', { name: '下一页事件' }).click();
  await expect(panel.getByText(/第 2 页/)).toBeVisible();
  const filter = { start: 1674432000, end: 1674518399, kind: 'file' } as const;
  await panel.getByLabel('开始日期（UTC）').fill('2023-01-23');
  await panel.getByLabel('结束日期（UTC）').fill('2023-01-23');
  await types.selectOption('file');
  await panel.getByRole('button', { name: '应用筛选' }).click();
  const row = panel.getByRole('row').filter({ hasText: '/1000-bytes-file' });
  await expect(row).toContainText(oracle.mftFileName);
  await expect(row).toContainText('MFT 记录（$FILE_NAME）');
  await row.getByRole('button', { name: '定位来源' }).click();
  await expect(page.locator('.preview-panel')).toContainText('1000-bytes-file');
  const expected = await call<TimelinePage>({
    operation: 'timeline.page',
    evidenceId,
    filter,
    page: 0,
    pageSize: 50,
  });
  assert(
    expected.items.some(
      (event) => event.originalTime === oracle.mftFileName && event.nodeId === 'ntfs:part:0:66',
    ),
  );
  const destination = join(run, 'timeline.csv');
  await panel.getByLabel('时间线 CSV 目标').fill(destination);
  await panel.getByRole('button', { name: '导出筛选结果' }).click();
  await expect(panel.getByText(`已导出 ${expected.total} 条：${destination}`)).toBeVisible();
  const csv = await readFile(destination, 'utf8');
  assert(csv.includes('源记录标识,原始记录') && csv.includes(oracle.mftFileName));
  assert(!csv.includes('renamed.txt') && csv.includes('ntfs:part:0:66'));
  await panel.getByRole('button', { name: '导出筛选结果' }).click();
  await expect(panel.getByRole('alert')).toBeVisible();
  assert.equal(await readFile(destination, 'utf8'), csv);
  await panel.getByRole('button', { name: 'USN 日志', exact: true }).click();
  await panel.getByRole('button', { name: '读取 USN 日志' }).click();
  await expect(panel.getByText('总数 3 · 第 1 页')).toBeVisible();
  await expect(panel.getByText('已知.txt', { exact: false })).toBeVisible();
  await expect(panel.getByText(/USN 4096/)).toBeVisible();
  await expect(panel.getByRole('button', { name: '定位来源' })).toHaveCount(0);
  await sidebar.filter({ hasText: 'no-journal.img' }).click();
  await panel.getByRole('button', { name: 'USN 日志', exact: true }).click();
  await panel.getByRole('button', { name: '读取 USN 日志' }).click();
  await expect(panel.getByText('此卷没有 $UsnJrnl 日志。')).toBeVisible();
  await sidebar.filter({ hasText: 'truncated-usn.img' }).click();
  await panel.getByRole('button', { name: 'USN 日志', exact: true }).click();
  await panel.getByRole('button', { name: '读取 USN 日志' }).click();
  await expect(panel.getByText('读取窗口已截断，后续记录未读，总数未知。')).toBeVisible({
    timeout: 30_000,
  });
  await expect(panel.getByText('first-v3.txt', { exact: false })).toBeVisible();
  await expect(panel.getByText('outside-window.txt', { exact: false })).toHaveCount(0);
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(run, 'usn.png') });
  const closing = await call<TaskRecord>({ operation: 'cases.close', caseId });
  await waitTask(closing.id);
  assert.equal((await call<CaseRuntime>({ operation: 'cases.runtime', caseId })).state, 'closed');
  await call({ operation: 'cases.open', caseId });
  const reopened = await call<TimelinePage>({
    operation: 'timeline.page',
    evidenceId,
    filter,
    page: 0,
    pageSize: 50,
  });
  assert.deepEqual(reopened, expected);
  assert.equal((await stat(fixture)).isFile(), true);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      passed: true,
      timeline: {
        preservedMftTime: oracle.mftFileName,
        directoryIndexTime: oracle.directoryIndex,
        filteredRows: expected.total,
        pagination: true,
        sourceLocation: true,
        csvNoOverwrite: true,
        persistedAfterReopen: true,
      },
      usn: {
        exactCount: 3,
        missing: true,
        truncatedV3UnknownTotal: true,
        historicalReferencesNotGuessed: true,
      },
    }),
  );
} catch (error) {
  await page.screenshot({ path: join(run, 'failure.png') });
  throw error;
} finally {
  await desktop.close();
}
