/** Production Electron 45 + fixed helper and CLI. All input bytes generated for this run. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron, expect } from 'playwright/test';
import type {
  AppRequest,
  CaseRecord,
  EvidenceRecord,
  InvestigationDocument,
  InvestigationLanding,
  TaskRecord,
  WechatPage,
  WechatRun,
  WechatScan,
  WorkflowRun,
} from '@contracts';
import { resizeSmokeViewport } from './electron-smoke-viewport';
import { fixturePython } from './fixture-python';
import { wiW3Fixture } from '../tests/wi-w3-fixture';

const run = await mkdtemp(join(resolve('.work'), 'wechat-desktop-'));
console.log('EX01/EX04 receipt directory:', run);
const root = await mkdtemp(join(tmpdir(), 'mailuo-wechat-fixture-'));
const source = join(root, 'evidence'),
  cancelSource = join(root, 'cancel-evidence'),
  ext4 = join(root, 'wechat.img');
const dataRoot = join(root, 'workspace');
const accountPath = 'WeChat Files/synthetic_account';
const plain = join(source, accountPath, 'MicroMsg.db'),
  cipher = join(source, accountPath, 'MSG0.db');
const key = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0')).join('');
const digest = async (file: string) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
execFileSync(fixturePython(), [resolve('scripts/synthetic-wechat.py'), source], { stdio: 'pipe' });
await cp(source, cancelSource, { recursive: true });
const useImage = process.platform === 'linux';
if (useImage)
  execFileSync('mke2fs', ['-q', '-t', 'ext4', '-d', source, '-F', ext4, '32M'], { stdio: 'pipe' });
const original = await Promise.all([plain, cipher, ...(useImage ? [ext4] : [])].map(digest));
// Large but bounded read-only scope, ensuring a real directory read is in flight when cancelled.
for (let d = 0; d < 45; d++) {
  const directory = join(cancelSource, 'batch-' + d);
  await mkdir(directory);
  await Promise.all(
    Array.from({ length: 220 }, (_, i) => writeFile(join(directory, 'synthetic-' + i), '')),
  );
}

const env = {
  ...process.env,
  MAILUO_DATA_ROOT: dataRoot,
  MAILUO_LC_CLI:
    process.env.MAILUO_LC_CLI ??
    resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli'),
} as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const launch = () =>
  electron.launch({ args: [resolve('.'), '--user-data-dir=' + join(root, 'profile')], env });
let app = await launch();
let page = await app.firstWindow();
const pageErrors: string[] = [];
const widths: { screen: string; width: number; overflow: number }[] = [];
const watch = () => {
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (e) => pageErrors.push(e.message));
};
watch();
const invoke = (r: AppRequest) => page.evaluate((req) => window.mailuo!.invoke(req), r);
async function call<T>(r: AppRequest) {
  const result = await invoke(r);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.data as T;
}
const nav = (name: string) =>
  page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name, exact: true })
    .click();
const caseId = (await call<CaseRecord>({ operation: 'cases.create', name: '合成微信工作流' })).id;
const evidenceId = (
  await call<EvidenceRecord>({ operation: 'evidence.addDirectory', caseId, path: source })
).id;
const cancelId = (
  await call<EvidenceRecord>({ operation: 'evidence.addNative', caseId, path: cancelSource })
).id;
const workflowList = () => call<WorkflowRun[]>({ operation: 'workflow.list', caseId });
const version = await app.evaluate(() => process.versions.electron);
assert.match(version, /^45\./);
async function fit(screen: string) {
  const overflow = await page.evaluate(() =>
    Math.max(
      document.documentElement.scrollWidth - innerWidth,
      ...Array.from(
        document.querySelectorAll<HTMLElement>(
          '.wechat-workspace, .wechat-records, .workflow, dialog[open]',
        ),
      )
        .filter((el) => el.clientWidth > 0)
        .map((el) => el.scrollWidth - el.clientWidth),
    ),
  );
  widths.push({ screen, width: await page.evaluate(() => innerWidth), overflow });
  assert(overflow <= 1, screen + ': overflow ' + overflow);
  await page.screenshot({ path: join(run, screen + '.png') });
}
try {
  if (useImage) {
    const id = (await call<EvidenceRecord>({ operation: 'evidence.addNative', caseId, path: ext4 }))
      .id;
    const scan = await call<WechatScan>({ operation: 'wechat.scan', evidenceId: id });
    assert.equal(scan.candidates.length, 4);
    const candidate = scan.candidates.find((item) => item.name === 'MSG0.db')!;
    const copy = await call<WechatRun>({
      operation: 'wechat.prepare',
      evidenceId: id,
      scanId: scan.id,
      nodeId: candidate.nodeId,
      key: { kind: 'raw', value: key, preset: 4 },
    });
    const { rows } = await call<WechatPage>({
      operation: 'wechat.page',
      evidenceId: id,
      runId: copy.id,
      table: 'messages',
      page: 0,
    });
    assert.equal(rows[0]?.msgSvrId, '9007199254741055');
    assert.equal(rows[0]?.sourceRef.evidenceId, id);
    assert.equal(rows[0]?.sourceRef.volumeKey, candidate.source.volumeKey);
    await call({ operation: 'evidence.closeNative', evidenceId: id });
  }

  await page.reload();
  await nav('检材分析');
  // Select explicitly; the most recently registered evidence may be the image.
  await page
    .getByRole('button', { name: /^evidence(?:\s|$)/ })
    .first()
    .click();
  await page.getByRole('button', { name: '微信专项分析', exact: true }).click();
  const wechat = page.getByRole('region', { name: '微信专项分析' });
  await wechat.getByRole('button', { name: '扫描微信目录' }).click();
  await expect(wechat.getByText('候选账号与数据库 · 4 份')).toBeVisible();
  const msg = wechat.locator('.candidate').filter({ hasText: 'MSG0.db' });
  async function unlock(secret: string) {
    await msg.getByRole('button', { name: '输入密钥并解密' }).click();
    const dialog = page.getByRole('dialog', { name: '解密微信数据库副本' });
    await dialog.getByLabel('数据库密钥').fill(secret);
    await dialog.getByRole('button', { name: '解密副本' }).click();
  }
  await unlock('f'.repeat(64));
  await expect(wechat.getByRole('alert')).toContainText('WECHAT_KEY_REJECTED');
  assert.equal((await call<WechatRun[]>({ operation: 'wechat.runs', evidenceId })).length, 0);
  await unlock(key);
  await expect(wechat.getByText('蓝鲸线索 synthetic match')).toBeVisible();
  await wechat.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(wechat.getByText('第 2 页')).toBeVisible();
  assert.equal(await wechat.locator('.wechat-row').count(), 5);
  await wechat.getByLabel('关键词', { exact: true }).fill('蓝鲸');
  await wechat.getByLabel('发送者标识').fill('合成发送者');
  await wechat.getByRole('button', { name: '应用筛选' }).click();
  await expect(wechat.getByText('蓝鲸线索 synthetic match')).toBeVisible();
  assert.equal(await wechat.locator('.wechat-row').count(), 1);
  await expect(wechat.getByText(/原值 1700000055000（毫秒）/)).toBeVisible();
  await expect(
    wechat.getByText(/MSG \/ rowid 55 · localId 55 · MsgSvrID 9007199254741055/),
  ).toBeVisible();
  await wechat.getByRole('button', { name: '定位附件' }).click();
  await expect(wechat.getByRole('img', { name: '检材原始附件预览' })).toBeVisible();
  assert(
    await wechat.getByRole('img').evaluate((img) => (img as HTMLImageElement).naturalWidth === 1),
  );
  await wechat.getByRole('button', { name: '加入调查篮', exact: true }).click();
  await expect(wechat.getByText('已将 1 条记录提交到调查篮。')).toBeVisible();

  const saved = (await call<WechatRun[]>({ operation: 'wechat.runs', evidenceId }))[0]!;
  const { rows } = await call<WechatPage>({
    operation: 'wechat.page',
    evidenceId,
    runId: saved.id,
    table: 'messages',
    page: 0,
    filter: {
      keyword: 'synthetic match',
      sender: '合成发送者',
      from: '2023-11-14T22:14:15Z',
      to: '2023-11-14T22:14:15Z',
    },
  });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0]?.sourceRef.recordKeys, { localId: '55', MsgSvrID: '9007199254741055' });
  assert.equal(rows[0]?.sourceRef.displayPath, accountPath + '/MSG0.db');
  assert.equal(rows[0]?.sourceRef.volumeKey, 'directory');
  const db = new DatabaseSync(join(dataRoot, 'derived', 'wechat', saved.id, 'database.sqlite'), {
    readOnly: true,
  });
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM MSG').get()?.n, 55);
  } finally {
    db.close();
  }
  const doc = await call<InvestigationDocument>({ operation: 'investigation.get', caseId });
  assert.equal(doc.items.length, 1);
  const landing = await call<InvestigationLanding>({
    operation: 'investigation.locate',
    caseId,
    itemId: doc.items[0]!.id,
  });
  assert.equal(landing.kind, 'wechat-record');
  for (const format of ['json', 'csv'] as const) {
    const exported = await call<{ path: string; count: number }>({
      operation: 'wechat.export',
      evidenceId,
      table: 'messages',
      runId: saved.id,
      format,
      filter: { keyword: '蓝鲸' },
    });
    assert.equal(exported.count, 1);
    assert((await readFile(exported.path, 'utf8')).includes('9007199254741055'));
  }
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setMinimumSize(600, 620),
  );
  await resizeSmokeViewport(app, page, 680, 840);
  await fit('wechat-dark');
  await page.getByTitle('切换浅色主题').click();
  await fit('wechat-light');

  await nav('案件概览');
  const card = page.getByRole('region', { name: '自动工作流' });
  await card.getByLabel('模板').selectOption('wechat');
  await card.getByLabel('检材', { exact: true }).selectOption(evidenceId);
  await card.getByLabel('数据库密钥（可选）').fill(key);
  await card.getByLabel('入篮关键词').fill('蓝鲸');
  await card.getByRole('button', { name: '启动工作流' }).click();
  const dialog = page.getByRole('dialog', { name: '工作流步骤' });
  await expect(dialog.getByText('微信专项分析 · 成功', { exact: true })).toBeVisible({
    timeout: 60_000,
  });
  const complete = (await workflowList()).find(
    (item) => item.target && 'evidenceId' in item.target && item.target.evidenceId === evidenceId,
  )!;
  assert.deepEqual(
    complete.steps.map((step) => step.state),
    ['succeeded', 'succeeded', 'succeeded', 'succeeded'],
  );
  const raw = await readFile(join(dataRoot, 'workflows', caseId, complete.id + '.json'), 'utf8');
  assert(!raw.includes(key));
  assert(raw.includes('wechat-statistics'));
  await fit('workflow-light');
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();

  await card.getByLabel('检材', { exact: true }).selectOption(cancelId);
  await card.getByRole('button', { name: '启动工作流' }).click();
  const targetRun = () =>
    workflowList().then((list) =>
      list.find((item) => 'evidenceId' in item.target && item.target.evidenceId === cancelId),
    );
  await expect.poll(async () => (await targetRun())?.steps[0]?.state).toBe('running');
  await dialog.getByRole('button', { name: '取消工作流' }).click();
  await page.getByRole('button', { name: '确认取消', exact: true }).click();
  await expect(dialog.getByText('微信专项分析 · 已取消', { exact: true })).toBeVisible();
  const cancelled = (await targetRun())!;
  assert.equal(cancelled.state, 'cancelled');
  // The scan may finish between showing the confirmation and accepting it.
  const stopped = cancelled.steps.findIndex((step) => step.state === 'cancelled');
  assert(stopped >= 0);
  assert(
    cancelled.steps
      .slice(stopped + 1)
      .every((step) => ['skipped', 'cancelled'].includes(step.state)),
  );
  assert.equal(
    (await call<TaskRecord>({ operation: 'tasks.get', taskId: cancelled.taskId })).state,
    'cancelled',
  );
  // A database copy published before cancellation is retained, but no encrypted
  // candidate or downstream basket output for this keyless run may be published.
  const copiesAtCancel = await call<WechatRun[]>({
    operation: 'wechat.runs',
    evidenceId: cancelId,
  });
  if (cancelled.steps[stopped].id === 'scan') assert.equal(copiesAtCancel.length, 0);
  assert(
    copiesAtCancel.every((copy) =>
      ['MicroMsg.db', 'message_0.db', 'session.db'].includes(copy.database.name),
    ),
  );
  assert.equal(cancelled.steps.find((step) => step.id === 'basket')?.artifacts.length, 0);
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  if (await page.getByTitle('切换深色主题').count()) await page.getByTitle('切换深色主题').click();
  const workflowButton = card.getByRole('button', { name: /微信专项分析.*已取消/ });
  await workflowButton.click();
  await fit('workflow-dark');

  await app.close();
  app = await launch();
  page = await app.firstWindow();
  watch();
  const restored = await workflowList();
  assert.deepEqual(restored.map((entry) => entry.state).sort(), ['cancelled', 'succeeded']);
  assert.deepEqual(
    (await call<WechatRun[]>({ operation: 'wechat.runs', evidenceId: cancelId }))
      .map((copy) => copy.id)
      .sort(),
    copiesAtCancel.map((copy) => copy.id).sort(),
  );
  assert.equal(
    (await call<InvestigationDocument>({ operation: 'investigation.get', caseId })).items.length,
    3,
  );
  const modern = (await call<WechatRun[]>({ operation: 'wechat.runs', evidenceId })).find(
    (item) => item.database.name === 'message_0.db',
  )!;
  const modernRecords = await call<WechatPage>({
    operation: 'wechat.page',
    evidenceId,
    runId: modern.id,
    table: 'messages',
    page: 0,
    filter: { session: 'synthetic_lab', sender: '2' },
  });
  assert.equal(modernRecords.rows[0]?.text, '合成现代分表');
  assert.equal(modernRecords.rows[0]?.msgSvrId, '9223372036854775806');
  assert.match(modernRecords.rows[0]!.sourceRef.table!, /^Msg_[0-9a-f]{32}$/);
  await nav('案件概览');
  await page.getByRole('button', { name: '任务中心', exact: true }).click();
  await expect(
    page.getByRole('region', { name: '任务中心' }).getByRole('heading', { name: '工作流历史' }),
  ).toBeVisible();

  async function runTemplate(input: Extract<AppRequest, { operation: 'workflow.start' }>['input']) {
    const { runId, task } = await call<{ runId: string; task: TaskRecord }>({
      operation: 'workflow.start',
      caseId,
      input,
    });
    await expect
      .poll(
        async () => {
          const observed = await call<TaskRecord>({ operation: 'tasks.get', taskId: task.id });
          return !['running', 'cancelling'].includes(observed.state);
        },
        { timeout: 90_000 },
      )
      .toBe(true);
    return (await workflowList()).find((run) => run.id === runId)!;
  }
  const extraRuns = [];
  if (useImage) {
    const ntfs = join(root, 'synthetic-ntfs.img');
    await cp('third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1', ntfs);
    const sourceHash = await digest(ntfs);
    const registered = await call<EvidenceRecord>({
      operation: 'evidence.addNative',
      caseId,
      path: ntfs,
    });
    const triage = await runTemplate({ template: 'triage', evidenceId: registered.id });
    assert.equal(triage.state, 'partial');
    assert.deepEqual(
      triage.steps.map((step) => step.state),
      ['succeeded', 'partial', 'succeeded', 'succeeded', 'succeeded'],
    );
    const hashPath = triage.steps.find((step) => step.id === 'hash')!.artifacts[0]!.ref;
    assert.equal(JSON.parse(await readFile(hashPath, 'utf8')).sha256, sourceHash);
    assert.equal(await digest(ntfs), sourceHash);
    extraRuns.push(triage);
  }
  if (useImage || process.platform === 'win32') {
    const reportPath = join(root, 'synthetic-wi.json');
    const originalReport = JSON.stringify(wiW3Fixture());
    await writeFile(reportPath, originalReport);
    const report = await call<{ id: string }>({
      operation: 'acquisition.import',
      caseId,
      path: reportPath,
    });
    const windows = await runTemplate({ template: 'windows-report', reportId: report.id });
    const states = windows.steps.map((step) => step.state);
    if (process.platform === 'win32') {
      assert.deepEqual(states.slice(0, 2), ['succeeded', 'succeeded'], JSON.stringify(windows));
      assert(['succeeded', 'partial'].includes(states[2]!), JSON.stringify(windows));
      assert.equal(states[3], 'succeeded', JSON.stringify(windows));
      assert.equal(await readFile(reportPath, 'utf8'), originalReport);
    } else {
      assert.equal(windows.state, 'partial');
      assert.deepEqual(states, ['succeeded', 'failed', 'skipped', 'skipped']);
      assert.match(windows.steps[1]!.reason ?? '', /Windows x64/);
    }
    extraRuns.push(windows);
  }
  const dirs = await readdir(join(dataRoot, 'derived', 'wechat'));
  assert(dirs.length > 1);
  const after = await Promise.all([plain, cipher, ...(useImage ? [ext4] : [])].map(digest));
  assert.deepEqual(after, original);
  assert.deepEqual(pageErrors, []);
  await writeFile(
    join(run, 'receipt.json'),
    JSON.stringify(
      {
        version,
        ext4: useImage,
        original,
        after,
        pageErrors,
        widths,
        workflows: [...restored, ...extraRuns],
      },
      null,
      2,
    ),
  );
  console.log('EX01/EX04 Electron smoke passed');
} finally {
  await app.close();
}
