// Test-only process peer. It never collects host data.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { batch2Sources, batch2Stages } from './wininspect-batch2-sources.ts';
import { linkFileOrJunction } from './file-link.ts';

const [mode, command, ...args] = process.argv.slice(2);
const protocolVersion = '1.0.0';
const timestamp = '2026-11-26T01:02:03.123456789Z';
const foreignId = '11223344-1234-4567-8123-112233445566';
const stageLabels = {
  host: '主机信息',
  registry: '注册表痕迹',
  process: '进程信息',
  network: '网络连接',
  persistence: '持久化项',
  account: '账户信息',
  event_log: '系统日志',
  file: '文件痕迹',
  baseline: '基线核查',
  analysis: '研判还原',
};

if (command === '--describe') {
  const descriptor = {
    protocol: 'wininspect-worker-jsonl',
    protocolVersion: mode === 'version' ? '2.0.0' : protocolVersion,
    worker: {
      name: 'LovelyWinInspect',
      version: '0.1.1-synthetic',
      upstreamCommit: '525087c48a96967705936ed2de3c736385e69931',
      subsystem: 'console',
    },
    platform: mode === 'platform' ? 'linux' : 'win32',
    capabilities: {
      collect: mode !== 'no-collect',
      attachments: true,
      evtx: true,
      structuredProgress: true,
      diagnosticsSidecar: true,
      responseActions: mode === 'actions',
    },
    stages:
      mode === 'no-stages'
        ? []
        : Object.entries(stageLabels).map(([key, label]) => ({ key, label })),
  };
  if (mode === 'missing-field') delete descriptor.capabilities.collect;
  if (mode === 'unknown-capability') descriptor.capabilities.destroy = true;
  if (mode === 'timeout') setInterval(() => {}, 1000);
  else if (mode === 'oversize') process.stdout.write('x'.repeat(70000));
  else if (mode === 'bad-json') process.stdout.write('{bad json\n');
  else if (mode === 'multi') process.stdout.write(JSON.stringify(descriptor) + '\n{}\n');
  else if (mode === 'nonzero') process.exitCode = 4;
  else process.stdout.write(JSON.stringify(descriptor) + '\n');
} else {
  if (command !== 'collect') throw new Error('unexpected command');
  const get = (name) => args[args.indexOf(name) + 1];
  const runId = get('--run-id');
  const root = get('--run-dir');
  const attachments = args.includes('--attachments');
  const evtx = args.includes('--evtx');
  const frame = (seq, fields) => ({
    protocolVersion,
    runId,
    timestamp,
    seq,
    elapsedMs: '0',
    ...fields,
  });
  const ref = (relativePath, data) => ({
    relativePath,
    sizeBytes: String(data.length),
    sha256: createHash('sha256').update(data).digest('hex'),
  });
  const atomic = (path, data) => {
    writeFileSync(path + '.tmp', data, { flag: 'wx' });
    renameSync(path + '.tmp', path);
  };
  const linkArtifact = async (target, name, fallbackName) => {
    // The relative reference still resolves to the same valid bytes through the junction.
    const fallback = await linkFileOrJunction(target, join(root, name), async () => {
      symlinkSync(dirname(target), join(root, fallbackName), 'junction');
      return fallbackName + '/' + basename(target);
    });
    return fallback ?? name;
  };
  const emit = (pipe, bytes) =>
    new Promise((resolve, reject) =>
      pipe.write(bytes, (error) => (error ? reject(error) : resolve())),
    );
  const line = (event, crlf = false) => Buffer.from(JSON.stringify(event) + (crlf ? '\r\n' : '\n'));
  let report = readFileSync(process.env.WI_TEST_REPORT);
  if (mode === 'empty-file') report = Buffer.alloc(0);
  if (mode === 'half-file') report = Buffer.from('{"unfinished":');
  if (mode === 'invalid-file-utf8') report = Buffer.from([123, 34, 120, 34, 58, 34, 0xff, 34, 125]);
  if (mode === 'not-object') report = Buffer.from('[]');
  if (mode === 'bad-scanreport') report = Buffer.from('{"tool":"not-a-scanreport"}');
  if (mode === 'oversize-file') report = Buffer.alloc(32 * 1024 * 1024 + 1, 32);
  let reportName = 'collection.json';
  if (!['missing-file', 'nonzero-missing', 'failed'].includes(mode)) {
    if (mode === 'report-link')
      reportName = await linkArtifact(process.env.WI_TEST_REPORT, reportName, 'report-link');
    else atomic(join(root, reportName), report);
  }
  const status = (status, index) => ({
    stage: 'event_log',
    sourceId: 'synthetic-' + index,
    label: '合成通道 ' + index,
    status,
    recordCount: status === 'empty' ? '0' : '18446744073709551615',
    ...(status === 'access-denied' ? { code: 'E_ACCESS', detail: '拒绝读取' } : {}),
    ...(status === 'truncated' ? { truncated: true } : {}),
    ...(mode === 'diag-truncated-only' && index === 0
      ? { truncated: true, code: '1460', detail: '合成查询达到时间上限' }
      : {}),
  });
  const statuses = [
    'ok',
    'empty',
    ...(mode === 'diagnostic-partial'
      ? ['access-denied', 'channel-missing', 'truncated', 'parse-failed', 'unsupported', 'error']
      : []),
  ];
  const scaled = mode === 'diag-batch2-scale';
  const sources = scaled ? batch2Sources() : statuses.map(status);
  const diagnosticsJson = JSON.stringify({
    protocolVersion,
    runId: mode === 'diag-run-id' ? foreignId : runId,
    generatedAt: timestamp,
    sources,
  });
  const diagnostics = Buffer.from(
    scaled
      ? diagnosticsJson.replaceAll('"18446744073709551615"', '18446744073709551615')
      : diagnosticsJson,
  );
  let diagnosticsName = 'diagnostics.json';
  if (mode === 'diag-link') {
    const actual = join(root, 'actual-diagnostics');
    mkdirSync(actual);
    const target = join(actual, diagnosticsName);
    atomic(target, diagnostics);
    diagnosticsName = await linkArtifact(target, diagnosticsName, 'diagnostics-link');
  } else atomic(join(root, diagnosticsName), diagnostics);
  const terminal = frame(scaled ? batch2Stages.length + 2 : 3, {
    kind: 'terminal',
    outcome:
      mode === 'partial' || scaled
        ? 'partial'
        : ['failed', 'nonzero-missing'].includes(mode) || mode.startsWith('failed-with-report')
          ? 'failed'
          : mode === 'worker-cancelled'
            ? 'cancelled'
            : 'complete',
    report: ref(reportName, report),
    diagnostics: ref(diagnosticsName, diagnostics),
  });
  if (['missing-ref', 'nonzero-missing', 'failed'].includes(mode)) delete terminal.report;
  if (mode === 'nonzero-missing') terminal.errorCode = 'SYNTHETIC_EXIT';
  if (mode.startsWith('failed-with-report')) terminal.errorMessage = '合成采集失败';
  if (mode === 'partial')
    Object.assign(terminal, { errorCode: 'SYNTHETIC_PARTIAL', errorMessage: '合成部分完成' });
  if (mode === 'size' || mode === 'nonzero-size')
    terminal.report.sizeBytes = String(report.length + 1);
  if (mode === 'hash') terminal.report.sha256 = '0'.repeat(64);
  if (mode === 'diag-hash') terminal.diagnostics.sha256 = '0'.repeat(64);
  if (mode === 'escape' || mode === 'absolute') {
    atomic(join(dirname(root), 'escape.json'), report);
    terminal.report.relativePath =
      mode === 'escape' ? '../escape.json' : join(dirname(root), 'escape.json');
  }
  if (mode === 'parent-link') {
    mkdirSync(join(root, 'real'));
    atomic(join(root, 'real', 'collection.json'), report);
    symlinkSync(join(root, 'real'), join(root, 'link'), 'junction');
    terminal.report.relativePath = 'link/collection.json';
  }
  if (attachments || mode === 'unsolicited-bundle') {
    mkdirSync(join(root, 'bundle'));
    atomic(join(root, 'bundle', 'report.json'), report);
    terminal.bundle = { relativePath: 'bundle' };
  }
  if (mode === 'bundle-link') {
    symlinkSync(join(root, 'bundle'), join(root, 'bundle-link'), 'junction');
    terminal.bundle.relativePath = 'bundle-link';
  }
  if (mode.startsWith('win32-junction-')) {
    const which = mode.slice('win32-junction-'.length);
    const prefix = '普通 子目录';
    const link = prefix + '/目录 接合点';
    mkdirSync(join(root, prefix));
    if (which === 'bundle') {
      symlinkSync(join(root, 'bundle'), join(root, link), 'junction');
      terminal.bundle.relativePath = link;
    } else {
      const actual = join(root, 'actual-artifacts');
      mkdirSync(actual);
      const ref = which === 'report' ? terminal.report : terminal.diagnostics;
      renameSync(join(root, ref.relativePath), join(actual, ref.relativePath));
      symlinkSync(actual, join(root, link), 'junction');
      ref.relativePath = link + '/' + ref.relativePath;
    }
  }
  if (mode === 'crash') process.kill(process.pid, 'SIGTERM');
  else if (mode === 'no-terminal-nonzero') process.exitCode = 9;
  else {
    const stage = frame(2, {
      kind: 'stage',
      stage: mode === 'diag-truncated-only' ? 'event_log' : 'host',
      status: mode === 'diag-truncated-only' ? 'partial' : 'done',
      summary: '中文取证',
      counts: { records: '18446744073709551615' },
      ...(mode === 'diag-truncated-only' ? { sourceIssues: '1' } : {}),
    });
    if (mode === 'version') stage.protocolVersion = '2.0.0';
    if (mode === 'run-id') stage.runId = foreignId;
    if (mode === 'seq-gap') stage.seq = 3;
    if (mode === 'seq-repeat') stage.seq = 1;
    if (mode === 'seq-back') terminal.seq = 1;
    const begin = line(
      frame(1, {
        kind: 'started',
        days: Number(get('--days')) + Number(mode === 'context'),
        attachments,
        evtx,
        elevated: null,
      }),
    );
    const stageLine = scaled
      ? Buffer.concat(
          batch2Stages.map((key, index) => {
            const issueCount = sources.filter(
              (row) =>
                row.stage === key && (row.truncated || !['ok', 'empty'].includes(row.status)),
            ).length;
            return line(
              frame(index + 2, {
                kind: 'stage',
                stage: key,
                status: 'partial',
                summary: '中文取证',
                sourceIssues: String(issueCount),
              }),
              true,
            );
          }),
        )
      : line(stage, true);
    const final = line(terminal);
    if (mode === 'wait') {
      const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], {
        stdio: 'ignore',
      });
      const childClosed = new Promise((resolve) => child.once('close', resolve));
      process.once('message', async (message) => {
        if (message !== 'stop-synthetic-tree') return;
        child.kill();
        await childClosed;
        writeFileSync(join(root, 'tree-closed'), String(child.pid));
        process.disconnect();
      });
      writeFileSync(join(root, 'child-pid'), String(child.pid));
      await emit(process.stdout, Buffer.concat([begin, stageLine, final]));
    } else {
      const stderr = Buffer.from('stderr：诊断\r\n\u0000\n'.repeat(18000));
      await Promise.all([
        emit(process.stderr, stderr),
        (async () => {
          const split = stageLine.indexOf(Buffer.from('中')) + 1;
          await emit(process.stdout, Buffer.concat([begin, stageLine.subarray(0, split)]));
          await delay(18);
          if (mode === 'bad-json')
            await emit(
              process.stdout,
              Buffer.concat([stageLine.subarray(split), Buffer.from('{broken\n')]),
            );
          else if (mode === 'invalid-frame-utf8')
            await emit(
              process.stdout,
              Buffer.concat([Buffer.from([0xff]), stageLine.subarray(split)]),
            );
          else if (mode === 'oversize-line')
            await emit(process.stdout, Buffer.alloc(1024 * 1024 + 1, 65));
          else {
            await emit(process.stdout, stageLine.subarray(split));
            if (mode === 'half-line') await emit(process.stdout, final.subarray(0, -1));
            else if (mode !== 'no-terminal') await emit(process.stdout, final);
            if (mode === 'terminal-repeat') await emit(process.stdout, final);
            if (mode === 'after-terminal') await emit(process.stdout, line({ ...stage, seq: 4 }));
          }
        })(),
      ]);
      if (
        ['nonzero', 'nonzero-missing', 'nonzero-size', 'failed-with-report-nonzero'].includes(mode)
      )
        process.exitCode = 7;
    }
  }
}
