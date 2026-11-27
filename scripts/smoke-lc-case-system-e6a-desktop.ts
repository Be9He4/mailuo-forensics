/** Production Electron 45 and fixed native CLI; exercise real IPC with two synthetic mirrors. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type {
  AppRequest,
  CaseRecord,
  CaseRuntime,
  EvidenceRecord,
  NativeCaseRegistryItem,
  Workspace,
} from '@contracts';
import { syntheticFat12 } from './synthetic-fat12';
import { hold, observeReportIpc, release, requests, waitHeld } from '../tests/report-ipc-timing';

await mkdir('.work', { recursive: true });
const root = await mkdtemp(resolve('.work/lc-e6a-desktop-'));
console.log(root);
const dataRoot = join(root, 'workspace');
const cliPath = resolve(
  process.env.MAILUO_LC_CLI ?? 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli',
);
const sources = ['e6a-a.img', 'e6a-b.img'].map((name) => join(root, name));
const hashes = async () =>
  Promise.all(
    sources.map(async (path) =>
      createHash('sha256')
        .update(await readFile(path))
        .digest('hex'),
    ),
  );
await Promise.all(
  sources.map((path, i) => writeFile(path, syntheticFat12([Buffer.from(`E6-A synthetic ${i}\n`)]))),
);
const before = await hashes();
const env = { ...process.env, MAILUO_DATA_ROOT: dataRoot, MAILUO_LC_CLI: cliPath } as Record<
  string,
  string
>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const app = await electron.launch({
  args: [resolve('.'), `--user-data-dir=${join(root, 'electron-profile')}`],
  env,
});
const page = await app.firstWindow();
page.setDefaultTimeout(12_000);
await app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900),
);
const pageErrors: string[] = [];
page.on('pageerror', (err) => pageErrors.push(err.message));
const checks: string[] = [];
let passed = false;

async function call<T>(request: AppRequest) {
  const result = await page.evaluate((r) => window.mailuo!.invoke(r), request);
  assert(result.ok, JSON.stringify(result));
  return result.data as T;
}
const button = (name: string) => page.getByRole('button', { name, exact: true });
const pendingOps = [
  'cases.nativeRemove',
  'cases.nativeEvidenceRemove',
  'cases.nativeRename',
  'evidence.nativeImages',
  'cases.nativeEvidenceList',
  'evidence.closeNative',
  'system.pathsReveal',
];
const registry = page.locator('.native-case-registry');
const images = registry.getByRole('list', { name: '已加载检材', exact: true });
const ledger = registry.getByRole('list', { name: '原生案件检材台账', exact: true });

try {
  await observeReportIpc(app, pendingOps);
  const parent = await call<CaseRecord>({ operation: 'cases.create', name: 'E6-A 合成案件' });
  const items: EvidenceRecord[] = [];
  for (const path of sources) {
    const row = await call<EvidenceRecord>({
      operation: 'evidence.addNative',
      caseId: parent.id,
      path,
    });
    items.push(row);
    await call({ operation: 'cases.nativeOpen', caseId: parent.id, evidenceId: row.id });
  }
  // Switch through the production case picker after the isolated fixture is set up via bridge.
  await page.reload();
  await page.locator('.case-switch').click();
  await page
    .locator('.case-picker')
    .getByRole('button', { name: parent.name, exact: true })
    .click();
  await button('案件概览').click();
  await registry.getByText('原生会话检材与原生案件台账', { exact: true }).click();
  const picker = registry.getByLabel('查看原生检材');
  await picker.selectOption(items[0]!.id);
  await expect(images).toContainText('e6a-a.img');
  await expect(ledger).toContainText('源存在');
  await expect(
    registry.getByRole('list', { name: '原生案件登记', exact: true }).locator('li'),
  ).toHaveCount(2);
  checks.push('session image and native ledger are shown separately from workspace evidence');
  await registry.evaluate((element) => element.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: join(root, '01-registry.png') });

  await registry.getByRole('button', { name: '重命名', exact: true }).click();
  await page.getByRole('dialog').getByLabel('原生案件名称').fill('E6-A 改名回读');
  await button('保存名称').click();
  await expect(registry.getByText('E6-A 改名回读', { exact: true })).toBeVisible();
  assert(
    (await call<NativeCaseRegistryItem[]>({ operation: 'cases.nativeList' })).some(
      (v) => v.name === 'E6-A 改名回读',
    ),
  );
  checks.push('native rename reread matches persisted registry');

  // Hold only a completed production IPC reply; requests still run against the actual CLI.
  await hold(app, 'cases.nativeEvidenceList');
  await registry.getByRole('button', { name: '刷新原生记录', exact: true }).click();
  await waitHeld(app);
  await picker.selectOption(items[1]!.id);
  await release(app);
  await expect(images).toContainText('e6a-b.img');
  await expect(ledger).toContainText('e6a-b.img');
  await expect(ledger).not.toContainText('e6a-a.img');
  checks.push('late ledger IPC cannot overwrite a switched evidence view');

  await hold(app, 'cases.nativeEvidenceList');
  await registry.getByRole('button', { name: '刷新原生记录', exact: true }).click();
  await waitHeld(app);
  await registry.getByRole('button', { name: '释放原生会话', exact: true }).click();
  await expect(registry.getByText('此会话未加载检材。')).toBeVisible();
  await release(app);
  await expect(ledger).toHaveCount(0);
  assert.deepEqual(
    await call({ operation: 'evidence.nativeImages', evidenceId: items[1]!.id }),
    [],
  );
  checks.push('released native session discards completed stale ledger reply');

  await picker.selectOption(items[0]!.id);
  await expect(ledger).toContainText('e6a-a.img');
  const deleteEvidence = registry.getByRole('button', { name: '移除原生检材登记…', exact: true });
  for (const name of ['移除原生检材登记…', '移除原生案件登记…']) {
    await registry.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('原始检材');
    if (name.includes('案件'))
      await page.screenshot({ path: join(root, '02-delete-confirmation.png') });
    await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  }
  const mutations = async () =>
    (await requests(app)).filter(
      (r) => r.operation === 'cases.nativeRemove' || r.operation === 'cases.nativeEvidenceRemove',
    );
  assert.deepEqual(await mutations(), []);
  checks.push('both confirmation cancellations issue no mutation');

  await deleteEvidence.click();
  await page.getByRole('dialog').getByRole('button', { name: '确认移除', exact: true }).click();
  await expect(registry.getByText('此会话未加载检材。')).toBeVisible();
  assert.deepEqual(
    await call({ operation: 'evidence.nativeImages', evidenceId: items[0]!.id }),
    [],
  );
  const afterDetach = await call<CaseRuntime>({ operation: 'cases.runtime', caseId: parent.id });
  assert.equal(
    afterDetach.native.find((row) => row.evidenceId === items[0]!.id)?.state,
    'unloaded',
  );
  await registry.getByRole('button', { name: '移除原生案件登记…', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认移除', exact: true }).click();
  await expect(registry.getByText('E6-A 改名回读', { exact: true })).toHaveCount(0);
  assert.equal((await call<NativeCaseRegistryItem[]>({ operation: 'cases.nativeList' })).length, 1);
  assert.equal(
    (await call<Workspace>({ operation: 'workspace.get' })).evidence.filter(
      (row) => row.caseId === parent.id && !row.detachedAt,
    ).length,
    2,
  );
  assert((await mutations()).every((r) => 'confirmed' in r && r.confirmed === true));
  checks.push('confirmed removals read back; workspace registration and sources remain');

  await button('能力矩阵与引擎状态').click();
  const paths = page.locator('.controlled-paths');
  await paths.getByText('受控工作区路径', { exact: true }).click();
  await paths.getByRole('button', { name: '查询路径' }).click();
  await expect(paths.getByRole('status')).toContainText('目录');
  await paths.getByLabel('工作区相对路径').fill('missing-item');
  await paths.getByRole('button', { name: '查询路径' }).click();
  await expect(paths.getByRole('status')).toContainText('路径不存在');
  await paths.getByRole('button', { name: '定位工作区目录' }).click();
  if (process.platform === 'win32') {
    await expect(paths.getByRole('status').filter({ hasText: '定位请求' })).toContainText(
      '已向系统文件管理器提交定位请求。',
    );
    checks.push('LC-137: Windows CLI submitted Explorer reveal for the synthetic workspace only');
  } else {
    await expect(paths.getByRole('alert')).toContainText('REVEAL_UNSUPPORTED');
    checks.push('LC-137: Linux reveal reports its capability boundary without launching a shell');
  }
  assert.deepEqual(
    (await requests(app)).filter((request) => request.operation === 'system.pathsReveal'),
    [{ operation: 'system.pathsReveal', target: 'workspace' }],
  );
  await page.screenshot({ path: join(root, '03-controlled-paths.png'), fullPage: true });
  checks.push('controlled path metadata works');

  assert.deepEqual(await hashes(), before);
  assert.deepEqual(pageErrors, []);
  assert.match(await app.evaluate(() => process.versions.electron), /^45\./);
  passed = true;
} finally {
  await release(app);
  await writeFile(
    join(root, 'result.json'),
    JSON.stringify(
      {
        passed,
        cliPath,
        electron: await app.evaluate(() => process.versions.electron),
        checks,
        pageErrors,
        sources: { before, after: await hashes() },
      },
      null,
      2,
    ),
  );
  if (!passed) await page.screenshot({ path: join(root, 'failure.png') }).catch(() => {});
  await app.close();
}
