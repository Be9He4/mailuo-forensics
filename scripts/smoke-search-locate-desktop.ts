/** Production Electron and LovelyCarve, disposable synthetic files only. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type { AppRequest, CaseRecord } from '@contracts';
import { observeReportIpc, requests } from '../tests/report-ipc-timing';
import { openDockTab } from './workbench-navigation';

const root = await mkdtemp(join(tmpdir(), 'mailuo-search-locate-'));
const source = join(root, 'synthetic');
const target = 'zz-needle.txt';
let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
try {
  await mkdir(source);
  for (let i = 0; i < 230; i++)
    await writeFile(join(source, 'file-' + String(i).padStart(4, '0') + '.txt'), 'fixture');
  await writeFile(join(source, target), 'needle at the end of the directory');
  const env = { ...process.env, MAILUO_DATA_ROOT: join(root, 'workspace') } as NodeJS.ProcessEnv;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.MAILUO_DEV_URL;
  app = await electron.launch({
    args: [resolve('.'), '--user-data-dir=' + join(root, 'profile')],
    env: env as Record<string, string>,
  });
  const page = await app.firstWindow();
  async function call<T>(request: AppRequest) {
    const result = await page.evaluate((req) => window.mailuo!.invoke(req), request);
    assert(result.ok, JSON.stringify(result));
    return result.data as T;
  }
  const { id: caseId } = await call<CaseRecord>({ operation: 'cases.create', name: '定位窗口' });
  await call({ operation: 'evidence.addNative', caseId, path: source });
  await page.reload();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await openDockTab(page, '检材搜索');
  const panel = page.getByRole('region', { name: '原生检材搜索' });
  await panel.getByLabel('搜索关键词').fill(target);
  await panel.getByRole('button', { name: '搜索', exact: true }).click();
  const locate = panel.getByRole('button', { name: '在目录中定位', exact: true });
  await expect(locate).toBeEnabled({ timeout: 15_000 });
  await observeReportIpc(app, ['files.list', 'files.ancestors', 'searches.locate']);
  await locate.click();
  const selected = page.locator('.file-table-wrap tbody tr[aria-selected="true"]');
  await expect(selected).toContainText(target);
  assert.deepEqual(
    (await requests(app)).map(({ operation }) => operation),
    ['searches.locate', 'files.ancestors'],
  );
  const home = page.getByRole('button', { name: '目录首页', exact: true });
  await expect(home).toBeEnabled();
  if (process.env.MAILUO_LOCATE_SCREENSHOT)
    await page.screenshot({ path: process.env.MAILUO_LOCATE_SCREENSHOT });
  await home.click();
  await expect(
    page.locator('.file-table-wrap tbody').getByText('file-0000.txt', { exact: true }),
  ).toBeVisible();
  await expect(home).toHaveCount(0);
  console.log(
    '230 preceding files: selected hit, no renderer files.list IPC, returned to directory start.',
  );
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
