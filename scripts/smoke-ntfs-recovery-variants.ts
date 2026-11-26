import { openDockTab } from './workbench-navigation';
/** Validate disclosure and failure behavior against an unmodified extracted trial. */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ntfsSmokeRuntime } from './local-ntfs-smoke';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron, expect } from 'playwright/test';
import type {
  AppRequest,
  CaseRecord,
  EvidenceRecord,
  RecoveryExport,
  TaskRecord,
  Workspace,
} from '@contracts';

const appRoot = resolve(process.argv[2]);
const run = resolve(process.argv[3]);
const allocation = process.argv.slice(4).includes('--allocation');
const local = process.argv.slice(4).includes('--local');
const { env, executablePath, python } = ntfsSmokeRuntime(appRoot, join(run, 'workspace'), local);
const fixtures = join(run, 'fixtures');
await mkdir(fixtures);
execFileSync(python, ['scripts/make-ntfs-recovery-variants.py', fixtures]);
const inputs = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8')) as {
  inode: number;
  clusterBytes: number;
  lcn: number;
  availableBytes: number;
  original: string;
  overwritten: string;
};
const expected = Buffer.from(inputs.original, 'hex');
const mixed = Buffer.from(inputs.overwritten, 'hex');
const desktop = await electron.launch({
  executablePath,
  args: [appRoot, `--user-data-dir=${join(run, 'profile')}`],
  env,
});
const page = await desktop.firstWindow();
const pageErrors: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
async function call<T>(req: AppRequest): Promise<T> {
  const result = await page.evaluate((arg) => window.mailuo!.invoke(arg), req);
  assert(result.ok, result.ok ? '' : JSON.stringify(result.error));
  return result.data as T;
}
type Variant = 'intact' | 'overwritten' | 'short' | 'bitmap-short';
const variants: Variant[] = ['intact', 'overwritten', 'short'];
if (allocation) variants.push('bitmap-short');
const rows = [];
try {
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'NTFS variants',
  });
  const evidence = new Map<Variant, { id: string; source: string; before: Buffer }>();
  for (const variant of variants) {
    const source = join(fixtures, variant + '.img');
    const before = await readFile(source);
    const record = await call<EvidenceRecord>({
      operation: 'evidence.addNative',
      caseId,
      path: source,
    });
    evidence.set(variant, { id: record.id, source, before });
  }
  await page.reload();
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  const panel = page.getByRole('region', { name: '文件恢复' });
  for (const variant of variants) {
    const { id: evidenceId, source, before } = evidence.get(variant)!;
    const output = join(run, 'export-' + variant);
    await mkdir(output);
    await desktop.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [path],
      })) as typeof dialog.showOpenDialog;
    }, output);
    await page
      .locator('.browser-sidebar')
      .getByRole('button', { name: variant + '.img', exact: true })
      .click();
    if (!(await panel.isVisible()))
      await openDockTab(page, '文件恢复');
    await panel.getByRole('button', { name: '扫描删除文件' }).click();
    const candidate = panel.getByRole('row').filter({ hasText: 'deleted-nonresident.bin' });
    await expect(candidate).toBeVisible();
    if (local && allocation) {
      await candidate.getByRole('button', { name: '定位', exact: true }).click();
      const sourceRef = panel.getByRole('region', { name: '来源定位' });
      await expect(sourceRef).toContainText(
        variant === 'overwritten' ? `起始 ${inputs.lcn + 1} · 长度 1 簇 · 已分配` : '仅逻辑定位',
      );
      if (variant === 'overwritten')
        await sourceRef.screenshot({ path: join(run, 'source-ref.png') });
      await candidate.getByRole('button', { name: '定位', exact: true }).click();
    }
    await expect(candidate).toContainText(`ntfs:part:0:${inputs.inode}`);
    await expect(candidate).toContainText(String(expected.length));
    const overwrite = /1 \/ 2 个数据簇当前已分配.*4001/;
    const unknown = /簇分配状态未知/;
    const warning = allocation
      ? variant === 'overwritten'
        ? overwrite
        : variant === 'intact'
          ? undefined
          : unknown
      : undefined;
    if (warning) await expect(candidate).toContainText(warning);
    else await expect(candidate).not.toContainText(/当前已分配|分配状态未知/);
    await candidate.getByRole('button', { name: '预览' }).click();
    const preview = panel.locator('pre');
    const isShort = variant === 'short';
    if (isShort) {
      await expect(panel.getByRole('alert')).toContainText('truncated NTFS data run');
      await expect(preview).toHaveCount(0);
    } else {
      await expect(preview).toBeVisible();
      assert.equal(
        (await preview.innerText()).replace(/\s/g, ''),
        expected.subarray(0, inputs.clusterBytes).toString('hex'),
      );
      if (warning) await expect(panel.locator('.recovery-detail')).toContainText(warning);
    }
    await candidate.getByRole('button', { name: '导出' }).click();
    const label = isShort ? '导出失败' : warning ? '导出有警告' : '已导出候选字节';
    await expect(panel.getByText(label, { exact: true })).toBeVisible();
    const exports = (await call<Workspace>({ operation: 'workspace.get' })).tasks.filter(
      (task) => task.title === '导出恢复候选' && task.evidenceId === evidenceId,
    );
    assert.equal(exports.length, 1);
    const task: TaskRecord = exports[0];
    if (local && allocation) {
      const db = new DatabaseSync(join(run, 'workspace', 'workspace.sqlite'), { readOnly: true });
      try {
        const scan = (await call<Workspace>({ operation: 'workspace.get' })).tasks.find(
          (item) => item.title === '扫描 NTFS 删除文件' && item.evidenceId === evidenceId,
        );
        assert(scan?.finishedAt);
        for (const [journalTask, kind] of [
          [scan, 'recovery-scan'],
          [task, 'recovery-export'],
        ] as const) {
          const stored = db.prepare('SELECT record FROM task_runs WHERE id=?').get(journalTask.id);
          const record = JSON.parse(String(stored?.record));
          assert.equal(record.kind, kind);
          assert.equal(record.state, journalTask.state);
          assert.equal(record.finishedAt, journalTask.finishedAt);
        }
      } finally {
        db.close();
      }
    }
    const result = JSON.parse(task.result ?? 'null') as RecoveryExport;
    assert(result.reportPath);
    const [header, entry] = (await readFile(result.reportPath, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.equal(header.source, source);
    assert.equal(entry.candidate.node.id, `ntfs:part:0:${inputs.inode}`);
    assert.match(header.warning, /overwritten data/);
    if (allocation) {
      const check = variant === 'intact' || variant === 'overwritten';
      assert.deepEqual(
        entry.candidate.cluster_allocation,
        check
          ? {
              status: 'checked',
              checked_clusters: 2,
              allocated_clusters: variant === 'overwritten' ? 1 : 0,
              allocated_ranges:
                variant === 'overwritten' ? [{ start_lcn: inputs.lcn + 1, cluster_count: 1 }] : [],
              ranges_truncated: false,
            }
          : { status: 'unknown' },
      );
    }
    const outputPaths = (await readdir(output, { recursive: true })).map(String);
    let sameAsOriginal = null;
    if (isShort) {
      assert.equal(task.state, 'failed');
      assert.deepEqual([result.recovered, result.failed, result.bytesWritten], [0, 1, '0']);
      assert.match(entry.error, /UnexpectedEof.*truncated NTFS data run/);
      if (allocation) await expect(panel.getByText(/恢复诊断报告/)).toBeVisible();
      assert.equal('output' in entry || 'sha256' in entry, false);
      assert.equal(
        outputPaths.some((path) => path.endsWith('deleted-nonresident.bin')),
        false,
      );
      await expect(panel.getByText('已导出候选字节', { exact: true })).toHaveCount(0);
    } else {
      const data = await readFile(entry.output);
      assert.deepEqual(data, variant === 'overwritten' ? mixed : expected);
      assert.equal(entry.sha256, createHash('sha256').update(data).digest('hex'));
      assert.equal(entry.read_faults.read_faults_detected, false);
      sameAsOriginal = data.equals(expected);
      assert.equal(sameAsOriginal, variant !== 'overwritten');
      assert.equal(task.state, warning ? 'partial' : 'succeeded');
      if (warning) assert(result.warnings.some((item) => warning.test(item)));
      else assert.deepEqual(result.warnings, []);
    }
    assert.deepEqual(await readFile(source), before);
    await panel.screenshot({ path: join(run, variant + '.png') });
    rows.push({
      variant,
      label,
      taskState: task.state,
      exportedBytes: Number(result.bytesWritten),
      sameAsOriginal,
      reportHashMatchesOutput: !isShort,
      reportWarning: header.warning,
      allocation: entry.candidate.cluster_allocation,
      outcomeDetails: result.warnings,
      error: entry.error,
      reportPath: result.reportPath,
    });
  }
  assert.deepEqual(pageErrors, []);
  const receipt = {
    ...(local ? { localSourceTree: appRoot } : { trial: appRoot }),
    fixture: {
      inode: inputs.inode,
      firstCluster: inputs.lcn,
      reusedCluster: inputs.lcn + 1,
      clusterBytes: inputs.clusterBytes,
      logicalBytes: expected.length,
      physicallyAvailableInShortImage: inputs.availableBytes,
      expectedMissingBytes: expected.length - inputs.availableBytes,
      independentlyVerifiedWith: 'The Sleuth Kit (pytsk3), intact and overwritten variants',
    },
    originalBytesUnchanged: true,
    observations: rows,
    perFileOverwriteWarningAccepted: allocation,
  };
  await writeFile(join(run, 'verification.json'), JSON.stringify(receipt, null, 2) + '\n', {
    flag: 'wx',
  });
  console.log(JSON.stringify(receipt));
} catch (error) {
  console.error((await page.locator('.recovery-panel').allTextContents()).join('\n'));
  await page.screenshot({ path: join(run, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await desktop.close();
}
