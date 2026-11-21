/** Current Vue + real app/CLI in Edge; only close-response timing is controlled. */
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { createApplication } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { waitFileTask } from './verify-file-operations';
const root = await mkdtemp(join(tmpdir(), 'mailuo-refresh-ui-')),
  source = join(root, 'source'),
  other = join(root, 'other'),
  work = join(root, 'work');
await mkdir(join(source, 'sub'), { recursive: true });
await mkdir(other);
await mkdir(work);
await writeFile(join(other, 'other.txt'), 'OTHER');
await Promise.all(
  Array.from({ length: 101 }, (_, i) =>
    writeFile(join(source, 'sub', `f${String(i).padStart(3, '0')}.txt`), 'TOKEN'),
  ),
);
let arm = false,
  reached = () => {},
  resume = () => {};
let hold: Promise<void>;
let closed: Promise<void>;
const native = new NativeEvidenceAdapter(
  work,
  resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
  (exe, cwd) => {
    const s = new LovelyCarveSession(exe, { cwd });
    const send = s.request.bind(s);
    s.request = async (c, a = {}) => {
      const v = await send(c, a);
      if (c === 'images close' && arm) {
        arm = false;
        reached();
        await hold;
      }
      return v;
    };
    return s;
  },
);
const app = await createApplication({ dataRoot: work, repoRoot: resolve('.'), nativePort: native });
const data = (v: any) => {
  assert(v.ok, JSON.stringify(v));
  return v.data;
};
const c = data(await app.invoke({ operation: 'cases.create', name: 'Refresh UI synthetic' }));
const e = data(await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: source }));
data(await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: other }));
const vite = await createServer({ server: { port: 5182, strictPort: true } });
await vite.listen();
const browser = await chromium.launch({ channel: 'msedge', headless: true });
let previews = 0;
const errors: string[] = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.exposeFunction('refreshInvoke', async (r: any) => {
    if (r.operation === 'files.preview') previews++;
    return app.invoke(r);
  });
  await page.addInitScript(
    `window.mailuo={invoke:r=>window.refreshInvoke(r),chooseDirectory:async()=>null,chooseReport:async()=>null,chooseEvidenceFile:async()=>null,chooseExportFile:async()=>null}`,
  );
  await page.goto('http://127.0.0.1:5182', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'source', exact: true }).click();
  await page.locator('tbody tr').filter({ hasText: 'source' }).first().click();
  await page.locator('tbody tr').filter({ hasText: 'sub' }).first().click();
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  await page.locator('tbody tr').filter({ hasText: 'f100.txt' }).waitFor();
  const panel = page.getByRole('region', { name: '原生检材搜索' });
  await panel.getByLabel('搜索类型').selectOption('content');
  await panel.getByLabel('搜索关键词').fill('TOKEN');
  hold = new Promise((r) => (resume = r));
  closed = new Promise((r) => (reached = r));
  arm = true;
  await panel.getByRole('button', { name: '搜索', exact: true }).click();
  await closed;
  await page
    .getByText('正在刷新目录或搜索，暂时暂停浏览；可切换检材或取消任务。', { exact: true })
    .waitFor();
  const row = page.locator('tbody tr').filter({ hasText: 'f100.txt' });
  assert.equal(await row.getAttribute('aria-disabled'), 'true');
  assert.equal(await row.getAttribute('tabindex'), '-1');
  const before = previews;
  await row.click({ force: true });
  await row.press('Enter');
  assert.equal(previews, before);
  assert(await page.getByRole('button', { name: '上级目录', exact: true }).isDisabled());
  assert(await page.getByRole('button', { name: '上一页', exact: true }).isDisabled());
  assert(await page.getByRole('button', { name: '下一页', exact: true }).isDisabled());
  // Switching evidence is available while the old root is being reopened.
  await main.getByRole('button', { name: 'other', exact: true }).click();
  await page.locator('tbody tr').filter({ hasText: 'other' }).first().click();
  await page.locator('tbody tr').filter({ hasText: 'other.txt' }).waitFor();
  resume();
  const tasks = data(await app.invoke({ operation: 'workspace.get' })).tasks;
  const task = tasks.find((t: any) => t.evidenceId === e.id && t.searchId);
  assert.equal((await waitFileTask(app, task.id)).state, 'succeeded');
  await main.getByRole('button', { name: 'source', exact: true }).click();
  await page.locator('tbody tr').filter({ hasText: 'source' }).first().waitFor();
  // Cancellation uses the same real task while its close response is delayed.
  await panel.getByLabel('搜索关键词').fill('TOKEN');
  hold = new Promise((r) => (resume = r));
  closed = new Promise((r) => (reached = r));
  arm = true;
  await panel.getByRole('button', { name: '搜索', exact: true }).click();
  await closed;
  await panel.getByRole('button', { name: '取消任务', exact: true }).click();
  resume();
  const latest = data(await app.invoke({ operation: 'workspace.get' })).tasks.find(
    (t: any) => t.evidenceId === e.id && t.searchId,
  );
  assert.equal((await waitFileTask(app, latest.id)).state, 'cancelled');
  await page.locator('tbody tr').filter({ hasText: 'source' }).first().waitFor();
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      passed: true,
      mouseAndEnterDoNotReadOldNodes: true,
      parentAndPagingDisabled: true,
      evidenceSwitchAvailable: true,
      searchCompletes: true,
      cancellationAndRootRecovery: true,
      pageErrors: errors,
    }),
  );
} finally {
  resume();
  await browser.close();
  await vite.close();
  await app.close();
  assert(root.startsWith(join(tmpdir(), 'mailuo-refresh-ui-')));
  await rm(root, { recursive: true, force: true });
}

