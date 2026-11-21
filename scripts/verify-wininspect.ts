/** Explicit opt-in live acceptance. Raw host data is written only under the private .work run. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, open, readFile, writeFile, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { hostname } from 'node:os';
import { parseLosslessJson } from '@domain/json';
import { createApplication } from '@application';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const executable = resolve('third-party/LovelyWinInspect/target/release/LovelyWinInspect.exe');
await mkdir(resolve('.work'), { recursive: true });
const privateRoot = await mkdtemp(resolve(`.work/wininspect-${version}-`));
const runs: any[] = [];
const sha = async (path: string) => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
};
async function run(label: string, args: string[]) {
  const stdoutPath = join(privateRoot, `${label}.stdout.log`),
    stderrPath = join(privateRoot, `${label}.stderr.log`);
  const out = await open(stdoutPath, 'wx'),
    err = await open(stderrPath, 'wx');
  const startedAt = new Date().toISOString();
  try {
    const child = spawn(executable, args, {
      cwd: privateRoot,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', out.fd, err.fd],
    });
    const end = await new Promise<{ exitCode: number | null; signal: string | null }>(
      (resolve, reject) => {
        child.once('error', reject);
        child.once('close', (exitCode, signal) => resolve({ exitCode, signal }));
      },
    );
    const result = {
      label,
      args,
      startedAt,
      finishedAt: new Date().toISOString(),
      ...end,
      stdoutPath,
      stderrPath,
    };
    runs.push(result);
    return result;
  } finally {
    await out.close();
    await err.close();
  }
}
try {
  const toolSha256 = await sha(executable);
  const help = await run('help', ['--help']);
  assert.equal(help.exitCode, 0, 'Release help exit');
  const helpText = await readFile(help.stdoutPath, 'utf8');
  assert(helpText.includes('--json') && helpText.includes('--days'), 'Release help output capture');
  const toolVersion = await run('version', ['--version']);
  assert.equal(toolVersion.exitCode, 0, 'Release version exit');
  assert.equal((await readFile(toolVersion.stdoutPath, 'utf8')).trim(), 'LovelyWinInspect 0.1.1');
  const reportPath = join(privateRoot, 'report.json');
  const collect = await run('collect', ['--json', reportPath, '--days', '1']);
  assert.equal(collect.exitCode, 0, 'native collection exit');
  const bytes = await readFile(reportPath);
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const report = parseLosslessJson(raw) as any;
  assert.equal(report.tool, 'LovelyWinInspect 0.1.1');
  assert.equal(report.lookback_days, 1);
  assert.equal(
    report.host.hostname.toLowerCase(),
    hostname().toLowerCase(),
    'current host identity',
  );
  assert(report.started && report.finished);
  assert(
    Number.isFinite(Date.parse(report.started)) &&
      Date.parse(report.started) <= Date.parse(report.finished),
  );
  const stageNames = [
    'Host',
    'Registry',
    'Process',
    'Network',
    'Persistence',
    'Account',
    'EventLog',
    'File',
    'Baseline',
    'Analysis',
  ];
  assert.deepEqual(
    report.stages.map((s: any) => s.stage),
    stageNames,
  );
  assert(
    report.stages.every(
      (s: any) => s.status === 'Done' && Number.isSafeInteger(s.elapsed_ms) && s.elapsed_ms >= 0,
    ),
  );
  const collections = [
    'processes',
    'connections',
    'dns_cache',
    'neighbors',
    'persistence',
    'accounts',
    'group_members',
    'sessions',
    'events',
    'files',
    'registry',
    'baseline',
    'findings',
    'timeline',
    'stages',
    'errors',
    'log_gaps',
    'marks',
  ];
  for (const name of collections) assert(Array.isArray(report[name]), `report collection ${name}`);
  const reportSha256 = createHash('sha256').update(bytes).digest('hex');
  let importState: any = { state: 'blocked-size-limit', limitBytes: 32 * 1024 ** 2 };
  if (bytes.length <= 32 * 1024 ** 2) {
    let app = await createApplication({
      dataRoot: join(privateRoot, 'workspace'),
      repoRoot: resolve('.'),
    });
    let caseId = '',
      reportId = '';
    const invoke = async (operation: string, args: any = {}): Promise<any> => {
      const response = await app.invoke({ operation, ...args } as any);
      assert(response.ok, 'application report operation');
      return response.data;
    };
    try {
      const c = await invoke('cases.create', { name: 'Private collector acceptance' });
      caseId = c.id;
      const imported = await invoke('acquisition.import', { caseId, path: reportPath });
      reportId = imported.id;
      assert.equal(imported.sha256, reportSha256);
      assert.equal(imported.processCount, report.processes.length);
      assert.equal(imported.findingCount, report.findings.length);
      assert.equal(imported.errorCount, report.errors.length);
      assert.equal(imported.logGaps, report.log_gaps.length);
      assert.equal(imported.started, report.started);
      assert.equal(imported.finished, report.finished);
      const other = await invoke('cases.create', { name: 'Private isolation acceptance' });
      const rejected = await app.invoke({
        operation: 'acquisition.get',
        caseId: other.id,
        reportId,
      });
      assert(!rejected.ok && rejected.error.code === 'REPORT_NOT_FOUND');
      await app.close();
      app = await createApplication({
        dataRoot: join(privateRoot, 'workspace'),
        repoRoot: resolve('.'),
      });
      const reopened = await invoke('acquisition.get', { caseId, reportId });
      assert.deepEqual(reopened.report, report);
      assert.equal(reopened.record.sha256, reportSha256);
      importState = {
        state: 'passed',
        sha256Match: true,
        countsMatch: true,
        originalTimesRetained: true,
        unknownFieldsRetained: true,
        caseIsolation: true,
        restart: true,
      };
    } finally {
      await app.close();
    }
  }
  // Separate real CLI run: an existing directory cannot be the JSON output file.
  const invalidTarget = join(privateRoot, 'directory-output-target');
  await mkdir(invalidTarget);
  const writeFailure = await run('write-failure', ['--json', invalidTarget, '--days', '1']);
  assert.notEqual(
    writeFailure.exitCode,
    0,
    'write failure must not report successful process exit',
  );
  assert.equal(writeFailure.signal, null);
  assert((await stat(invalidTarget)).isDirectory());
  assert(
    !(await readFile(writeFailure.stdoutPath, 'utf8')).includes('已写入'),
    'failed output must not announce success',
  );
  assert(
    (await readFile(writeFailure.stderrPath, 'utf8')).includes('写入失败'),
    'write failure diagnostic',
  );
  assert.equal(await sha(executable), toolSha256, 'executable changed during live acceptance');
  const summary = {
    passed: true,
    version,
    privateRunId: basename(privateRoot),
    tool: {
      name: 'LovelyWinInspect',
      version: '0.1.1',
      sha256: toolSha256,
      profile: 'release, uncompressed',
    },
    lookbackDays: 1,
    currentHostMatched: true,
    isAdmin: report.host.is_admin,
    reportBytes: bytes.length,
    reportSha256,
    stages: report.stages.map((s: any) => ({
      stage: s.stage,
      status: s.status,
      elapsedMs: s.elapsed_ms,
    })),
    collectionCounts: Object.fromEntries(collections.map((name) => [name, report[name].length])),
    reportedErrors: report.errors.length,
    reportedLogGaps: report.log_gaps.length,
    nullableSections: report.shadow_copies === null ? ['shadow_copies'] : [],
    coverage: report.errors.length || report.log_gaps.length ? 'reported-gaps' : 'no-reported-gaps',
    coverageNote: 'Stage Done and zero reported gaps do not prove complete host coverage',
    import: importState,
    exitCodes: {
      help: help.exitCode,
      version: toolVersion.exitCode,
      collect: collect.exitCode,
      writeFailure: writeFailure.exitCode,
    },
    scope:
      'Current host, current privileges, ten fixed stages; no disposition, configuration changes, GUI auto-scan or package export',
  };
  await writeFile(
    join(privateRoot, 'PRIVATE_RUN.json'),
    JSON.stringify(
      { privateRoot, executable, toolSha256, reportPath, reportSha256, runs, summary },
      null,
      2,
    ),
  );
  await writeFile(`artifacts/wininspect-${version}-live.json`, JSON.stringify(summary, null, 2));
  console.log(
    JSON.stringify({
      passed: true,
      privateRoot,
      reportBytes: bytes.length,
      reportedErrors: report.errors.length,
      reportedLogGaps: report.log_gaps.length,
      import: importState.state,
    }),
  );
} catch (error) {
  await writeFile(join(privateRoot, 'validation-failure.txt'), String(error));
  await writeFile(
    join(privateRoot, 'PRIVATE_FAILED_RUN.json'),
    JSON.stringify({ privateRoot, executable, runs }, null, 2),
  );
  console.error(`Live acceptance failed; diagnostic retained in ${privateRoot}`);
  process.exitCode = 1;
}
