/** Search → shared batch selection, using real Electron, SQLite, and LovelyCarve. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type { AppRequest, CaseRecord, TaskRecord, Workspace } from '@contracts';

const prefix = join(tmpdir(), 'mailuo-search-batch-');
const appRoot = process.argv[2] ? resolve(process.argv[2]) : undefined;
const run = process.argv[3] ? resolve(process.argv[3]) : undefined;
assert(
  (appRoot && run) || (!appRoot && !run),
  'Supply both the extracted application and output directory',
);
const root = await mkdtemp(prefix);
const source = join(root, 'source');
const other = join(root, 'other-source');
const expected = ['TOKEN first and TOKEN second', 'nested TOKEN', 'picked in browser'];
await mkdir(join(source, 'nested'), { recursive: true });
await mkdir(other);
await writeFile(join(source, 'same.txt'), expected[0]);
await writeFile(join(source, 'nested', 'same.txt'), expected[1]);
await writeFile(join(source, 'picked.txt'), expected[2]);
await writeFile(join(other, 'other.txt'), 'other');
const env: Record<string, string> = {
  ...process.env,
  MAILUO_DATA_ROOT: join(root, 'workspace'),
  MAILUO_LC_CLI:
    process.env.MAILUO_LC_CLI ??
    resolve(
      'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli' +
        (process.platform === 'win32' ? '.exe' : ''),
    ),
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
delete env.MAILUO_REPO_ROOT;
if (appRoot) {
  env.MAILUO_REPO_ROOT = appRoot;
  delete env.MAILUO_LC_CLI;
}
let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
try {
  app = await electron.launch({
    executablePath: appRoot && join(appRoot, 'electron/electron.exe'),
    args: [appRoot ?? resolve('.'), `--user-data-dir=${join(root, 'profile')}`],
    env,
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  async function call<T>(request: AppRequest) {
    const result = await page.evaluate((request) => window.mailuo!.invoke(request), request);
    assert(result.ok, JSON.stringify(result));
    return result.data as T;
  }
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: '搜索批量清单',
  });
  for (const path of [source, other]) await call({ operation: 'evidence.addNative', caseId, path });
  await page.reload();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  const sources = page.locator('.browser-sidebar');
  await sources.getByRole('button', { name: 'source', exact: true }).click();
  const panel = page.getByRole('region', { name: '原生检材搜索' });
  const add = panel.getByRole('button', { name: '加入批量清单', exact: true });
  const added = panel.getByRole('button', { name: '已加入', exact: true });
  const count = (n: number) =>
    n === 0
      ? expect(page.getByText(/已选 [1-9]\d* 个文件/)).toHaveCount(0)
      : expect(page.getByText(`已选 ${n} 个文件`, { exact: true })).toBeVisible();
  async function search(mode: 'name' | 'content', query: string) {
    await panel.getByLabel('搜索类型').selectOption(mode);
    await panel.getByLabel('搜索关键词').fill(query);
    await panel.getByRole('button', { name: '搜索', exact: true }).click();
  }

  await search('name', 'same');
  await expect(add)
    .toHaveCount(2)
    .catch(async (error) => {
      console.error(
        await panel.innerText(),
        (await call<Workspace>({ operation: 'workspace.get' })).tasks,
      );
      throw error;
    });
  await panel
    .getByRole('row')
    .filter({ hasNotText: /nested[/\\]same\.txt/ })
    .getByRole('button', { name: '加入批量清单', exact: true })
    .click();
  await count(1);
  await expect(page.locator('.preview-panel')).toHaveCount(0);
  await panel.getByRole('button', { name: '查看命中', exact: true }).first().click();
  await expect(page.locator('.preview-panel')).toBeVisible();
  await search('content', 'TOKEN');
  await expect(add).toHaveCount(1);
  await expect(added).toHaveCount(2);
  await count(1);
  const nested = panel.getByRole('row').filter({ hasText: /nested[/\\]same\.txt/ });
  await nested.getByRole('button', { name: '加入批量清单', exact: true }).click();
  await expect(added).toHaveCount(3);
  await count(2);
  await page.getByText('查看已选文件', { exact: false }).click();
  const selection = page.getByRole('list', { name: '已选文件', exact: true });
  const removeNested = selection.getByRole('button', { name: /取消勾选 same\.txt.*nested/ });
  await expect(removeNested).toBeVisible();
  await removeNested.click();
  await expect(added).toHaveCount(2);
  await nested.getByRole('button', { name: '加入批量清单', exact: true }).click();
  await count(2);

  const browser = page.locator('.file-table-wrap');
  const picked = browser.getByLabel('勾选 picked.txt', { exact: true });
  for (let depth = 0; depth < 3; depth++) {
    await browser.locator('tbody tr').first().waitFor();
    if (await picked.count()) break;
    await browser
      .getByRole('row')
      .filter({ has: page.getByRole('cell', { name: '文件夹', exact: true }) })
      .first()
      .click();
  }
  await picked.check();
  await count(3);
  await selection.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: join(
      run ?? process.env.MAILUO_SMOKE_OUTPUT_DIR ?? 'artifacts',
      'search-batch-selection-desktop.png',
    ),
  });

  async function batch(title: string) {
    await page.getByRole('button', { name: title, exact: true }).click();
    let task: TaskRecord | undefined;
    await expect
      .poll(async () => {
        task = (await call<Workspace>({ operation: 'workspace.get' })).tasks.find(
          (t) => t.title === title,
        );
        return task?.state;
      })
      .toBe('succeeded');
    assert.equal(task?.batch?.succeeded, 3);
    return task!;
  }
  await batch('批量 SHA-256');
  await page.getByLabel('批量导出目录').fill(root);
  const exported = await batch('批量核验导出');
  const manifest = JSON.parse(await readFile(exported.batch!.manifest!, 'utf8')) as {
    items: { operation: { destination: string; result: { sha256: string } } }[];
  };
  const contents = await Promise.all(
    manifest.items.map(async ({ operation }) => {
      const data = await readFile(operation.destination);
      assert.equal(createHash('sha256').update(data).digest('hex'), operation.result.sha256);
      return data.toString('utf8');
    }),
  );
  assert.deepEqual(contents.sort(), [...expected].sort());
  await page.getByRole('button', { name: '清空选择', exact: true }).click();
  // Keep the file size unchanged so the stale content check can reject the old bytes.
  await writeFile(join(source, 'same.txt'), expected[0].replaceAll('TOKEN', 'STALE'));
  await panel
    .getByRole('row')
    .filter({ hasNotText: /nested[/\\]same\.txt/ })
    .getByRole('button', { name: '加入批量清单', exact: true })
    .first()
    .click();
  await expect(panel.getByText(/HIT_CHANGED|SOURCE_CHANGED/)).toBeVisible();
  await count(0);

  const electronApp = app;
  const interceptLocate = (mode: 'expired' | 'hold') =>
    electronApp.evaluate(({ ipcMain }, mode) => {
      type Handler = (event: unknown, request: { operation: string }) => unknown;
      const channel = 'mailuo:invoke';
      const original = (
        ipcMain as unknown as { _invokeHandlers: Map<string, Handler> }
      )._invokeHandlers.get(channel)!;
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (event, request: { operation: string }) => {
        if (request.operation !== 'searches.locate') return original(event, request);
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, original);
        if (mode === 'expired')
          return { ok: false, error: { code: 'HIT_UNAVAILABLE', message: '命中已过期' } };
        const response = await original(event, request);
        if (!(response as { ok: boolean }).ok) throw new Error('Expected a successful held locate');
        await new Promise<void>((resume) => Reflect.set(globalThis, 'resumeSearchBatch', resume));
        return response;
      });
    }, mode);
  await interceptLocate('expired');
  await nested.getByRole('button', { name: '加入批量清单', exact: true }).click();
  await expect(panel.getByText(/HIT_UNAVAILABLE.*命中已过期/)).toBeVisible();
  await count(0);

  // Hold one successful production response while the renderer switches evidence.
  await interceptLocate('hold');
  await nested.getByRole('button', { name: '加入批量清单', exact: true }).click();
  await expect
    .poll(() => electronApp.evaluate(() => typeof Reflect.get(globalThis, 'resumeSearchBatch')))
    .toBe('function');
  await sources.getByRole('button', { name: 'other-source', exact: true }).click();
  await electronApp.evaluate(() => {
    const resume = Reflect.get(globalThis, 'resumeSearchBatch') as () => void;
    Reflect.deleteProperty(globalThis, 'resumeSearchBatch');
    resume();
  });
  await count(0);
  await sources.getByRole('button', { name: 'source', exact: true }).click();
  await count(0);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      passed: true,
      selected: 3,
      exportBytesMatched: true,
      exportDigestsMatched: true,
      duplicateHitDeduplicated: true,
      staleHitDenied: true,
      lateResponseIgnored: true,
    }),
  );
} finally {
  await app?.close();
  assert(root.startsWith(prefix));
  await rm(root, { recursive: true, force: true });
}
