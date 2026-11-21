/** Windows Vue + production application/CLI, with genuine early replies delivered later. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { createApplication } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { earlyBitlockerSession } from './fixtures/bitlocker-timing';
import { waitFileTask } from '../scripts/verify-file-operations';
const root = await mkdtemp(join(tmpdir(), 'mailuo-bde-index-ui-'));
const work = join(root, 'work');
const version = JSON.parse(await readFile(resolve('package.json'), 'utf8')).version;
execFileSync('python', [
  resolve('scripts/synthetic-bitlocker.py'),
  join(root, 'fixture'),
  '--matrix',
]);
const source = join(root, 'fixture/three-bitlocker.img');
const native = new NativeEvidenceAdapter(
  work,
  resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
  earlyBitlockerSession,
);
const app = await createApplication({ dataRoot: work, repoRoot: resolve('.'), nativePort: native });
const data = (r: any): any => {
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
const invoke = async (operation: string, args: any = {}) =>
  data(await app.invoke({ operation, ...args }));
const c = await invoke('cases.create', { name: 'Real index transition UI' });
const e = await invoke('evidence.addNative', { caseId: c.id, path: source });
const ordinary = join(root, 'ordinary');
await mkdir(ordinary);
await writeFile(join(ordinary, 'other.txt'), 'OTHER');
const other = await invoke('evidence.addNative', { caseId: c.id, path: ordinary });
const vite = await createServer({ server: { port: 5186, strictPort: true } });
await vite.listen();
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const checks: string[] = [],
  errors: string[] = [];
let resume = () => {};
try {
  for (const scenario of ['root', 'nested', 'switch', 'partition', 'release']) {
    console.log('scenario', scenario);
    const args = { evidenceId: e.id };
    await invoke('evidence.closeNative', args);
    await invoke('bitlocker.select', { ...args, partitionId: 0 });
    const t = await invoke('bitlocker.unlock', {
      ...args,
      partitionId: 0,
      recoveryPassword: Array(8).fill('111111').join('-'),
    });
    const unlocked = await waitFileTask(app, t.id);
    assert.equal(unlocked.state, 'succeeded');
    // Test bridge replays the genuine pending status captured in the production unlock result.
    // The later status and directory refreshes still use the production app and real CLI.
    assert.equal(unlocked.bitlockerResult?.partitions[0].indexState, 'pending');
    const earlyStatus = { ok: true, data: unlocked.bitlockerResult };
    const earlyPage = await app.invoke({ operation: 'files.list', ...args, path: '' });
    assert.equal(data(earlyPage).items.find((x: any) => x.name === 'empty-file').deleted, true);
    const listedPaths: string[] = [];
    let statusUsed = false,
      pageUsed = false,
      lists = 0,
      readyReached = () => {};
    const held = new Promise<void>((r) => (resume = r)),
      reached = new Promise<void>((r) => (readyReached = r));
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.exposeFunction('indexInvoke', async (r: any) => {
      if (r.evidenceId === e.id && r.operation === 'files.list') {
        lists++;
        listedPaths.push(r.path);
        if (!pageUsed && r.path === '') {
          pageUsed = true;
          return earlyPage;
        }
      }
      if (r.evidenceId === e.id && r.operation === 'bitlocker.status' && !statusUsed) {
        statusUsed = true;
        return earlyStatus;
      }
      const value = await app.invoke(r);
      if (
        r.evidenceId === e.id &&
        r.operation === 'bitlocker.status' &&
        value.ok &&
        (value.data as any).partitions[0].indexState === 'ready'
      ) {
        readyReached();
        await held;
      }
      return value;
    });
    await page.addInitScript(
      `window.mailuo={invoke:r=>window.indexInvoke(r),chooseDirectory:async()=>null,chooseReport:async()=>null,chooseEvidenceFile:async()=>null,chooseExportFile:async()=>null}`,
    );
    await page.goto('http://127.0.0.1:5186', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: '检材分析', exact: true }).click();
    await page
      .locator('.browser-sidebar .tree-item')
      .filter({ hasText: 'three-bitlocker.img' })
      .click();
    const row = page.locator('table.data-table tbody tr').filter({ hasText: 'empty-file' });
    await row.waitFor();
    assert.equal(
      await row.locator('.badge').count(),
      1,
      'pending listing already carries the real MFT deletion flag',
    );
    await Promise.race([
      reached,
      new Promise((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                `ready response not reached: status=${statusUsed} page=${pageUsed} lists=${lists}`,
              ),
            ),
          10000,
        ),
      ),
    ]);
    if (scenario === 'root') {
      await row.click();
      await page.locator('.preview-panel').waitFor();
      const before = lists;
      resume();
      await row.getByText('已删除', { exact: true }).waitFor();
      await page.locator('.preview-panel').waitFor({ state: 'hidden' });
      await page.waitForTimeout(1100);
      assert.equal(lists, before + 1, 'one refresh per transition');
    } else if (scenario === 'nested') {
      const dir = data(earlyPage).items.find((x: any) => x.kind === 'directory');
      assert(dir);
      await page.locator('table.data-table tbody tr').filter({ hasText: dir.name }).first().click();
      await page.getByRole('button', { name: '上级目录', exact: true }).waitFor();
      await page.waitForTimeout(200);
      const before = lists;
      resume();
      await page.waitForTimeout(1100);
      assert.equal(lists, before + 1);
      assert.equal(listedPaths.at(-1), dir.path);
      assert.equal(
        await page.getByRole('button', { name: '上级目录', exact: true }).isEnabled(),
        true,
      );
      await page.getByRole('button', { name: '上级目录', exact: true }).click();
      await row.getByText('已删除', { exact: true }).waitFor();
    } else {
      if (scenario === 'switch')
        await page.locator('.browser-sidebar .tree-item').filter({ hasText: 'ordinary' }).click();
      else if (scenario === 'partition') await page.getByLabel('当前分区').selectOption('1');
      else await page.getByRole('button', { name: '释放会话', exact: true }).click();
      await page.waitForTimeout(200);
      const before = lists;
      resume();
      await page.waitForTimeout(1100);
      assert.equal(lists, before, 'stale ready response must not reload old evidence');
      if (scenario === 'switch')
        assert(
          (await page.locator('.browser-sidebar .tree-item.active').innerText()).includes(
            'ordinary',
          ),
        );
      if (scenario === 'partition')
        assert.equal(await page.getByLabel('当前分区').inputValue(), '1');
      if (scenario === 'release')
        await page.getByText('原生会话已释放', { exact: false }).waitFor();
    }
    if (scenario === 'root')
      await page.screenshot({
        path: resolve(`artifacts/bitlocker-${version}-index-ui.png`),
        fullPage: true,
      });
    checks.push(scenario);
    await page.close();
    resume();
  }
  assert.deepEqual(errors, []);
  const report = {
    passed: true,
    version,
    root,
    checks,
    pageErrors: errors,
    timing:
      'Test bridge replays genuine pending unlock-result status and early listing; real ready responses held until release. No node fields or index states fabricated.',
  };
  await writeFile(
    resolve(`artifacts/bitlocker-${version}-index-ui.json`),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
} finally {
  resume();
  await browser.close();
  await vite.close();
  await app.close();
}
