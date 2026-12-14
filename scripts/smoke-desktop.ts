import { chooseEvidenceEntry, openDockTab, openInspectorTab } from './workbench-navigation';
/** Packaged-entry smoke test against a real Electron window, IPC and SQLite on this host. */
import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir, writeFile, readFile, rename, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const root = await mkdtemp(join(tmpdir(), 'mailuo-desktop-'));
const source = join(root, 'synthetic-evidence');
const receipts = process.env.MAILUO_DESKTOP_RECEIPT_DIR ?? 'artifacts';
await mkdir(receipts, { recursive: true });
await mkdir(source);
const known = 'MAILUO_DESKTOP_ORACLE\n桌面真实文件与 IPC\n';
await writeFile(join(source, 'desktop.txt'), known);
let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
try {
  const env = { ...process.env, MAILUO_DATA_ROOT: join(root, 'workspace') } as Record<
    string,
    string
  >;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.MAILUO_DEV_URL;
  const args = [resolve('.'), `--user-data-dir=${join(root, 'desktop-profile')}`];
  app = await electron.launch({
    args,
    env,
  });
  const electronVersion = await app.evaluate(() => process.versions.electron);
  assert.match(electronVersion, /^45\./);
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  const isolation = await page.evaluate(() => ({
    node: typeof (window as unknown as { require?: unknown }).require,
    bridge: typeof window.mailuo?.invoke,
  }));
  assert.deepEqual(isolation, { node: 'undefined', bridge: 'function' });
  // Automate only the OS path-selection dialog; all data operations use production IPC.
  await app.evaluate(({ dialog }, selectedPath) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [selectedPath],
    })) as typeof dialog.showOpenDialog;
  }, source);
  await page.getByRole('button', { name: '创建案件', exact: true }).first().click();
  await page.getByLabel('案件名称').fill('Windows Electron 合成验收');
  await page.locator('form').getByRole('button', { name: '创建案件', exact: true }).click();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await chooseEvidenceEntry(page, '登记文件夹');
  await page.getByRole('button', { name: '登记检材', exact: true }).click();
  await page.getByRole('cell', { name: 'desktop.txt', exact: true }).click();
  await page.getByText('MAILUO_DESKTOP_ORACLE', { exact: false }).waitFor();
  await openInspectorTab(page, '属性与时间');
  await page.getByRole('button', { name: 'SHA-256', exact: true }).click();
  await page.getByRole('button', { name: /任务中心/ }).click();
  await page.getByText(createHash('sha256').update(known).digest('hex'), { exact: true }).waitFor();
  await page.screenshot({ path: join(receipts, 'windows-desktop.png') });
  if (process.env.MAILUO_LC_CLI) {
    await page.getByRole('button', { name: '关闭任务中心' }).click();
    // Use a second case so the same source is registered through only one adapter per case.
    const created = await page.evaluate(async () => {
      const result = await window.mailuo!.invoke({
        operation: 'cases.create',
        name: '原生桌面合成验收',
      });
      if (!result.ok) throw new Error(result.error.message);
      return result.data as { id: string };
    });
    // Refresh the case list via navigation-owned store before selecting the new case.
    await page.reload();
    await page.getByRole('button', { name: /原生桌面合成验收/ }).waitFor();
    await page.getByRole('button', { name: '检材分析', exact: true }).click();
    await chooseEvidenceEntry(page, '打开原生检材');
    await page.getByRole('button', { name: '登记检材', exact: true }).click();
    // A logical source may expose a synthetic volume root first.
    for (let depth = 0; depth < 4; depth++) {
      const rows = page.locator('tbody tr');
      await rows.first().waitFor();
      if (await page.getByRole('cell', { name: 'desktop.txt', exact: true }).count()) break;
      const directory = rows
        .filter({ has: page.getByRole('cell', { name: '文件夹', exact: true }) })
        .first();
      await directory.click();
    }
    await page.getByRole('cell', { name: 'desktop.txt', exact: true }).click();
    await openInspectorTab(page, '文本');
    await page.getByText('MAILUO_DESKTOP_ORACLE', { exact: false }).waitFor();
    await openInspectorTab(page, '属性与时间');
    await page.getByRole('button', { name: 'SHA-256', exact: true }).click();
    await page.getByRole('button', { name: /任务中心/ }).click();
    await page
      .getByText(createHash('sha256').update(known).digest('hex'), { exact: true })
      .first()
      .waitFor();
    await page.waitForFunction(async (sha256) => {
      const result = await window.mailuo!.invoke({ operation: 'workspace.get' });
      if (!result.ok) throw new Error(result.error.message);
      return (
        result.data as { tasks: { evidenceId?: string; state: string; result?: string }[] }
      ).tasks.some(
        (task) => task.evidenceId && task.state === 'succeeded' && task.result === sha256,
      );
    }, createHash('sha256').update(known).digest('hex'));
    await page.getByRole('button', { name: '关闭任务中心' }).click();
    const destination = join(root, 'desktop-export.bin');
    await page.getByRole('button', { name: '导出…', exact: true }).click();
    await page.getByLabel('导出目标', { exact: true }).fill(destination);
    await page.getByRole('button', { name: '导出文件', exact: true }).click();
    await openDockTab(page, '文件记录');
    await page.getByText('输出核对完成', { exact: false }).waitFor();
    assert.equal(await readFile(destination, 'utf8'), known);
    // Observe the two UI writes without touching the host clipboard.
    const clipboardWrites: string[] = [];
    await page.exposeFunction('recordClipboardWrite', (value: string) => {
      clipboardWrites.push(value);
    });
    await page.evaluate(() => {
      const clipboard = window as unknown as Window & {
        recordClipboardWrite: (value: string) => Promise<void>;
      };
      Object.defineProperty(navigator.clipboard, 'writeText', {
        value: clipboard.recordClipboardWrite,
      });
    });
    const exportRecord = page
      .locator('.dock-history-strip .source-note')
      .filter({ has: page.getByRole('button', { name: '复制位置', exact: true }) });
    for (const name of ['复制哈希', '复制位置']) {
      const copy = exportRecord.getByRole('button', { name, exact: true });
      await copy.click();
      await copy.filter({ hasText: '已复制' }).waitFor();
    }
    assert.deepEqual(clipboardWrites, [
      createHash('sha256').update(known).digest('hex'),
      destination,
    ]);
    await page.screenshot({ path: join(receipts, 'windows-file-operations.png') });
    await exportRecord.screenshot({ path: join(receipts, 'windows-file-history.png') });
    await openDockTab(page, '文件记录');
    await page.screenshot({ path: join(receipts, 'windows-native-desktop.png') });
    const engineDetails = page.locator('#directory-engine-details');
    const engineOpener = page.getByRole('button', { name: '原生引擎详情' });
    async function readImageId() {
      await engineOpener.click();
      await engineDetails.waitFor({ state: 'visible' });
      const id = JSON.parse((await engineDetails.locator('pre').textContent())!).opened.id;
      await page.keyboard.press('Escape');
      return id;
    }
    const beforeId = await readImageId();
    const beforeEvidence = await page.evaluate(async () => {
      const result = await window.mailuo!.invoke({ operation: 'workspace.get' });
      if (!result.ok) throw new Error(result.error.message);
      return (result.data as { evidence: { id: string; kind: string }[] }).evidence.find(
        (item) => item.kind === 'native',
      )!.id;
    });
    await writeFile(join(source, 'new-after-open.txt'), 'NEW_AFTER_OPEN');
    await page.getByRole('button', { name: '重新打开', exact: true }).click();
    await page.getByRole('cell', { name: '文件夹', exact: true }).first().waitFor();
    const afterId = await readImageId();
    assert.notEqual(afterId, beforeId, 'Manual reopen must create a new native image session');
    await page.getByRole('cell', { name: '文件夹', exact: true }).first().click();
    await page.getByRole('cell', { name: 'new-after-open.txt', exact: true }).waitFor();
    const afterEvidence = await page.evaluate(async () => {
      const result = await window.mailuo!.invoke({ operation: 'workspace.get' });
      if (!result.ok) throw new Error(result.error.message);
      return (result.data as { evidence: { id: string; kind: string }[] }).evidence.find(
        (item) => item.kind === 'native',
      )!.id;
    });
    assert.equal(afterEvidence, beforeEvidence);
    await rename(join(source, 'desktop.txt'), join(source, 'desktop.saved'));
    await page.getByRole('cell', { name: 'desktop.txt', exact: true }).click();
    await page.locator('.inline-error').waitFor();
    await rename(join(source, 'desktop.saved'), join(source, 'desktop.txt'));
    await page.getByRole('button', { name: '重新打开', exact: true }).click();
    await page.locator('tbody tr').first().waitFor();
    assert.equal(await page.locator('.path-breadcrumb [aria-current]').innerText(), '根目录');
    await page.getByRole('cell', { name: '文件夹', exact: true }).first().click();
    await page.getByRole('cell', { name: 'desktop.txt', exact: true }).click();
    await openInspectorTab(page, '文本');
    await page.getByText('MAILUO_DESKTOP_ORACLE', { exact: false }).waitFor();
    await page.getByRole('button', { name: '释放会话', exact: true }).click();
    await page.getByText('原生会话已释放', { exact: false }).waitFor();
    await page.getByRole('button', { name: '重新打开', exact: true }).click();
    await page.locator('tbody tr').first().waitFor();
    assert(created.id);
    await app.close();
    app = undefined;
    const db = new DatabaseSync(join(root, 'workspace', 'workspace.sqlite'));
    db.prepare("UPDATE evidence SET sourceFingerprint=NULL WHERE kind='native'").run();
    db.close();
    app = await electron.launch({ args, env });
    const legacyPage = await app.firstWindow();
    legacyPage.on('pageerror', (error) => errors.push(error.message));
    await legacyPage.getByRole('button', { name: '检材分析', exact: true }).click();
    await legacyPage.getByText('首次建立指纹，历史一致性未验证', { exact: true }).waitFor();
    await legacyPage.screenshot({ path: join(receipts, 'windows-legacy-fingerprint.png') });
  }
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      passed: true,
      platform: process.platform,
      electron: electronVersion,
      flows: [
        'isolated renderer',
        'real preload IPC',
        'SQLite case',
        'read known source',
        'independent SHA-256',
        ...(process.env.MAILUO_LC_CLI
          ? [
              'real native UI open/list/read/release/reopen',
              'manual reopen discovers new files with stable evidence ID and new native session',
              'reopen at root after nested read failure',
              'legacy fingerprint established and labeled',
              'native SHA-256/export/verified persistent history',
            ]
          : []),
      ],
      pageErrors: errors,
    }),
  );
} catch (error) {
  if (app) {
    const page = await app.firstWindow();
    await page.screenshot({ path: join(receipts, 'windows-desktop-failure.png') });
    console.error(
      await page.evaluate(async () => {
        const result = await window.mailuo!.invoke({ operation: 'workspace.get' });
        return result.ok
          ? (
              result.data as { tasks: { state: string; error?: string; title: string }[] }
            ).tasks.map((task) => ({ state: task.state, error: task.error, title: task.title }))
          : result.error;
      }),
    );
  }
  throw error;
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
