import { openDockTab } from './workbench-navigation';
/** End-to-end replay against the exact extracted Windows x64 recovery trial. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type { AppRequest, CaseRecord, EvidenceRecord, RecoveryOptions } from '@contracts';

const appRoot = resolve(process.argv[2]);
const run = resolve(process.argv[3]);
execFileSync('python', ['scripts/make-recovery-fixture.py', run]);
const source = join(run, 'deleted.img');
const carved = join(run, 'carve.img');
const expected = await readFile(join(run, 'expected.bin'));
const png = await readFile(join(run, 'expected.png'));
const signatureOffset = 3500 * 512;
const original = await readFile(source);
const originalCarve = await readFile(carved);
const outputs = join(run, 'exports');
await mkdir(outputs);
const protectedFolder = join(run, 'protected');
await mkdir(protectedFolder);
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const env = { ...process.env, MAILUO_REPO_ROOT: appRoot, MAILUO_DATA_ROOT: join(run, 'workspace') };
for (const key of ['MAILUO_LC_CLI', 'MAILUO_DEV_URL', 'ELECTRON_RUN_AS_NODE'])
  delete (env as Record<string, unknown>)[key];
const desktop = await electron.launch({
  executablePath: join(appRoot, 'electron/electron.exe'),
  args: [appRoot, `--user-data-dir=${join(run, 'profile')}`],
  env,
});
const page = await desktop.firstWindow();
const errors: string[] = [];
page.on('pageerror', (error) => errors.push(error.message));
const invoke = (request: AppRequest) =>
  page.evaluate((body) => window.mailuo!.invoke(body), request);
async function call<T>(request: AppRequest): Promise<T> {
  const result = await invoke(request);
  assert(result.ok, result.ok ? '' : JSON.stringify(result.error));
  return result.data as T;
}
async function reject(request: AppRequest, code: string) {
  const result = await invoke(request);
  assert(!result.ok && result.error.code === code, JSON.stringify(result));
}
async function pickFolder(path: string) {
  await desktop.evaluate(({ dialog }, value) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [value],
    })) as typeof dialog.showOpenDialog;
  }, path);
}

try {
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'Recovery trial',
  });
  const { id: evidenceId } = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId,
    path: source,
  });
  const { id: carveId } = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId,
    path: carved,
  });
  await call({ operation: 'evidence.addDirectory', caseId, path: protectedFolder });
  await page.reload();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.locator('.browser-sidebar').getByRole('button', { name: 'deleted.img' }).click();
  await openDockTab(page, '文件恢复');
  const panel = page.getByRole('region', { name: '文件恢复' });
  const initial = await call<RecoveryOptions>({ operation: 'recovery.options', evidenceId });
  assert(initial.volumes.some((volume) => volume.kind.toLowerCase() === 'ntfs'));

  await panel.getByRole('button', { name: '扫描删除文件' }).click();
  const deletedRow = panel.getByRole('row').filter({ hasText: 'deleted-fixture.bin' });
  await expect(deletedRow).toBeVisible({ timeout: 20_000 });
  await expect(deletedRow).toContainText('ntfs:part:0:65');
  await expect(panel.getByText('删除记录候选：1')).toBeVisible();
  await deletedRow.getByRole('button', { name: '预览' }).click();
  await expect(panel.locator('pre')).toBeVisible();
  assert.equal(
    (await panel.locator('pre').innerText()).replace(/\s/g, ''),
    expected.toString('hex'),
  );
  await panel.screenshot({ path: join(run, 'ntfs-recovery.png') });
  const scanId = (await call<RecoveryOptions>({ operation: 'recovery.options', evidenceId })).latest
    .ntfs?.scanId;
  assert(scanId);
  await reject({ operation: 'recovery.page', evidenceId: carveId, scanId }, 'RECOVERY_SESSION');
  await reject(
    { operation: 'recovery.preview', evidenceId, scanId, candidateId: 'forged' },
    'RECOVERY_MAPPING',
  );
  await pickFolder(protectedFolder);
  await deletedRow.getByRole('button', { name: '导出' }).click();
  await expect(panel.getByRole('alert')).toContainText('EVIDENCE_WRITE');
  assert.deepEqual(await readdir(protectedFolder), []);
  await pickFolder(outputs);
  await deletedRow.getByRole('button', { name: '导出' }).click();
  await expect(panel.getByText('已导出候选字节')).toBeVisible({ timeout: 20_000 });
  const [folder] = (await readdir(outputs)).filter((name) => name.startsWith('recovery-'));
  assert(folder);
  const [header, row] = (await readFile(join(outputs, folder, 'recovery-report.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(header.source, source);
  assert.equal(row.candidate.node.id, 'ntfs:part:0:65');
  assert.deepEqual(await readFile(row.output), expected);
  assert.equal(row.sha256, digest(expected));
  assert.deepEqual(await readFile(source), original);

  await page.locator('.browser-sidebar').getByRole('button', { name: 'carve.img' }).click();
  await panel.getByRole('button', { name: '签名雕刻', exact: true }).click();
  await panel.getByRole('button', { name: '开始签名雕刻' }).click();
  const signature = panel.getByRole('row').filter({ hasText: '检材字节偏移 ' + signatureOffset });
  await expect(signature).toBeVisible({ timeout: 20_000 });
  await expect(panel.getByText('签名候选：1')).toBeVisible();
  await signature.getByRole('button', { name: '预览' }).click();
  await expect(panel.locator('pre')).toBeVisible();
  assert.equal((await panel.locator('pre').innerText()).replace(/\s/g, ''), png.toString('hex'));
  await signature.getByRole('button', { name: '导出' }).click();
  await expect(panel.getByText('已导出候选字节')).toBeVisible({ timeout: 20_000 });
  const names = await readdir(outputs);
  const pngFiles = names.filter((name) => name.endsWith('.png'));
  const dfxml = names.find((name) => name.endsWith('.dfxml'));
  assert.equal(pngFiles.length, 1);
  assert(dfxml);
  assert.deepEqual(await readFile(join(outputs, pngFiles[0])), png);
  assert((await readFile(join(outputs, dfxml), 'utf8')).includes(digest(png)));
  assert.deepEqual(await readFile(carved), originalCarve);
  await panel.screenshot({ path: join(run, 'signature-carving.png') });
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      passed: true,
      deletedBytes: expected.length,
      carvedBytes: png.length,
      signatureOffset,
      originalBytesUnchanged: true,
      reportHashesMatched: true,
      unalignedSignatureExcluded: true,
      protectedOutputRejected: true,
      wrongEvidenceAndCandidateRejected: true,
    }),
  );
} catch (error) {
  console.error((await page.locator('.recovery-panel').allTextContents()).join('\n'));
  await page.screenshot({ path: join(run, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await desktop.close();
}
