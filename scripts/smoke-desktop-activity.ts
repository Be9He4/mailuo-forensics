// Real production shell, synthetic FAT12 only; no host collection or system dialogs.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';
import { observeReportIpc, requests } from '../tests/report-ipc-timing';
import { openInspectorTab } from './workbench-navigation';
import { syntheticFat12 } from './synthetic-fat12';

const root = await mkdtemp(join(tmpdir(), 'mailuo-activity-'));
const source = join(root, 'fixture.img');
await writeFile(source, syntheticFat12([Buffer.from('ACTIVITY_PREVIEW_ORACLE')]));
const env = { ...process.env, MAILUO_DATA_ROOT: join(root, 'workspace') };
delete (env as NodeJS.ProcessEnv).MAILUO_DEV_URL;
delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
const launch = () =>
  electron.launch({ args: [resolve('.'), '--user-data-dir=' + join(root, 'profile')], env });
let desktop = await launch();
try {
  const page = await desktop.firstWindow();
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text());
  });
  page.on('requestfailed', (r) => console.error('requestfailed', r.url(), r.failure()));
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const go = (name: string) => button(name).click();
  await page.locator('.case-switch').waitFor();
  const call = async (request: import('@contracts').AppRequest) => {
    const result = await page.evaluate((request) => window.mailuo!.invoke(request), request);
    if (!result.ok) throw Error(result.error.message);
    return result.data;
  };
  const a = (await call({ operation: 'cases.create', name: 'Case A' })) as { id: string };
  await call({ operation: 'evidence.addNative', caseId: a.id, path: source });
  const b = (await call({ operation: 'cases.create', name: 'Case B' })) as { id: string };
  await page.reload();
  const choose = async (name: string) => {
    await page.locator('.case-switch').click();
    await page.locator('.case-picker').getByRole('button', { name, exact: true }).click();
  };
  await choose('Case A');
  await observeReportIpc(desktop, [
    'workspace.get',
    'workspace.bootstrap',
    'workspace.cases',
    'workspace.caseData',
    'tasks.list',
    'cases.runtime',
    'workflow.list',
    'synthesis.capture',
    'tasks.get',
  ]);
  await go('任务中心');
  await delay(350);
  const settled = (await requests(desktop)).length;
  await delay(2100);
  assert.equal(
    (await requests(desktop)).length,
    settled,
    'overview + open task drawer must be idle',
  );
  await go('关闭任务中心');
  await go('综合研判');
  await page.locator('.snapshot-line').waitFor();
  const captured = await page.locator('.snapshot-line time').innerText();
  await go('检材分析');
  const cell = page.locator('td[aria-label]').first();
  await cell.waitFor();
  for (let i = 0; i < 3 && !(await page.locator('td[aria-label="KNOWN.TXT" i]').count()); i++) {
    const label = await cell.getAttribute('aria-label');
    await cell.click();
    await page.waitForFunction(
      (old) => document.querySelector('td[aria-label]')?.getAttribute('aria-label') !== old,
      label,
    );
  }
  await page.locator('td[aria-label="KNOWN.TXT" i]').click();
  await openInspectorTab(page, '原类型');
  await go('准备原类型预览');
  const preview = page.frameLocator('.rich-preview iframe');
  await preview
    .getByText('ACTIVITY_PREVIEW_ORACLE', { exact: false })
    .first()
    .waitFor()
    .catch(async (e) => {
      console.error(await page.locator('.rich-preview').innerText());
      for (const f of page.frames())
        console.error(f.url(), await f.evaluate(() => document.body.innerText.slice(-450)));
      throw e;
    });
  await go('切换主题');
  const rich = page.frames().find((frame) => frame.url().startsWith('mailuo-preview://app/'))!;
  await rich.waitForFunction(() => document.documentElement.style.colorScheme === 'light');
  assert.equal(await rich.evaluate(() => typeof window.mailuo), 'undefined');
  await page.screenshot({ path: join(root, 'light-preview.png') });
  await go('综合研判');
  assert.equal(await page.locator('.snapshot-line time').innerText(), captured);
  assert.equal(
    (await requests(desktop)).filter((x) => x.operation === 'synthesis.capture').length,
    1,
  );
  await go('检材分析');
  await button('准备原类型预览').waitFor(); // selected file and inspector tab survived, lease did not
  assert.equal(await page.locator('.rich-preview iframe').count(), 0);
  await choose('Case B');
  await page.locator('.rich-preview').waitFor({ state: 'detached' });
  assert.equal(await page.locator('td[aria-label="KNOWN.TXT" i]').count(), 0);
  await go('综合研判');
  await page.locator('.snapshot-line').waitFor();
  assert.equal(
    (await requests(desktop)).filter((x) => x.operation === 'synthesis.capture').length,
    2,
  );
  await call({ operation: 'cases.close', caseId: b.id });
  await page.getByText('请在案件概览打开或恢复案件，再使用综合研判。').waitFor();
  assert.equal(await page.locator('.snapshot-line').count(), 0);
  await call({ operation: 'cases.open', caseId: b.id });
  await page.locator('.snapshot-line').waitFor();
  assert.equal(
    (await requests(desktop)).filter((x) => x.operation === 'synthesis.capture').length,
    3,
  );
  assert.deepEqual(errors, []);
  await desktop.close();
  desktop = await launch();
  const restart = await desktop.firstWindow();
  await restart.locator('.case-switch').waitFor();
  assert.equal(await restart.locator('html').getAttribute('data-theme'), 'light');
  console.log(
    root,
    'PASS: idle IPC, case-scoped navigation, isolated preview, live theme and restart',
  );
} finally {
  await desktop.close();
}
