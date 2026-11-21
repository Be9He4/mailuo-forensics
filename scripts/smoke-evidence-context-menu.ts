/** Real Electron + LovelyCarve smoke test for split EvidenceBrowser, UiTabs dock, and context menus. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type { AppRequest, CaseBookmark, CaseRecord, Workspace } from '@contracts';

const prefix = join(tmpdir(), 'mailuo-context-menu-');
const root = await mkdtemp(prefix);
const source = join(root, 'fixture');
const alphaContent = 'MAILUO_BATCH3_CONTEXT_MENU_ORACLE\n';
const alphaSha256 = createHash('sha256').update(alphaContent).digest('hex');
await mkdir(join(source, 'nested'), { recursive: true });
await writeFile(join(source, 'alpha.txt'), alphaContent);
await writeFile(join(source, 'nested', 'inner.txt'), 'NESTED_INNER_ORACLE');

const screenshotDir = process.env.MAILUO_SMOKE_SCREENSHOT_DIR;
if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

const env: Record<string, string> = {
  ...process.env,
  MAILUO_DATA_ROOT: join(root, 'workspace'),
  MAILUO_LC_CLI:
    process.env.MAILUO_LC_CLI ??
    resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;

let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
try {
  app = await electron.launch({
    args: [resolve('.'), `--user-data-dir=${join(root, 'profile')}`],
    env,
  });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1400, height: 880 });
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  async function call<T>(request: AppRequest) {
    const result = await page.evaluate((req) => window.mailuo!.invoke(req), request);
    assert(result.ok, JSON.stringify(result));
    return result.data as T;
  }

  const features = await page.evaluate(() => ({
    focusGroup: 'focusGroup' in HTMLElement.prototype,
    positionArea: CSS.supports('position-area', 'block-end'),
    toggleSource: typeof ToggleEvent !== 'undefined' && 'source' in ToggleEvent.prototype,
    popover: Object.hasOwn(HTMLElement.prototype, 'popover'),
    ua: navigator.userAgent,
  }));

  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: '第三批右键菜单验收',
  });
  await call({ operation: 'evidence.addNative', caseId, path: source });
  await page.reload();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();

  const table = page.locator('.file-table-wrap');
  await table.locator('tbody tr').first().waitFor();

  // 1. Verify UiTabs dock switching and collapse preserving native file pane controls.
  const dockTabs = page.locator('.evidence-dock-header .ui-tabs');
  await expect(dockTabs.locator('button', { hasText: '检材搜索' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await dockTabs.locator('button', { hasText: '文件记录' }).click();
  await expect(dockTabs.locator('button', { hasText: '文件记录' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await dockTabs.locator('button', { hasText: '检材搜索' }).click();

  await page.getByRole('button', { name: '收起工具面板', exact: true }).click();
  await expect(page.locator('.dock-collapsed-bar')).toBeVisible();
  await expect(page.getByRole('button', { name: '导出当前目录', exact: true })).toBeVisible();
  await expect(page.getByLabel('全选当前页文件', { exact: true })).toBeVisible();
  await expect(page.getByText('已选 0 个文件', { exact: true })).toBeVisible();
  await page.locator('.dock-collapsed-bar button').click();
  await expect(dockTabs).toBeVisible();

  // 2. Verify sidebar right-click menu positioning, detach confirm, release & reopen.
  const openMenu = () => page.locator('.ui-menu-popover:popover-open');
  const sidebarRow = page.locator('.browser-sidebar .tree-item-row').first();
  const sidebarBox = (await sidebarRow.boundingBox())!;
  await sidebarRow.click({ button: 'right', position: { x: 48, y: 12 } });
  await expect(openMenu()).toBeVisible();
  const menuBox = (await openMenu().boundingBox())!;
  assert(
    Math.abs(menuBox.x - (sidebarBox.x + 48)) < 24 && Math.abs(menuBox.y - (sidebarBox.y + 12)) < 24,
    `Sidebar menu expected near pointer (${sidebarBox.x + 48}, ${sidebarBox.y + 12}), got (${menuBox.x}, ${menuBox.y})`,
  );
  if (screenshotDir) {
    await page.waitForTimeout(160);
    await page.screenshot({ path: join(screenshotDir, 'batch3-sidebar-menu-dark.png') });
  }

  await openMenu().locator('button', { hasText: '移除检材登记' }).click();
  await expect(openMenu()).toHaveCount(0);
  await expect(page.getByRole('button', { name: '确认移除登记', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '取消', exact: true }).click();

  await sidebarRow.click({ button: 'right', position: { x: 48, y: 12 } });
  await openMenu().locator('button', { hasText: '释放原生会话' }).click();
  await expect(page.getByText('原生会话已释放', { exact: false })).toBeVisible();

  await sidebarRow.click({ button: 'right', position: { x: 48, y: 12 } });
  await expect(openMenu().locator('button', { hasText: '释放原生会话' })).toBeDisabled();
  await openMenu().locator('button', { hasText: '重新打开会话' }).click();
  await table.locator('tbody tr').first().waitFor();

  // Navigate to folder root containing alpha.txt and nested.
  for (let depth = 0; depth < 4; depth++) {
    await table.locator('tbody tr').first().waitFor();
    if (await table.getByRole('cell', { name: 'alpha.txt', exact: true }).count()) break;
    await table
      .locator('tbody tr')
      .filter({ has: page.getByRole('cell', { name: '文件夹', exact: true }) })
      .first()
      .click();
  }
  await expect(table.getByRole('cell', { name: 'alpha.txt', exact: true })).toBeVisible();

  // 3. Verify directory row right-click menu.
  const nestedRow = table.locator('tbody tr').filter({ hasText: 'nested' });
  await nestedRow.click({ button: 'right' });
  await expect(openMenu().locator('button', { hasText: '递归导出此目录' })).toBeEnabled();
  await openMenu().locator('button', { hasText: '打开目录' }).click();
  await expect(table.getByRole('cell', { name: 'inner.txt', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '上级目录', exact: true }).click();
  await expect(table.getByRole('cell', { name: 'alpha.txt', exact: true })).toBeVisible();

  // 4. Verify file row right-click actions: hex, props, batch toggle, SHA-256, bookmark.
  const alphaRow = table.locator('tbody tr').filter({ hasText: 'alpha.txt' });
  await alphaRow.click({ button: 'right', position: { x: 120, y: 12 } });
  await expect(openMenu()).toBeVisible();
  if (screenshotDir) {
    await page.waitForTimeout(160);
    await page.screenshot({ path: join(screenshotDir, 'batch3-file-menu-dark.png') });
  }
  await openMenu().locator('button', { hasText: '十六进制查看' }).click();
  await expect(page.locator('.preview-panel')).toBeVisible();
  await expect(page.locator('.segmented button.active')).toHaveText('十六进制');
  await expect(page.locator('.preview-panel > pre')).toContainText('00000000');

  await alphaRow.click({ button: 'right' });
  await openMenu().locator('button', { hasText: '查看文件属性' }).click();
  await expect(page.locator('.segmented button.active')).toHaveText('属性');
  await expect(page.locator('.preview-panel .ui-kv')).toContainText('alpha.txt');

  await alphaRow.click({ button: 'right' });
  await openMenu().locator('button', { hasText: '加入批量清单' }).click();
  await expect(page.getByText('已选 1 个文件', { exact: true })).toBeVisible();

  await alphaRow.click({ button: 'right' });
  await openMenu().locator('button', { hasText: '移出批量清单' }).click();
  await expect(page.getByText('已选 0 个文件', { exact: true })).toBeVisible();

  await alphaRow.click({ button: 'right' });
  await openMenu().locator('button', { hasText: '计算 SHA-256' }).click();
  await expect
    .poll(async () =>
      (await call<Workspace>({ operation: 'workspace.get' })).tasks.find(
        (task) => task.state === 'succeeded' && task.result === alphaSha256,
      ),
    )
    .toBeTruthy();

  await alphaRow.click({ button: 'right' });
  await openMenu().locator('button', { hasText: '添加到案件书签' }).click();
  await expect(page.getByRole('status').filter({ hasText: '添加到案件书签' })).toBeVisible();
  const bookmarks = await call<CaseBookmark[]>({ operation: 'bookmarks.list', caseId });
  assert.equal(bookmarks.length, 1);
  assert.equal(bookmarks[0].file.name, 'alpha.txt');

  // 5. Verify keyboard navigation: Shift+F10 opens and focuses first item, ArrowDown/End/Home/Escape/Tab.
  await alphaRow.focus();
  await page.keyboard.press('Shift+F10');
  await expect(openMenu()).toBeVisible();
  await expect(openMenu().locator('button').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(openMenu().locator('button').nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(openMenu().locator('button').last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(openMenu().locator('button').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(openMenu()).toHaveCount(0);
  await expect(alphaRow).toBeFocused();

  await page.keyboard.press('Shift+F10');
  await expect(openMenu()).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(openMenu()).toHaveCount(0);

  // 6. Verify light theme & viewport-edge flip near right/bottom edge.
  await page.getByRole('button', { name: '切换主题', exact: true }).click();
  await alphaRow.click({ button: 'right', position: { x: 160, y: 12 } });
  await expect(openMenu()).toBeVisible();
  const lightBox = (await openMenu().boundingBox())!;
  const viewport = page.viewportSize()!;
  assert(
    lightBox.x >= 0 &&
      lightBox.y >= 0 &&
      lightBox.x + lightBox.width <= viewport.width + 1 &&
      lightBox.y + lightBox.height <= viewport.height + 1,
    `Light menu overflowed viewport ${viewport.width}x${viewport.height}: ${JSON.stringify(lightBox)}`,
  );
  if (screenshotDir) {
    await page.waitForTimeout(160);
    await page.screenshot({ path: join(screenshotDir, 'batch3-file-menu-light.png') });
  }
  await page.keyboard.press('Escape');
  await expect(openMenu()).toHaveCount(0);

  // Trigger a context menu near the bottom of the viewport to verify CSS flip-block keeps it inside.
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.getByRole('button', { name: '收起工具面板', exact: true }).click();
  await alphaRow.scrollIntoViewIfNeeded();
  const shortViewport = page.viewportSize()!;
  await alphaRow.click({ button: 'right', position: { x: 160, y: 12 } });
  await expect(openMenu()).toBeVisible();
  const flipped = (await openMenu().boundingBox())!;
  assert(
    flipped.x >= 0 &&
      flipped.y >= 0 &&
      flipped.x + flipped.width <= shortViewport.width + 1 &&
      flipped.y + flipped.height <= shortViewport.height + 1,
    `Menu overflowed short viewport ${shortViewport.width}x${shortViewport.height}: ${JSON.stringify(flipped)}`,
  );

  assert.deepEqual(pageErrors, []);
  assert.deepEqual(consoleErrors, []);
  console.log(
    JSON.stringify({
      passed: true,
      features,
      sidebarMenuBox: menuBox,
      flippedLightBox: flipped,
      alphaSha256,
      bookmarkCount: bookmarks.length,
    }),
  );
} finally {
  await app?.close();
  assert(root.startsWith(prefix));
  await rm(root, { recursive: true, force: true });
}
