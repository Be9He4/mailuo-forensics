import { openInspectorTab } from './workbench-navigation';
/** Production Electron + actual CLI; failure injection terminates only this app's own CLI child. */
import { _electron as electron, expect } from 'playwright/test';
import { execFileSync } from 'node:child_process';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { observeReportIpc, hold, waitHeld, release } from '../tests/report-ipc-timing';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  receiptDir = process.env.MAILUO_CASE_RECEIPT_DIR ?? 'artifacts',
  cliPath = resolve(
    process.env.MAILUO_LC_CLI ??
      join(
        'third-party/LovelyCarve/src-tauri/target/debug',
        process.platform === 'win32' ? 'lovelycarve-cli.exe' : 'lovelycarve-cli',
      ),
  ),
  meta = JSON.parse(await readFile(join(receiptDir, `case-${version}-native.json`), 'utf8')),
  env = {
    ...process.env,
    MAILUO_DATA_ROOT: join(meta.root, 'workspace'),
    MAILUO_LC_CLI: cliPath,
  } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [resolve('.'), `--user-data-dir=${join(meta.root, 'desktop-profile')}`],
  env,
});
const errors: string[] = [];
async function ownedNativeProcess() {
  const main = await app.evaluate(() => process.pid);
  if (process.platform === 'linux') {
    const expected = await realpath(cliPath);
    const list = (await readFile(`/proc/${main}/task/${main}/children`, 'utf8'))
      .trim()
      .split(/\s+/);
    const inventory = await Promise.all(
      list.filter(Boolean).map(async (value) => {
        const pid = Number(value);
        return { pid, executable: await realpath(`/proc/${pid}/exe`).catch(() => null) };
      }),
    );
    const owned = inventory.filter((child) => child.executable === expected);
    assert.equal(owned.length, 1, JSON.stringify(inventory));
    return { pid: owned[0]!.pid, main, inventory };
  }
  const raw = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      `Get-CimInstance Win32_Process -Filter "ParentProcessId = ${main}" | Select-Object ProcessId,ExecutablePath | ConvertTo-Json -Compress`,
    ],
    { encoding: 'utf8' },
  ).trim();
  const inventory = JSON.parse(raw),
    children = (Array.isArray(inventory) ? inventory : [inventory]).filter(
      (p) => p.ExecutablePath?.toLowerCase() === cliPath.toLowerCase(),
    );
  assert.equal(children.length, 1);
  return { pid: children[0].ProcessId as number, main, inventory };
}
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  const call = async (r: any) => {
    const value = await page.evaluate((r) => window.mailuo!.invoke(r), r);
    assert(value.ok, JSON.stringify(value));
    return value.data as any;
  };
  const choose = async (name: string) => {
    await page.locator('.case-switch').click();
    await page.locator('.case-picker').getByRole('button', { name, exact: true }).click();
  };
  await page.locator('.case-switch').waitFor();
  await choose('SYNTHETIC CASE LIFECYCLE A');
  const panel = page.locator('.case-runtime');
  async function waitForNativeCase() {
    await expect(panel.getByRole('button', { name: '锁定原生案件', exact: true })).toBeEnabled();
    const { native } = await call({ operation: 'cases.runtime', caseId: meta.caseId });
    const current = native.find(
      (row: { evidenceId: string }) => row.evidenceId === meta.evidenceId,
    );
    assert.equal(current?.state, 'loaded', JSON.stringify(current));
    assert.equal(current.nativeCaseId, meta.nativeCaseId);
  }
  await panel.getByRole('button', { name: '打开原生派生案件', exact: true }).click();
  await waitForNativeCase();
  const normalClosePid = (await ownedNativeProcess()).pid;
  await panel.getByRole('button', { name: '锁定原生案件', exact: true }).click();
  await panel.getByRole('button', { name: '解锁原生案件', exact: true }).waitFor();
  await panel.getByRole('button', { name: '解锁原生案件', exact: true }).click();
  await panel.getByRole('button', { name: '锁定原生案件', exact: true }).waitFor();
  // Capture a real long file operation, then switch UI cases without closing it.
  const workspace = await call({ operation: 'workspace.get' }),
    e = workspace.evidence.find((e: any) => e.id === meta.evidenceId);
  assert(e);
  const list = async (path: string) =>
    call({ operation: 'files.list', evidenceId: e.id, path, page: 0, pageSize: 100 });
  let files = await list('');
  for (let n = 0; n < 3 && !files.items.some((i: any) => i.name === 'large.bin'); n++)
    files = await list(files.items.find((i: any) => i.kind === 'directory').path);
  const file = files.items.find((i: any) => i.name === 'large.bin');
  assert(file);
  const hash = await call({ operation: 'files.hash', evidenceId: e.id, path: file.path });
  await choose('SYNTHETIC CASE LIFECYCLE B');
  let task: any;
  for (let i = 0; i < 300; i++) {
    task = (await call({ operation: 'workspace.get' })).tasks.find((t: any) => t.id === hash.id);
    if (!['running', 'cancelling'].includes(task.state)) break;
    await page.waitForTimeout(20);
  }
  assert.equal(task.state, 'succeeded', task.error);
  await choose('SYNTHETIC CASE LIFECYCLE A');
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.locator('.browser-sidebar .tree-item').first().click();
  await page.locator('td[aria-label]').first().waitFor();
  for (let n = 0; n < 3 && !(await page.locator('td[aria-label="known.txt"]').count()); n++)
    await page.locator('td[aria-label]').first().click();
  await page.locator('td[aria-label="known.txt"]').click();
  await openInspectorTab(page, '原类型');
  await observeReportIpc(app);
  await hold(app, 'files.richPrepare');
  await page
    .locator('.rich-preview')
    .getByRole('button', { name: '准备原类型预览', exact: true })
    .click();
  await waitHeld(app);
  let lease: string | undefined;
  for (let i = 0; i < 200 && !lease; i++) {
    const t = (await call({ operation: 'workspace.get' })).tasks.find(
      (t: any) => t.title === '原类型预览准备',
    );
    if (t?.state === 'succeeded') lease = JSON.parse(t.result).id;
    else await page.waitForTimeout(20);
  }
  assert(lease);
  await page.getByRole('button', { name: '案件概览', exact: true }).click();
  await panel.getByRole('button', { name: '关闭案件', exact: true }).click();
  await panel.locator('.case-state').getByText('已关闭', { exact: true }).waitFor();
  assert.throws(() => process.kill(normalClosePid, 0), { code: 'ESRCH' });
  await release(app);
  assert.equal(await page.locator('.rich-preview iframe').count(), 0);
  assert.equal(
    await app.evaluate(
      ({ BrowserWindow }, id) =>
        BrowserWindow.getAllWindows()[0]
          .webContents.session.fetch(`mailuo-preview://content/${id}/known.txt`)
          .then((r) => r.status),
      lease,
    ),
    404,
  );
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.locator('.case-closed-notice').waitFor();
  assert.equal(await page.locator('td[aria-label]').count(), 0);
  await page.getByRole('button', { name: '案件概览', exact: true }).click();
  await panel.getByRole('button', { name: '打开案件', exact: true }).click();
  await panel.getByRole('button', { name: '打开原生派生案件', exact: true }).click();
  await waitForNativeCase();
  // Confirm parent PID and executable before terminating the single owned native engine.
  const { pid, main, inventory } = await ownedNativeProcess();
  await writeFile(
    join(meta.root, 'case-process-inventory.json'),
    JSON.stringify({ launcher: app.process().pid, main, inventory }, null, 2),
  );
  process.kill(pid, 'SIGKILL');
  let alive = true;
  for (let i = 0; i < 200 && alive; i++) {
    try {
      process.kill(pid, 0);
      await page.waitForTimeout(20);
    } catch (error) {
      assert.equal((error as any).code, 'ESRCH');
      alive = false;
    }
  }
  assert.equal(alive, false);
  await panel.getByRole('button', { name: '关闭案件', exact: true }).click();
  await panel.locator('.case-state').getByText('关闭未完成', { exact: true }).waitFor();
  await panel.getByRole('button', { name: '重试关闭', exact: true }).waitFor();
  assert((await panel.innerText()).includes('未释放'));
  await panel.screenshot({ path: join(meta.root, 'case-close-failure.png') });
  await panel.getByRole('button', { name: '重试关闭', exact: true }).click();
  await panel.locator('.case-state').getByText('已关闭', { exact: true }).waitFor();
  await panel.getByRole('button', { name: '打开案件', exact: true }).click();
  await panel.getByRole('button', { name: '打开原生派生案件', exact: true }).click();
  await waitForNativeCase();
  assert.deepEqual(errors, []);
  await writeFile(
    join(receiptDir, `case-${version}-desktop.json`),
    JSON.stringify(
      {
        passed: true,
        root: meta.root,
        caseId: meta.caseId,
        evidenceId: meta.evidenceId,
        nativeCaseId: meta.nativeCaseId,
        caseSwitchRetainedHash: true,
        nativeLockRoundTrip: true,
        latePreviewRevokedAfterClose: true,
        closedCaseSourceViewAbsent: true,
        actualCliPidExitedAtClosed: true,
        ownedEngineCrashFailureVisible: true,
        closeRetrySucceeded: true,
        reopenedIdentityUnchanged: true,
        noPageErrors: true,
        newCollectionExecuted: false,
        electronVersion: await app.evaluate(() => process.versions.electron),
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} catch (error) {
  const page = await app.firstWindow();
  await page.screenshot({ path: join(meta.root, 'case-ui-failure.png') });
  await writeFile(join(meta.root, 'case-ui-debug.txt'), await page.locator('body').innerText());
  throw error;
} finally {
  await app.close();
}
