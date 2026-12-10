/** Production Windows Electron. Isolated synthetic evidence, full device scale (not page zoom). */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron, expect, type Page } from 'playwright/test';
import { openDockTab } from './workbench-navigation';
import type { AppRequest } from '@contracts';

assert.equal(process.platform, 'win32');
assert(process.env.MAILUO_LC_CLI);
assert(process.env.MAILUO_DPI_OUTPUT_DIR);
const out = resolve(process.env.MAILUO_DPI_OUTPUT_DIR);
await mkdir(out, { recursive: true });
const measurements: unknown[] = [];
const failures: string[] = [];
const save = () =>
  writeFile(join(out, 'measurements.json'), JSON.stringify({ measurements, failures }, null, 2));
for (const factor of [1.25, 1.5]) {
  const root = await mkdtemp(join(out, 'isolated-'));
  const source = join(root, 'synthetic-source');
  await mkdir(join(source, 'nested'), { recursive: true });
  await writeFile(
    join(source, 'nested', 'sample.txt'),
    '首行 SCALE_4B 合成正文\n' + '可见内容 / readable text\n'.repeat(6) + '末行 SCALE_4B',
  );
  const env: Record<string, string> = { ...process.env, MAILUO_DATA_ROOT: join(root, 'workspace') };
  delete env.MAILUO_DEV_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: [
      resolve('.'),
      '--user-data-dir=' + join(root, 'profile'),
      '--force-device-scale-factor=' + factor,
    ],
    env,
  });
  const pageErrors: string[] = [];
  let label = String(factor);
  try {
    const page = await app.firstWindow();
    const observe = (p: Page) => p.on('pageerror', (error) => pageErrors.push(error.message));
    observe(page);
    app.on('window', observe);
    page.setDefaultTimeout(10_000);
    const runtime = await app.evaluate(({ app }) => ({
      electron: process.versions.electron,
      factor: app.commandLine.getSwitchValue('force-device-scale-factor'),
      profile: app.getPath('userData'),
    }));
    assert.equal(runtime.electron, '45.0.0');
    assert.equal(Number(runtime.factor), factor);
    assert.equal(resolve(runtime.profile), resolve(root, 'profile'));
    assert.match(page.url(), /^file:.*\/dist\/renderer\/index\.html/);
    async function call<T>(request: AppRequest) {
      const result = await page.evaluate((r) => window.mailuo!.invoke(r), request);
      assert(result.ok, JSON.stringify(result));
      return result.data as T;
    }
    const { id: caseId } = await call<{ id: string }>({
      operation: 'cases.create',
      name: '第 4B 步 · DPI 合成案件',
    });
    await call({ operation: 'evidence.addNative', caseId, path: source });
    await page.reload();
    const nav = (name: string) => page.getByRole('button', { name, exact: true });
    const cell = (name: string) =>
      page.locator('.file-table-wrap').getByRole('cell', { name, exact: true });

    async function capture(
      view: string,
      theme: string,
      size: [number, number],
      areas: string[],
      controls: string[],
    ) {
      const data = await page.evaluate(
        ({ areas, controls }) => {
          const geometry = {
            measure(e: Element) {
              const { x, y, width, height } = e.getBoundingClientRect();
              return {
                x,
                y,
                width,
                height,
                clientWidth: e.clientWidth,
                scrollWidth: e.scrollWidth,
                clientHeight: e.clientHeight,
                scrollHeight: e.scrollHeight,
              };
            },
          };
          return {
            url: location.href,
            devicePixelRatio,
            zoom: visualViewport?.scale,
            width: innerWidth,
            height: innerHeight,
            theme: document.documentElement.dataset.theme ?? 'dark',
            areas: Object.fromEntries(
              ['html', 'body', 'main', ...areas].map((s) => {
                const e = document.querySelector(s);
                return [s, e ? geometry.measure(e) : null];
              }),
            ),
            controls: Object.fromEntries(
              controls.map((s) => {
                const e = document.querySelector(s);
                if (!e) return [s, null];
                const m = geometry.measure(e);
                const clips: string[] = [];
                for (let a = e.parentElement; a; a = a.parentElement) {
                  const css = getComputedStyle(a),
                    r = a.getBoundingClientRect();
                  if (
                    (css.overflowX !== 'visible' &&
                      (m.x < r.left - 1 || m.x + m.width > r.right + 1)) ||
                    (css.overflowY !== 'visible' &&
                      (m.y < r.top - 1 || m.y + m.height > r.bottom + 1))
                  )
                    clips.push(a.className || a.tagName);
                }
                return [s, { ...m, clips }];
              }),
            ),
          };
        },
        { areas, controls },
      );
      const geometry = await app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0];
        return {
          bounds: w.getBounds(),
          content: w.getContentBounds(),
          zoomFactor: w.webContents.getZoomFactor(),
        };
      });
      const screenshot = label + '-' + view + '.png';
      const pixels = await page.screenshot({ path: join(out, screenshot), animations: 'disabled' });
      measurements.push({
        factor,
        size,
        view,
        runtime,
        geometry,
        pageErrors: [...pageErrors],
        screenshot,
        pixels: [pixels.readUInt32BE(16), pixels.readUInt32BE(20)],
        ...data,
      });
      const check = (condition: unknown, why: string) => {
        if (!condition) failures.push(label + ' ' + view + ': ' + why);
      };
      check(
        data.devicePixelRatio === factor && geometry.zoomFactor === 1,
        'device scale must match flag at 100% page zoom',
      );
      check(data.theme === theme, 'unexpected theme');
      // Win32 rounds framed window bounds during conversion between physical pixels and DIPs.
      check(
        Math.abs(geometry.bounds.width - size[0]) <= 2 &&
          Math.abs(geometry.bounds.height - size[1]) <= 2,
        'unexpected window size',
      );
      check(pageErrors.length === 0, 'page errors: ' + pageErrors.join('; '));
      for (const [s, m] of Object.entries(data.areas)) {
        check(m && m.scrollWidth <= m.clientWidth, 'horizontal overflow or missing area: ' + s);
        check(
          m &&
            m.clientHeight >=
              (s === '.plain-file-preview' ? 72 : s === '.file-table-wrap' ? 60 : 1),
          'collapsed content: ' + s,
        );
      }
      for (const [s, m] of Object.entries(data.controls)) {
        check(
          m &&
            m.width > 0 &&
            m.height > 0 &&
            m.clips.length === 0 &&
            m.x >= -1 &&
            m.y >= -1 &&
            m.x + m.width <= data.width + 1 &&
            m.y + m.height <= data.height + 1,
          'clipped or missing key region: ' + s,
        );
        if (s === '.plain-file-preview')
          check(m && m.scrollHeight <= m.clientHeight, 'fixture text not fully visible');
      }
      await save();
    }

    for (const size of [
      [1440, 900],
      [1280, 800],
    ] as [number, number][]) {
      await app.evaluate(
        ({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h),
        size,
      );
      const content = await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].getContentSize(),
      );
      await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual(content);
      for (const theme of ['dark', 'light']) {
        label = factor + '-' + size.join('x') + '-' + theme;
        if (((await page.locator('html').getAttribute('data-theme')) ?? 'dark') !== theme)
          await page.getByRole('button', { name: '切换主题' }).click();
        await nav('检材分析').click();
        const expand = nav('收起工具面板');
        if (await expand.isVisible()) await expand.click();
        await page
          .locator('.browser-sidebar')
          .getByRole('button', { name: 'synthetic-source', exact: true })
          .click();
        await expect(cell('synthetic-source').or(cell('nested')).first()).toBeVisible();
        if (await cell('synthetic-source').isVisible()) await cell('synthetic-source').click();
        await cell('nested').click();
        await cell('sample.txt').click();
        await expect(page.locator('.plain-file-preview')).toContainText('末行 SCALE_4B');
        await capture(
          'workbench',
          theme,
          size,
          [
            '.evidence-workbench',
            '.browser-content',
            '.file-table-wrap',
            '.inspector-pane',
            '.plain-file-preview',
          ],
          [
            '.directory-location',
            '.directory-tools',
            '.table-footer',
            '.preview-header',
            '.plain-file-preview',
          ],
        );
        await openDockTab(page, '检材搜索');
        const search = page.getByRole('region', { name: '原生检材搜索' });
        await search.getByLabel('搜索关键词').fill('sample');
        await search.getByRole('button', { name: '搜索', exact: true }).click();
        const hit = search.getByRole('button', { name: '查看命中', exact: true }).first();
        await expect(hit).toBeEnabled();
        await capture(
          'dock-search',
          theme,
          size,
          [
            '.evidence-workbench',
            '.browser-content',
            '.file-table-wrap',
            '.inspector-pane',
            '.plain-file-preview',
            '.evidence-dock-body',
            '.search-table-wrap',
          ],
          [
            '.preview-header',
            '.plain-file-preview',
            '.search-query-input',
            '.search-bar > button.primary',
            '.search-table-wrap tbody button',
          ],
        );
        await hit.click();
        await expect(page.locator('.preview-title-row strong')).toHaveText('sample.txt');
        await nav('案件概览').click();
        await expect(page.locator('.overview-page')).toContainText('第 4B 步 · DPI 合成案件');
        await capture(
          'overview',
          theme,
          size,
          ['.overview-page', '.overview-columns', '.overview-evidence-table-wrap'],
          [
            '.overview-page h1',
            '.overview-page .page-heading .primary',
            '.overview-evidence-table-wrap tbody button',
          ],
        );
        await nav('能力矩阵与引擎状态').click();
        await expect(page.getByRole('heading', { name: '能力矩阵与引擎基线' })).toBeVisible();
        await expect(page.getByRole('button', { name: '刷新模块清单', exact: true })).toBeEnabled();
        await capture(
          'matrix',
          theme,
          size,
          ['main > .page', '.baseline-grid', '.matrix-table-wrap'],
          ['main .page-heading h1'],
        );
        const filter = page.getByRole('textbox', { name: '搜索能力', exact: true });
        await filter.fill('LC-001');
        await expect(page.locator('.matrix-table tbody tr')).toHaveCount(1);
        await expect(page.locator('.matrix-table tbody')).toContainText('LC-001');
        await page
          .locator('.matrix-toolbar')
          .evaluate((toolbar) => toolbar.scrollIntoView({ block: 'start', behavior: 'instant' }));
        await capture(
          'matrix-filter',
          theme,
          size,
          ['main > .page', '.matrix-toolbar', '.matrix-table-wrap'],
          ['.matrix-toolbar input', '.matrix-toolbar select', '.matrix-table tbody tr'],
        );
      }
    }
    assert.deepEqual(pageErrors, []);
  } catch (error) {
    failures.push(label + ': ' + String(error));
    const page = await app.firstWindow();
    if (!page.isClosed())
      await page.screenshot({ path: join(out, label + '-failure.png') }).catch(() => {});
  } finally {
    await save();
    await app.close();
  }
}
assert.equal(measurements.length, 40, failures.join('\n'));
assert.deepEqual(failures, []);
console.log(JSON.stringify({ passed: true, measuredScreens: measurements.length, output: out }));
