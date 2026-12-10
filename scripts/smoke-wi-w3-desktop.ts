/** Production Electron + the pinned Release Worker. No live collection routes. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import type {
  AcquisitionRecord,
  AppRequest,
  WiDerivedAnalysis,
} from '../packages/contracts/src/index';
import { wiW3Fixture } from '../tests/wi-w3-fixture';

assert.equal(process.platform, 'win32');
assert.equal(process.arch, 'x64');
const workspace = resolve('.work/wi-w3-offline-20261127');
const root = await mkdtemp(join(workspace, 'desktop-'));
const input = join(root, 'source-synthetic.json');
const destination = join(root, 'output');
const work = join(root, 'workspace');
const profile = join(root, 'profile');
await mkdir(destination);
const fixture = wiW3Fixture();
const source = '\uFEFF' + JSON.stringify(fixture, null, 2);
await writeFile(input, source);
const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const before = sha256(await readFile(input));
const desktopEnv = { ...process.env, MAILUO_DATA_ROOT: work } as Record<string, string>;
delete desktopEnv.ELECTRON_RUN_AS_NODE;
delete desktopEnv.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [resolve('.'), '--user-data-dir=' + profile],
  env: desktopEnv,
});
const pageErrors: string[] = [];
const checks: string[] = [];

try {
  const version = await app.evaluate(() => process.versions.electron);
  assert.equal(version, '45.0.0');
  const page = await app.firstWindow();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const call = async <T>(request: AppRequest): Promise<T> => {
    const result = await page.evaluate((value) => window.mailuo!.invoke(value), request);
    assert(result.ok, JSON.stringify(result));
    return result.data as T;
  };
  const dialogPath = (path: string) =>
    app.evaluate(({ dialog }, value) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [value],
      })) as typeof dialog.showOpenDialog;
    }, path);

  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('WI W3 离线合成验收');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await dialogPath(input);
  await page.getByRole('button', { name: '导入采集报告', exact: true }).click();
  await page.getByRole('button', { name: '导入报告', exact: true }).click();
  await page.locator('.report-card').click();
  await page.getByRole('heading', { name: '主机与概览', exact: true }).waitFor();
  const state = await call<{ acquisitions: AcquisitionRecord[] }>({ operation: 'workspace.get' });
  const [record] = state.acquisitions;
  assert.equal(record.sha256, before);
  const rawRequest = {
    operation: 'acquisition.raw',
    caseId: record.caseId,
    reportId: record.id,
  } as const;
  assert.equal(sha256((await call<{ raw: string }>(rawRequest)).raw), before);

  await page.getByRole('button', { name: '离线派生研判', exact: true }).click();
  let modal = page.getByRole('dialog', { name: '离线派生研判', exact: true });
  await modal.getByRole('button', { name: '运行研判' }).click();
  const result = modal.getByRole('region', { name: '派生研判结果' });
  await result.getByText('2024-02-03T00:00:00Z', { exact: true }).waitFor();
  await result.getByText('1.0.0', { exact: true }).waitFor();
  await result.getByText(before, { exact: true }).waitFor();
  await result.getByText(/失败 10 次/).click();
  assert.equal(await result.getByText('原报告保存的发现', { exact: true }).count(), 0);
  await modal.screenshot({ path: join(root, 'derived-analysis.png') });
  await result.getByRole('button', { name: /派生时间线 1/ }).click();
  await result.getByText(/开始出现登录失败/).waitFor();
  const [run] = (await readdir(work)).filter((name) => name.startsWith('wi-offline-'));
  const artifact = await readFile(join(work, run, 'derived-analysis.json'));
  const derived = JSON.parse(artifact.toString('utf8')) as WiDerivedAnalysis;
  assert.equal(derived.ruleVersion, '1.0.0');
  assert.equal(derived.referenceTime, '2024-02-03T00:00:00Z');
  assert.equal(derived.sourceReportSha256, before);
  await result.getByText(sha256(artifact), { exact: true }).waitFor();
  assert.deepEqual(await readdir(join(work, run)), ['derived-analysis.json']);
  await modal.getByRole('button', { name: '返回原报告' }).click();
  await page
    .locator('.report-sections')
    .getByRole('button', { name: /^原报告发现 · 1/ })
    .click();
  await page.getByText('原报告保存的发现', { exact: true }).waitFor();
  await page
    .locator('.report-sections')
    .getByRole('button', { name: /^时间线 · 1/ })
    .click();
  await page.getByText('原报告保存的时间线', { exact: true }).waitFor();
  checks.push('固定参考时钟、规则版本和双 SHA-256 可见；派生发现／时间线独立，原报告发现仍可浏览');

  await page.getByRole('button', { name: '只读重导出（CSV / HTML / JSON）', exact: true }).click();
  modal = page.getByRole('dialog', { name: '只读重导出', exact: true });
  await dialogPath(work);
  await modal.getByRole('button', { name: '选择目录并导出' }).click();
  await modal.getByRole('alert').filter({ hasText: 'EVIDENCE_WRITE' }).waitFor();
  assert(!(await readdir(work)).includes('snapshot-export'));
  await dialogPath(destination);
  await modal.getByRole('button', { name: '选择目录并导出' }).click();
  const exportResult = modal.getByRole('region', { name: '重导出产物' });
  await exportResult.getByRole('heading', { name: '已发布 16 个文件' }).waitFor();
  const output = join(destination, 'snapshot-export');
  const names = await readdir(output);
  assert.equal(names.filter((name) => name.endsWith('.csv')).length, 13);
  assert.equal(names.length, 16);
  const manifestName = 'manifest_sha256.txt';
  const manifest = await readFile(join(output, manifestName), 'utf8');
  assert(manifest.includes('源报告 SHA-256: ' + before));
  const listed = manifest.trimEnd().split(/\r?\n/).slice(4);
  assert.deepEqual(
    listed.map((line) => line.split('\t')[0]).sort(),
    names.filter((name) => name !== manifestName),
  );
  for (const file of names) {
    const bytes = await readFile(join(output, file));
    const digest = sha256(bytes);
    const item = exportResult
      .getByRole('listitem')
      .filter({ has: page.getByText(file, { exact: true }) });
    await item.getByText(digest, { exact: true }).waitFor();
    if (file !== manifestName)
      assert(listed.includes([file, bytes.length, digest].join('\t')), file);
  }
  const html = await readFile(join(output, 'report.html'), 'utf8');
  assert(html.includes('&lt;script&gt;WI W3 synthetic&lt;/script&gt;'));
  assert(!html.includes('<script>'));
  assert.deepEqual(JSON.parse(await readFile(join(output, 'report.json'), 'utf8')), fixture);
  assert((await readFile(join(output, 'findings.csv'), 'utf8')).includes('"\'=1+1"'));
  await modal.screenshot({ path: join(root, 'snapshot-export.png') });
  await modal.getByRole('button', { name: '选择目录并导出' }).click();
  await modal
    .getByRole('alert')
    .filter({ hasText: /already exists/ })
    .waitFor();
  assert.equal(await readFile(join(output, manifestName), 'utf8'), manifest);
  checks.push('生产重导出发布 13 CSV／HTML／JSON／清单，界面 SHA-256 与实盘一致；拒绝工作区及覆盖');

  assert.equal(sha256(await readFile(input)), before);
  assert.equal(sha256((await call<{ raw: string }>(rawRequest)).raw), before);
  assert.equal((await call<{ record: AcquisitionRecord }>(rawRequest)).record.sha256, before);
  assert.deepEqual(pageErrors, []);
  checks.push('原始文件和 SQLite 导入快照 SHA-256 前后一致，0 pageErrors');
  const receipt = {
    electron: version,
    win32: process.arch,
    input,
    output,
    root,
    sourceReportSha256: before,
    checks,
    pageErrors,
  };
  await writeFile(join(root, 'desktop-smoke.json'), JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify(receipt, null, 2));
} catch (error) {
  console.error({ root, checks, pageErrors });
  const page = app.windows()[0];
  await page?.screenshot({ path: join(root, 'failure.png'), timeout: 5000 }).catch(() => {});
  console.error(
    'modal:',
    await page
      ?.locator('dialog[open]')
      .innerText({ timeout: 1000 })
      .catch(() => ''),
  );
  throw error;
} finally {
  await app.close();
}
