/** Replays the exact extracted runtime through the production desktop. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import type {
  AppRequest,
  CaseRecord,
  CaseRuntime,
  EvidenceRecord,
  FileOperationPage,
  TaskRecord,
  Workspace,
} from '@contracts';

const appRoot = resolve(process.argv[2]);
const run = resolve(process.argv[3]);
const fixture = join(run, 'source-ntfs.img');
await cp('third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1', fixture, {
  force: false,
});
const oracle = JSON.parse(
  execFileSync('python', ['scripts/read-ntfs-time-fixture.py', fixture], {
    encoding: 'utf8',
    windowsHide: true,
  }),
) as { directoryIndex: string; mftFileName: string; standardInformation: string };
const dir = join(run, 'ordinary-directory');
await mkdir(dir);
await writeFile(join(dir, 'ordinary.txt'), 'ordinary');
const workspace = join(run, 'data', 'w'.repeat(Math.max(1, 103 - run.length)), 'workspace');
const env = { ...process.env, MAILUO_REPO_ROOT: appRoot, MAILUO_DATA_ROOT: workspace } as Record<
  string,
  string
>;
for (const key of ['MAILUO_LC_CLI', 'MAILUO_DEV_URL', 'ELECTRON_RUN_AS_NODE']) delete env[key];
const cli = join(appRoot, 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe');
const direct = new LovelyCarveSession(cli, { cwd: run, requireV3: true, timeoutMs: 15_000 });
try {
  const { id: imageId } = (await direct.request('images open', { path: fixture })) as {
    id: string;
  };
  const { items } = (await direct.request('files list', {
    imageId,
    parentId: 'part:0',
    pageSize: 100,
  })) as {
    items: { name: string; timestamps: { modified: string; modifiedSource?: string } }[];
  };
  const time = items.find((item) => item.name === '1000-bytes-file')?.timestamps;
  assert.equal(time?.modifiedSource, 'ntfs-directory-index');
  assert.equal(time?.modified, oracle.directoryIndex);
} finally {
  await direct.close();
}
const desktop = await electron.launch({
  executablePath: join(appRoot, 'electron/electron.exe'),
  args: [appRoot, `--user-data-dir=${join(run, 'profile')}`],
  env,
});
const page = await desktop.firstWindow();
const errors: string[] = [];
page.on('pageerror', (error) => errors.push(error.message));
async function call<T>(request: AppRequest): Promise<T> {
  const result = await page.evaluate((body) => window.mailuo!.invoke(body), request);
  assert(result.ok, result.ok ? '' : JSON.stringify(result.error));
  return result.data as T;
}
try {
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'NTFS 时间来源验收',
  });
  const { id: evidenceId } = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId,
    path: fixture,
  });
  await call({ operation: 'evidence.addDirectory', caseId, path: dir });
  await page.reload();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  const sidebar = page.locator('.browser-sidebar .tree-item');
  await sidebar.filter({ hasText: 'source-ntfs.img' }).click();
  const target = page.getByRole('row').filter({ hasText: '1000-bytes-file' });
  const fileRow = target.filter({ has: page.locator('.file-modified-time') });
  await page.getByRole('cell', { name: '分区0', exact: true }).click();
  const directoryLabel = 'NTFS 目录索引（$FILE_NAME）';
  const mftLabel = 'NTFS MFT 记录（$FILE_NAME）';
  const compactSource = fileRow.locator('.file-time-source-compact');
  const compactText = (await compactSource.innerText()).trim();
  assert(['$FILE_NAME(索引)', '$FILE_NAME(MFT)'].includes(compactText), compactText);
  const browserSource = ((await compactSource.getAttribute('title')) ?? '').trim();
  assert([directoryLabel, mftLabel].includes(browserSource), browserSource);
  await expect(fileRow.locator('.file-modified-time')).toHaveAttribute(
    'title',
    browserSource === directoryLabel ? oracle.directoryIndex : oracle.mftFileName,
  );
  const search = page.getByRole('region', { name: '原生检材搜索' });
  await search.getByLabel('搜索类型').selectOption('content');
  await search.getByLabel('搜索关键词').fill('1234512345');
  await search.getByRole('button', { name: '搜索', exact: true }).click();
  const hit = search
    .getByRole('row')
    .filter({ hasText: '1000-bytes-file' })
    .filter({
      has: page.getByRole('cell', { name: '0', exact: true }),
    });
  await expect(search.getByRole('button', { name: '定位命中' }).first()).toBeEnabled({
    timeout: 30_000,
  });
  const next = search.getByRole('button', { name: '下一页命中' });
  for (let i = 1; i <= 11 && !(await hit.count()); i++) {
    if (!(await next.isEnabled())) break;
    await next.click();
    await expect(search.getByText(new RegExp(`· 第 ${i + 1} 页$`))).toBeVisible();
    await expect(search.getByRole('button', { name: '定位命中' }).first()).toBeEnabled();
  }
  await hit.getByRole('button', { name: '定位命中' }).click();
  const locatedTime = page.locator('.preview-panel .file-modified-time');
  await expect(locatedTime).toContainText(oracle.mftFileName);
  await expect(locatedTime.locator('.file-time-source')).toHaveText('NTFS MFT 记录（$FILE_NAME）');
  const destination = join(run, 'export.bin');
  await page.getByLabel('导出目标').fill(destination);
  await page.getByRole('button', { name: '导出文件', exact: true }).click();
  const operations = () =>
    call<FileOperationPage>({
      operation: 'files.operations',
      caseId,
      evidenceId,
      page: 0,
      pageSize: 10,
    });
  await expect.poll(async () => (await operations()).items[0]?.state).toBe('succeeded');
  const [record] = (await operations()).items;
  assert.equal(record.result?.node?.modifiedAt, oracle.mftFileName);
  assert.equal(record.result?.node?.modifiedAtSource, 'ntfs-mft-file-name');
  assert(record.result?.outputVerified && record.result.node?.native?.imageId);
  assert.deepEqual(await readFile(destination), Buffer.from('12345'.repeat(200)));
  const db = join(
    workspace,
    'native-cases',
    caseId,
    evidenceId,
    'evidence',
    record.result.node.native.imageId,
    'search.db',
  );
  assert(
    db.length >= 261 && (await stat(db)).isFile(),
    `Expected deep native search database: ${db.length}`,
  );
  await page.getByText('文件操作记录（当前检材）', { exact: true }).click();
  const detail = page.locator('.native-details .source-note').filter({ hasText: destination });
  await expect(detail.locator('.file-modified-time')).toContainText(oracle.mftFileName);
  await expect(detail.locator('.file-time-source')).toHaveText('NTFS MFT 记录（$FILE_NAME）');
  await detail.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(run, 'desktop.png') });
  await sidebar.filter({ hasText: 'ordinary-directory' }).click();
  const ordinary = page.getByRole('row').filter({ hasText: 'ordinary.txt' });
  await expect(ordinary).toBeVisible();
  await expect(ordinary.locator('.file-time-source')).toHaveCount(0);
  await expect(ordinary.locator('.file-time-source-compact')).toHaveCount(0);
  const closing = await call<TaskRecord>({ operation: 'cases.close', caseId });
  await expect
    .poll(
      async () =>
        (await call<Workspace>({ operation: 'workspace.get' })).tasks.find(
          (task) => task.id === closing.id,
        )?.state,
    )
    .toBe('succeeded');
  const runtime = await call<CaseRuntime>({ operation: 'cases.runtime', caseId });
  assert.equal(runtime.state, 'closed');
  assert(runtime.resources.every((resource) => resource.released));
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      passed: true,
      searchDatabasePathLength: db.length,
      exportBytes: 1000,
      timeOracle: oracle,
      browserSource,
      directDirectoryIndexVerified: true,
      directoryHasNoNtfsLabel: true,
      caseClosed: true,
    }),
  );
} catch (error) {
  await page.screenshot({ path: join(run, 'failure.png') });
  throw error;
} finally {
  await desktop.close();
}
