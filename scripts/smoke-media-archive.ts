import { openInspectorTab } from './workbench-navigation';
/** Production Electron content/seek/password/limits acceptance; synthetic inputs only. */
import { _electron as electron } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  receiptDir = process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts',
  meta = JSON.parse(await readFile(join(receiptDir, `media-${version}-native.json`), 'utf8')),
  oracle = JSON.parse(await readFile(join(meta.root, 'fixture-oracles.json'), 'utf8')),
  env = { ...process.env, MAILUO_DATA_ROOT: join(meta.root, 'workspace') } as Record<
    string,
    string
  >;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [resolve('.')], env }),
  debug: string[] = [];
try {
  const page = await app.firstWindow(),
    ranges: string[] = [],
    external: string[] = [],
    errors: string[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith('mailuo-preview://content/') && r.headers().range)
      ranges.push(`${r.url()} ${r.headers().range}`);
    if (/^https?:/.test(r.url())) external.push(r.url());
  });
  page.on('console', (m) => {
    if (m.type() === 'error') debug.push(m.text().slice(0, 1500));
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.locator('.case-switch').waitFor();
  await page.locator('.case-switch').click();
  await page
    .locator('.case-picker')
    .getByRole('button', { name: 'SYNTHETIC MEDIA ARCHIVE A', exact: true })
    .click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.locator('.browser-sidebar .tree-item').first().click();
  await page.locator('td[aria-label]').first().waitFor();
  for (let n = 0; n < 3 && !(await page.locator('td[aria-label="known.mp4"]').count()); n++)
    await page.locator('td[aria-label]').first().click();
  const panel = page.locator('.rich-preview');
  async function preview(name: string) {
    await page.locator(`td[aria-label="${name}"]`).click();
    await openInspectorTab(page, '原类型');
    await panel.getByRole('button', { name: '准备原类型预览', exact: true }).click();
    await panel.locator('iframe').waitFor({ timeout: 60000 });
    const frame = await (await panel.locator('iframe').elementHandle())!.contentFrame();
    assert(frame);
    return frame;
  }
  const results = [];
  for (const name of ['known.mp4', 'known.webm', 'large.mp4', 'large.webm']) {
    const frame = await preview(name);
    await frame.waitForFunction(
      () => {
        const v = document.querySelector('video');
        return v && v.readyState >= 2;
      },
      undefined,
      { timeout: 30000 },
    );
    const state = await frame.locator('video').evaluate(async (v: HTMLVideoElement) => {
      v.muted = true;
      await v.play();
      await new Promise((r) => setTimeout(r, 200));
      v.pause();
      const advanced = v.currentTime;
      await new Promise<void>((resolve, reject) => {
        v.addEventListener('seeked', () => resolve(), { once: true });
        setTimeout(() => reject(new Error('Seek timeout')), 10000);
        v.currentTime = 1.3;
      });
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(v, 0, 0);
      return {
        width: v.videoWidth,
        height: v.videoHeight,
        duration: v.duration,
        advanced,
        currentTime: v.currentTime,
        pixel: [...context.getImageData(80, 45, 1, 1).data],
        decodedFrames: v.getVideoPlaybackQuality().totalVideoFrames,
        error: v.error?.code ?? null,
      };
    });
    debug.push(JSON.stringify({ name, state }));
    assert.equal(state.width, name === 'large.webm' ? 640 : 160);
    assert.equal(state.height, name === 'large.webm' ? 360 : 90);
    assert(state.advanced > 0);
    assert(
      Number.isFinite(state.duration) &&
        state.duration > 3 &&
        (name === 'large.webm' || state.duration < 3.6),
    );
    assert(Math.abs(state.currentTime - 1.3) < 0.15);
    assert(
      state.pixel[1] > 170 && state.pixel[0] < 90 && state.pixel[2] < 90,
      JSON.stringify(state),
    );
    assert(state.decodedFrames > 0);
    assert.equal(state.error, null);
    if (name.startsWith('large.'))
      assert.equal(
        await frame.getByRole('button', { name: '使用兼容预览', exact: true }).count(),
        0,
      );
    results.push({ name, state, directLeasePlayback: true });
    if (name === 'large.webm') {
      const tail = await frame.locator('video').evaluate(async (v: HTMLVideoElement) => {
        const target = v.duration - 2;
        await new Promise<void>((resolve, reject) => {
          v.addEventListener('seeked', () => resolve(), { once: true });
          setTimeout(() => reject(new Error('Tail seek timeout')), 10000);
          v.currentTime = target;
        });
        const canvas = document.createElement('canvas');
        canvas.width = v.videoWidth;
        canvas.height = v.videoHeight;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(v, 0, 0);
        return { target, time: v.currentTime, pixel: [...ctx.getImageData(80, 45, 1, 1).data] };
      });
      assert(Math.abs(tail.target - tail.time) < 0.2);
      assert(tail.pixel[2] > 170 && tail.pixel[0] < 90 && tail.pixel[1] < 90);
      results.push({ name, tailSeek: tail });
    }
    if (name === 'known.mp4') {
      await frame.getByRole('button', { name: '使用兼容预览', exact: true }).click();
      const v = frame.locator('video.fv-video-player');
      await v.waitFor();
      const compatible = await v.evaluate(async (v: HTMLVideoElement) => {
        v.muted = true;
        await v.play();
        await new Promise((r) => setTimeout(r, 200));
        v.pause();
        return { width: v.videoWidth, height: v.videoHeight, time: v.currentTime };
      });
      assert.equal(compatible.width, 160);
      assert.equal(compatible.height, 90);
      assert(compatible.time > 0);
      results.push({ name, smallCompatibilityPlayback: true });
    }
    await panel.screenshot({ path: join(meta.root, `media-${name}.png`) });
    await panel.getByRole('button', { name: '关闭原类型预览', exact: true }).click();
  }
  for (const name of ['unsupported.avi', 'broken.mp4']) {
    const frame = await preview(name);
    await frame
      .getByRole('alert')
      .filter({ hasText: /无法解码|读取失败/ })
      .waitFor({ timeout: 30000 });
    results.push({ name, explicitFailureVisible: true });
    await panel.getByRole('button', { name: '关闭原类型预览', exact: true }).click();
  }
  for (const name of ['aes.zip', 'zipcrypto.zip']) {
    const frame = await preview(name);
    await frame.locator('input[type=password]').waitFor();
    await frame.locator('input[type=password]').fill('WRONG-SYNTHETIC');
    await frame.locator('.archive-password-submit').click();
    await frame.getByText('secret.txt', { exact: true }).first().click();
    await frame.locator('.archive-password-error').filter({ hasText: /\S/ }).waitFor();
    await frame.locator('input[type=password]').fill(oracle.password);
    await frame.locator('.archive-password-submit').click();
    await frame
      .getByText('ARCHIVE_SECRET_ORACLE', { exact: false })
      .first()
      .waitFor({ timeout: 30000 });
    assert.equal(await frame.getByRole('button', { name: /下载/ }).count(), 0);
    results.push({ name, wrongPasswordRejected: true, correctPasswordContentMatches: true });
    await panel.getByRole('button', { name: '关闭原类型预览', exact: true }).click();
  }
  let frame = await preview('aes.zip');
  await frame.locator('input[type=password]').waitFor();
  await frame.locator('.archive-password-cancel').click();
  await frame.locator('input[type=password]').waitFor({ state: 'hidden' });
  await panel.getByText('已取消密码输入；归档预览未完成。', { exact: true }).waitFor();
  assert.equal(await frame.getByText('ARCHIVE_SECRET_ORACLE', { exact: false }).count(), 0);
  results.push({ name: 'aes.zip', passwordCancelledWithoutContent: true });
  await panel.getByRole('button', { name: '关闭原类型预览', exact: true }).click();
  frame = await preview('nested.zip');
  await frame.getByText('inner.zip', { exact: true }).first().click();
  await frame.getByText('nested.txt', { exact: true }).first().click();
  await frame.getByText('NESTED_ARCHIVE_ORACLE', { exact: false }).first().waitFor();
  results.push({ name: 'nested.zip', nestedContentMatches: true });
  await panel.getByRole('button', { name: '关闭原类型预览', exact: true }).click();
  frame = await preview('oversized-entry.zip');
  await frame.getByText('too-large.txt', { exact: true }).first().click();
  await frame
    .getByText(/64.*MB|64.*MiB|超过|过大/)
    .first()
    .waitFor();
  assert.equal(await frame.getByText('X'.repeat(200), { exact: false }).count(), 0);
  results.push({ name: 'oversized-entry.zip', entryLimitVisible: true });
  await panel.getByRole('button', { name: '关闭原类型预览', exact: true }).click();
  frame = await preview('large.pdf');
  await frame.getByText('LARGE_PDF_ORACLE', { exact: false }).first().waitFor({ timeout: 60000 });
  results.push({ name: 'large.pdf', knownContentVisible: true });
  await panel.getByRole('button', { name: '关闭原类型预览', exact: true }).click();
  frame = await preview('aes.zip');
  await frame.locator('input[type=password]').waitFor();
  await page.getByRole('button', { name: '案件概览', exact: true }).click();
  await page
    .locator('.case-runtime')
    .getByRole('button', { name: '关闭案件', exact: true })
    .click();
  await page.locator('.case-runtime .case-state').getByText('已关闭', { exact: true }).waitFor();
  assert.equal(await page.locator('.rich-preview iframe').count(), 0);
  results.push({ name: 'password-dialog', caseCloseRemovedOldDialog: true });
  assert(ranges.length > 0);
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  await writeFile(
    join(receiptDir, `media-${version}-desktop.json`),
    JSON.stringify(
      {
        passed: true,
        root: meta.root,
        caseId: meta.caseId,
        results,
        ranges,
        noExternalHttpRequests: true,
        newCollectionExecuted: false,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} catch (error) {
  const page = await app.firstWindow();
  await page.screenshot({ path: join(meta.root, 'media-failure.png') });
  for (const f of page.frames()) {
    try {
      debug.push(`FRAME ${f.url()}\n${(await f.locator('body').innerText()).slice(0, 8000)}`);
    } catch {}
  }
  await writeFile(join(meta.root, 'media-debug.txt'), debug.join('\n'));
  throw error;
} finally {
  await app.close();
}
