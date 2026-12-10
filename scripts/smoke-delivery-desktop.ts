/** Production Electron preview/export, frozen snapshots, delayed replies; owned synthetic and existing private copy. */
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { auditDelivery } from './audit-delivery';
import { observeReportIpc, hold, release, waitHeld } from '../tests/report-ipc-timing';
const v = JSON.parse(await readFile('package.json', 'utf8')).version;
const isPrivate = process.argv.includes('--private');
const report = JSON.parse(
  await readFile(`artifacts/delivery-${v}-${isPrivate ? 'private' : 'synthetic'}.json`, 'utf8'),
);
const root = isPrivate ? resolve('.work', report.privateRunId) : report.root;
const destination = join(root, 'desktop-output');
await mkdir(destination, { recursive: true });
const env = { ...process.env, MAILUO_DATA_ROOT: join(root, 'workspace') } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [resolve('.'), '--user-data-dir=' + join(root, 'desktop-profile')],
  env,
});
const page = await app.firstWindow(),
  errors: string[] = [];
const call = async (operation: string, args: any = {}): Promise<any> => {
  const r = await page.evaluate((r) => window.mailuo!.invoke(r), { operation, ...args });
  assert(r.ok, r.ok ? '' : r.error.code);
  return r.data;
};
try {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.locator('.case-switch').waitFor();
  const selectedCase = (await call('workspace.get')).cases.find(
    (c: any) => isPrivate || c.id === report.caseId,
  );
  assert(selectedCase);
  await page.locator('.case-switch').click();
  await page
    .locator('.case-picker')
    .getByRole('button', { name: selectedCase.name, exact: true })
    .click();
  await page.getByRole('button', { name: '生成交付摘要', exact: true }).click();
  await page.locator('.delivery-snapshot').waitFor();
  await page.locator('.delivery-scope summary').click();
  assert((await page.locator('.delivery-scope').innerText()).includes('EvtNext'));
  assert((await page.locator('.delivery-scope').innerText()).includes('BITS'));
  assert((await page.locator('.delivery-scope').innerText()).includes('错误数量不证明采集完整性'));
  assert((await page.locator('.delivery-preview').innerText()).includes('recordSha256'));
  if (isPrivate) {
    await page.getByRole('button', { name: /^采集报告元数据 / }).click();
    await page.waitForFunction(() =>
      document.querySelector('.delivery-preview')?.textContent?.includes('errorCount'),
    );
    assert((await page.locator('.delivery-preview').innerText()).includes('logGapsSummary'));
    await page.screenshot({ path: join(root, 'private-desktop.png'), fullPage: true });
  } else {
    await page.screenshot({ path: `artifacts/delivery-${v}-synthetic.png`, fullPage: true });
    await page.getByRole('button', { name: /^物理源文件哈希 / }).click();
    await page.waitForFunction(() =>
      document.querySelector('.delivery-preview')?.textContent?.includes('source-file'),
    );
  }
  await app.evaluate(({ dialog }, destination) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [destination] })) as any;
  }, destination);
  await page.getByRole('button', { name: '选择目录导出摘要', exact: true }).click();
  await page.waitForFunction(() =>
    document.querySelector('.delivery-panel')?.textContent?.includes('导出任务已创建'),
  );
  let task: any;
  for (let i = 0; i < 300; i++) {
    task = (await call('workspace.get')).tasks.find((t: any) => t.title === '交付摘要导出');
    if (task && !['running', 'cancelling'].includes(task.state)) break;
    await page.waitForTimeout(50);
  }
  assert.equal(task?.state, 'succeeded');
  const directory = JSON.parse(task.result).directory;
  const exportedSummary = JSON.parse(await readFile(join(directory, 'summary.json'), 'utf8'));
  for (const gap of exportedSummary.capabilityGaps)
    assert((await page.locator('.delivery-scope').innerText()).includes(gap));
  const audit = await auditDelivery(join(root, 'workspace', 'workspace.sqlite'), directory);
  const windowEvent = app.waitForEvent('window');
  await app.evaluate(
    ({ BrowserWindow }, path) => {
      const win = new BrowserWindow({
        show: false,
        width: 1200,
        height: 900,
        webPreferences: { nodeIntegration: false, contextIsolation: true },
      });
      void win.loadFile(path);
    },
    join(directory, 'summary.html'),
  );
  const offline = await windowEvent;
  await offline.getByRole('heading', { name: '案件交付摘要', exact: true }).waitFor();
  assert.equal(await offline.locator('script,a,iframe,img').count(), 0);
  await offline.screenshot({
    path: isPrivate ? join(root, 'private-html.png') : `artifacts/delivery-${v}-offline.png`,
  });
  await offline.close();
  // New export catches a snapshot before another prepare replaces the single cache.
  const caseId = selectedCase.id;
  const info = await call('delivery.prepare', { caseId });
  const captured = await call('delivery.export', {
    caseId,
    snapshotId: info.snapshotId,
    destination,
  });
  await call('delivery.prepare', { caseId });
  for (let i = 0; i < 300; i++) {
    task = (await call('workspace.get')).tasks.find((t: any) => t.id === captured.id);
    if (!['running', 'cancelling'].includes(task.state)) break;
    await page.waitForTimeout(50);
  }
  assert.equal(task.state, 'succeeded');
  assert.equal(
    JSON.parse(await readFile(join(JSON.parse(task.result).directory, 'summary.json'), 'utf8'))
      .snapshotId,
    info.snapshotId,
  );
  if (!isPrivate) {
    await observeReportIpc(app);
    await hold(app, 'delivery.prepare');
    await page.getByRole('button', { name: '重新生成摘要', exact: true }).click();
    await waitHeld(app);
    const other = await call('cases.create', { name: '交付隔离案件' });
    // refresh UI workspace so the new case is selectable
    await page.getByRole('button', { name: '探测引擎', exact: true }).click();
    await page.locator('.case-switch').click();
    await page
      .locator('.case-picker')
      .getByRole('button', { name: other.name, exact: true })
      .click();
    await release(app);
    await page.waitForTimeout(100);
    assert.equal(await page.locator('.delivery-snapshot').count(), 0);
    assert.equal(await page.locator('.delivery-preview').count(), 0);
    await page.getByRole('button', { name: '生成交付摘要', exact: true }).click();
    await page.locator('.delivery-snapshot').waitFor();
    await hold(app, 'delivery.page');
    await page.getByRole('button', { name: /^案件 1$/ }).click();
    await waitHeld(app);
    const db = new DatabaseSync(join(root, 'workspace', 'workspace.sqlite'));
    db.prepare('UPDATE cases SET name=? WHERE id=?').run('重生成新快照', other.id);
    db.close();
    await page.getByRole('button', { name: '重新生成摘要', exact: true }).click();
    // Both page responses may be held; release them after prepare returns, then assert newest snapshot only.
    await page.waitForTimeout(150);
    await app.evaluate(() => {
      const s = (globalThis as any).reportTest;
      s.hold = '';
      for (const done of s.held.splice(0).reverse()) done();
    });
    await page.waitForTimeout(150);
    assert((await page.locator('.delivery-preview').innerText()).includes('重生成新快照'));
  }
  assert.deepEqual(errors, []);
  await writeFile(
    `artifacts/delivery-${v}-${isPrivate ? 'private' : 'synthetic'}-desktop.json`,
    JSON.stringify(
      {
        passed: true,
        newCollectionExecuted: false,
        pageErrors: [],
        recordsAudited: audit.records,
        checks: [
          'production Electron preview and directory chooser/export',
          'JSON/HTML/manifest independently audited against SQLite',
          'running export retains captured snapshot after cache replacement',
          ...(isPrivate
            ? ['existing private results and screenshot stay in private work folder']
            : [
                'late prepare suppressed after case switch',
                'late page suppressed across regeneration',
              ]),
        ],
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, private: isPrivate }));
} finally {
  await app.close();
}
