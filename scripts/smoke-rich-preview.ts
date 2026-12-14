import { openInspectorTab } from './workbench-navigation';
/** Actual Electron isolated SDK renderer over known OOXML/PDF/WAV fixtures. */
import { _electron as electron } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { observeReportIpc, hold, waitHeld, release } from '../tests/report-ipc-timing';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  meta = JSON.parse(
    await readFile(
      join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', `rich-${version}-native.json`),
      'utf8',
    ),
  );
const env = { ...process.env, MAILUO_DATA_ROOT: join(meta.root, 'workspace') } as Record<
  string,
  string
>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [resolve('.'), '--user-data-dir=' + join(meta.root, 'desktop-profile')],
  env,
});
const debug: string[] = [];
try {
  const page = await app.firstWindow(),
    errors: string[] = [],
    external: string[] = [];
  await page.addInitScript(() => {
    const painted: string[] = [];
    (window as any).__paintedText = painted;
    // oxlint-disable-next-line typescript/unbound-method -- Forward with the actual receiver below.
    const fill = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text: string, ...args: any[]) {
      painted.push(String(text));
      if (painted.length > 20000) painted.shift();
      return (fill as any).call(this, text, ...args);
    };
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') debug.push(m.text());
  });
  page.on('request', (r) => {
    if (/^https?:/i.test(r.url())) external.push(r.url());
  });
  await page.locator('.case-switch').waitFor();
  await page.locator('.case-switch').click();
  await page
    .locator('.case-picker')
    .getByRole('button', { name: 'SYNTHETIC RICH DOCUMENT ACCEPTANCE', exact: true })
    .click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.locator('.browser-sidebar .tree-item').first().click();
  await page.locator('td[aria-label]').first().waitFor();
  for (
    let depth = 0;
    depth < 3 && !(await page.locator('td[aria-label="known.docx"]').count());
    depth++
  ) {
    const first = page.locator('td[aria-label]').first(),
      old = await first.getAttribute('aria-label');
    await first.click();
    await page.waitForFunction(
      (old) => document.querySelector('td[aria-label]')?.getAttribute('aria-label') !== old,
      old,
    );
  }
  const results = [];
  const drawing = page.locator('td[aria-label="known.drawio"]');
  if (await drawing.count()) {
    await drawing.click();
    await openInspectorTab(page, '原类型');
    const panel = page.locator('.rich-preview');
    const manifest = JSON.parse(
      await readFile('dist/renderer/file-viewer/flyfish-viewer-assets.json', 'utf8'),
    );
    const full = manifest.rendererAssetManifests.some(
      (g: { rendererId: string }) => g.rendererId === 'drawing',
    );
    if (!full) {
      await panel
        .getByRole('status')
        .filter({ hasText: '当前构建未包含 .drawio 的离线渲染模块' })
        .waitFor();
      assert.equal(await panel.locator('button, iframe').count(), 0);
      results.push({ name: 'known.drawio', missingModuleVisible: true });
    } else {
      await panel.getByRole('button', { name: '准备原类型预览' }).waitFor();
    }
  }
  for (const [name, marker] of [
    ['known.docx', 'RICH_DOCX_ORACLE'],
    ['known.xlsx', 'RICH_XLSX_ORACLE'],
    ['known.pptx', 'RICH_PPTX_ORACLE'],
    ['known.pdf', 'RICH_PDF_ORACLE'],
    ['known.txt', 'RICH_TEXT_ORACLE'],
    ['known.csv', 'RICH_CSV_ORACLE'],
    ['known.rtf', 'RICH_RTF_ORACLE'],
    ['known.zip', 'RICH_ZIP_ORACLE.txt'],
  ] as const) {
    await page.locator(`td[aria-label="${name}"]`).click();
    await openInspectorTab(page, '原类型');
    const panel = page.locator('.rich-preview');
    await panel.getByRole('button', { name: '准备原类型预览', exact: true }).click();
    await panel.locator('iframe').waitFor();
    const handle = await panel.locator('iframe').elementHandle(),
      frame = await handle!.contentFrame();
    assert(frame);
    await frame.waitForFunction(
      (marker) =>
        document.body.innerText.includes(marker) ||
        (window as any).__paintedText?.some((s: string) => s.includes(marker)) ||
        [...document.querySelectorAll('*')].some((e) =>
          e.shadowRoot?.textContent?.includes(marker),
        ),
      marker,
      { timeout: 45000 },
    );
    if (name === 'known.zip') {
      await frame.getByText(marker, { exact: true }).first().click();
      await frame.waitForFunction(
        () =>
          [...document.querySelectorAll('*')].some((e) =>
            (e.shadowRoot?.textContent ?? e.textContent ?? '').includes(
              'Known nested archive content.',
            ),
          ),
        undefined,
        { timeout: 30000 },
      );
      assert.equal(await frame.getByRole('button', { name: /下载/ }).count(), 0);
    }
    const isolation = await frame.evaluate(() => ({
      bridge: typeof (window as any).mailuo,
      require: typeof (window as any).require,
      parentReadable: (() => {
        try {
          return !!parent.document;
        } catch {
          return false;
        }
      })(),
    }));
    assert.deepEqual(isolation, {
      bridge: 'undefined',
      require: 'undefined',
      parentReadable: false,
    });
    await panel.screenshot({ path: join(meta.root, `render-${name}.png`) });
    results.push({ name, markerVisible: true, isolatedFromAppBridge: true });
    await panel.getByRole('button', { name: '关闭原类型预览', exact: true }).click();
    assert.equal(await panel.locator('iframe').count(), 0);
  }
  await page.locator('td[aria-label="known.png"]').click();
  await openInspectorTab(page, '原类型');
  const imagePanel = page.locator('.rich-preview');
  await imagePanel.getByRole('button', { name: '准备原类型预览', exact: true }).click();
  await imagePanel.locator('iframe').waitFor();
  const imageFrame = await (await imagePanel.locator('iframe').elementHandle())!.contentFrame();
  assert(imageFrame);
  await imageFrame.waitForFunction(
    () =>
      [...document.querySelectorAll('*')].some((e) =>
        [...(e.shadowRoot ?? e).querySelectorAll('img')].some(
          (i) => i.complete && i.naturalWidth === 16 && i.naturalHeight === 8,
        ),
      ),
    undefined,
    { timeout: 30000 },
  );
  const pixels = await imageFrame.evaluate(() => {
    const roots: Array<Document | ShadowRoot> = [document];
    let image: HTMLImageElement | undefined;
    while (roots.length && !image) {
      const root = roots.shift()!;
      image = [...root.querySelectorAll('img')].find((i) => i.naturalWidth === 16);
      for (const e of root.querySelectorAll('*')) if (e.shadowRoot) roots.push(e.shadowRoot);
    }
    if (!image) throw new Error('Decoded image missing');
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 8;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return [...context.getImageData(0, 0, 16, 1).data];
  });
  assert.deepEqual(
    pixels,
    Array.from({ length: 16 }, (_, x) => (x < 8 ? [255, 0, 0, 255] : [0, 0, 255, 255])).flat(),
  );
  await imagePanel.screenshot({ path: join(meta.root, 'render-known.png.png') });
  results.push({ name: 'known.png', decodedSize: '16x8', knownPixelsMatch: true });
  await imagePanel.getByRole('button', { name: '关闭原类型预览', exact: true }).click();
  await page.locator('td[aria-label="known.wav"]').click();
  await openInspectorTab(page, '原类型');
  const audioPanel = page.locator('.rich-preview');
  await audioPanel.getByRole('button', { name: '准备原类型预览', exact: true }).click();
  await audioPanel.locator('iframe').waitFor();
  const audioFrame = await (await audioPanel.locator('iframe').elementHandle())!.contentFrame();
  assert(audioFrame);
  await audioFrame.waitForFunction(
    () =>
      [...document.querySelectorAll('*')].some((e) => {
        const a = (e.shadowRoot?.querySelector('audio') ??
          e.querySelector('audio')) as HTMLAudioElement | null;
        return a?.readyState !== undefined && a.readyState >= 2;
      }),
    undefined,
    { timeout: 30000 },
  );
  const audio = await audioFrame.evaluate(async () => {
    const roots: Array<Document | ShadowRoot> = [document];
    let a: HTMLAudioElement | null = null;
    while (roots.length && !a) {
      const root = roots.shift()!;
      a = root.querySelector('audio');
      for (const e of root.querySelectorAll('*')) if (e.shadowRoot) roots.push(e.shadowRoot);
    }
    if (!a) throw new Error('Audio element missing');
    await a.play();
    const deadline = Date.now() + 4_000;
    while (a.currentTime === 0 && !a.error && Date.now() < deadline)
      await new Promise((r) => setTimeout(r, 25));
    const result = {
      duration: a.duration,
      currentTime: a.currentTime,
      error: a.error?.code ?? null,
    };
    a.pause();
    return result;
  });
  assert.equal(audio.duration, 0.5);
  assert(audio.currentTime > 0, JSON.stringify(audio));
  assert.equal(audio.error, null);
  results.push({ name: 'known.wav', decodedDuration: audio.duration, playbackAdvanced: true });
  await audioPanel.getByRole('button', { name: '关闭原类型预览', exact: true }).click();
  await page.locator('td[aria-label="broken.docx"]').click();
  await openInspectorTab(page, '原类型');
  const brokenPanel = page.locator('.rich-preview');
  await brokenPanel.getByRole('button', { name: '准备原类型预览', exact: true }).click();
  await brokenPanel.locator('iframe').waitFor();
  const brokenFrame = await (await brokenPanel.locator('iframe').elementHandle())!.contentFrame();
  assert(brokenFrame);
  await brokenFrame.waitForFunction(
    () =>
      [...document.querySelectorAll('*')].some((e) =>
        /失败|错误|Error|error|invalid/i.test(e.shadowRoot?.textContent ?? e.textContent ?? ''),
      ),
    undefined,
    { timeout: 30000 },
  );
  await brokenPanel.screenshot({ path: join(meta.root, 'render-broken.docx.png') });
  results.push({ name: 'broken.docx', errorVisible: true });
  await brokenPanel.getByRole('button', { name: '关闭原类型预览', exact: true }).click();
  await observeReportIpc(app);
  for (const target of ['file', 'case']) {
    await page.locator('td[aria-label="known.docx"]').click();
    await openInspectorTab(page, '原类型');
    await hold(app, 'files.richPrepare');
    await page
      .locator('.rich-preview')
      .getByRole('button', { name: '准备原类型预览', exact: true })
      .click();
    await waitHeld(app);
    let id: string | undefined;
    for (let i = 0; i < 100 && !id; i++) {
      id = await page.evaluate(async () => {
        const r = await window.mailuo!.invoke({ operation: 'workspace.get' });
        const t = r.ok
          ? (r.data as any).tasks.find((t: any) => t.title === '原类型预览准备')
          : undefined;
        return t?.state === 'succeeded' ? JSON.parse(t.result).id : undefined;
      });
      if (!id) await page.waitForTimeout(20);
    }
    assert(id, 'Expected actual prepared lease while its IPC reply is held');
    if (target === 'file') await page.locator('td[aria-label="known.pdf"]').click();
    else {
      await page.locator('.case-switch').click();
      await page
        .locator('.case-picker')
        .getByRole('button', { name: 'SYNTHETIC RICH OTHER CASE', exact: true })
        .click();
    }
    await release(app);
    let status = 200;
    for (let i = 0; i < 100 && status !== 404; i++) {
      status = await app.evaluate(
        ({ BrowserWindow }, id) =>
          BrowserWindow.getAllWindows()[0]
            .webContents.session.fetch(`mailuo-preview://content/${id}/known.docx`)
            .then((r) => r.status),
        id,
      );
      if (status !== 404) await page.waitForTimeout(20);
    }
    assert.equal(status, 404);
    assert.equal(await page.locator('.rich-preview iframe').count(), 0);
    results.push({
      scenario: `late prepare after ${target} switch`,
      revoked: true,
      oldFrameAbsent: true,
    });
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.equal(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.session.isPersistent(),
    ),
    false,
  );
  await writeFile(
    join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', `rich-${version}-desktop.json`),
    JSON.stringify(
      {
        passed: true,
        root: meta.root,
        results,
        noExternalHttpRequests: true,
        noPageErrors: true,
        sessionPersisted: false,
        zipEntryContentVerified: true,
        newCollectionExecuted: false,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} catch (error) {
  const page = await app.firstWindow();
  await page.screenshot({ path: join(meta.root, 'rich-failure.png') });
  for (const f of page.frames()) {
    try {
      debug.push('FRAME ' + f.url() + '\n' + (await f.locator('body').innerText()).slice(0, 8000));
    } catch {}
  }
  await writeFile(join(meta.root, 'rich-debug.txt'), debug.join('\n'));
  throw error;
} finally {
  await app.close();
}
