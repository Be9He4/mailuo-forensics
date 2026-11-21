/** Explicitly authorized current-host native directory export; all original data stays private. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, copyFile, readFile, writeFile, open, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createApplication } from '@application';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  root = await mkdtemp(resolve('.work', `bundle-live-${version}-`));
const executable = resolve('third-party/LovelyWinInspect/target/release/LovelyWinInspect.exe');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
let app: Awaited<ReturnType<typeof createApplication>> | undefined;
try {
  const bin = join(root, 'collector');
  await mkdir(bin);
  const copied = join(bin, 'LovelyWinInspect.exe');
  await copyFile(executable, copied);
  const toolSha = sha(await readFile(executable));
  assert.equal(sha(await readFile(copied)), toolSha);
  const stdoutPath = join(root, 'collect.stdout.log'),
    stderrPath = join(root, 'collect.stderr.log'),
    reportPath = join(root, 'collection.json');
  const startedAt = new Date().toISOString(),
    args = ['--json', reportPath, '--days', '1', '--export'];
  const out = await open(stdoutPath, 'wx'),
    err = await open(stderrPath, 'wx');
  let exitCode: number | null;
  try {
    const child = spawn(copied, args, {
      cwd: root,
      windowsHide: true,
      stdio: ['ignore', out.fd, err.fd],
    });
    exitCode = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => resolve(code));
    });
  } finally {
    await out.close();
    await err.close();
  }
  const finishedAt = new Date().toISOString();
  assert.equal(exitCode, 0, 'native export exit');
  assert.equal(sha(await readFile(copied)), toolSha);
  const exportRoot = join(bin, 'LovelyWinInspect_Reports'),
    dirs = await readdir(exportRoot, { withFileTypes: true });
  assert.equal(dirs.length, 1);
  assert(dirs[0].isDirectory());
  const packagePath = join(exportRoot, dirs[0].name);
  const reportBytes = await readFile(join(packagePath, 'report.json')),
    report = JSON.parse(reportBytes.toString('utf8'));
  assert.equal(report.lookback_days, 1);
  const warnings = JSON.parse(await readFile(join(packagePath, 'export_warnings.json'), 'utf8'));
  assert(Array.isArray(warnings.warnings));
  const dataRoot = join(root, 'workspace');
  app = await createApplication({ dataRoot, repoRoot: resolve('.') });
  async function call(r: any): Promise<any> {
    const v = await app!.invoke(r);
    assert(v.ok, 'private bundle request');
    return v.data;
  }
  const caseId = (await call({ operation: 'cases.create', name: '原生附件私有验收' })).id;
  const task = await call({ operation: 'acquisition.importBundle', caseId, path: packagePath });
  let bundle: any;
  for (let n = 0; n < 2400; n++) {
    bundle = await call({ operation: 'acquisition.bundle', caseId, bundleId: task.bundleId });
    if (bundle.record.state !== 'running') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert(['complete', 'partial'].includes(bundle.record.state));
  assert(bundle.record.reportId);
  assert.deepEqual(bundle.record.exportWarnings, warnings.warnings);
  const rows = [];
  for (let page = 0; ; page++) {
    const p = await call({
      operation: 'acquisition.attachments',
      caseId,
      bundleId: task.bundleId,
      page,
      pageSize: 100,
    });
    rows.push(...p.items);
    if (rows.length >= p.total) break;
  }
  assert(rows.length > 0);
  assert(
    rows.every((i) => ['verified', 'control'].includes(i.status)),
    'all present files must match native manifest',
  );
  for (const row of rows) {
    const original = await readFile(join(packagePath, ...row.relativePath.split('/'))),
      output = await readFile(row.destination);
    assert.equal(sha(original), row.actualSha256);
    assert.deepEqual(output, original);
  }
  assert.equal(
    (await call({ operation: 'acquisition.raw', caseId, reportId: bundle.record.reportId })).raw,
    reportBytes.toString('utf8'),
  );
  const summary = await call({
    operation: 'acquisition.summary',
    caseId,
    reportId: bundle.record.reportId,
  });
  assert.equal(summary.reportedErrors, report.errors.length);
  assert.equal(summary.reportedLogGaps, report.log_gaps.length);
  await app.close();
  app = undefined;
  const repository = new SqliteWorkspaceRepository(dataRoot);
  repository.saveCollectionRun({
    id: task.bundleId,
    caseId,
    origin: 'local',
    executableSha256: toolSha,
    args,
    startedAt,
    finishedAt,
    exitCode,
    stdoutPath,
    stderrPath,
  });
  repository.close();
  app = await createApplication({ dataRoot, repoRoot: resolve('.') });
  assert.equal(
    (await call({ operation: 'acquisition.bundle', caseId, bundleId: task.bundleId })).run
      .executableSha256,
    toolSha,
  );
  await writeFile(
    join(root, 'PRIVATE_RUN.json'),
    JSON.stringify(
      { caseId, bundleId: task.bundleId, packagePath, reportId: bundle.record.reportId, toolSha },
      null,
      2,
    ),
  );
  await writeFile(
    `artifacts/bundle-${version}-live.json`,
    JSON.stringify(
      {
        passed: true,
        executed: true,
        privateRunId: root.split(/[\\/]/).at(-1),
        toolSha256: toolSha,
        exitCode,
        lookbackDays: 1,
        evtx: false,
        reportSha256: sha(reportBytes),
        files: rows.length,
        exportWarnings: warnings.warnings.length,
        reportedErrors: report.errors.length,
        reportedLogGaps: report.log_gaps.length,
        fullCoverageAccepted: false,
        state: bundle.record.state,
        checks: [
          'copied collector hash before/after matches release',
          'actual current-host one-day native export inside owned run directory',
          'warning file and every native manifest entry verified',
          'all imported copies compared to originals, exact JSON and gaps retained',
          'recorded actual runtime provenance, restart retained',
        ],
      },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({ passed: true, files: rows.length, privateRunId: root.split(/[\\/]/).at(-1) }),
  );
} catch (e) {
  await writeFile(
    join(root, 'validation-failure.txt'),
    String(e) + '\n' + (e instanceof Error ? e.stack : ''),
  );
  console.error('Live bundle validation failed; diagnostics retained in private run directory');
  process.exitCode = 1;
} finally {
  await app?.close();
}
