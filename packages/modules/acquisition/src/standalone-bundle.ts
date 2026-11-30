import {
  standaloneCollectorReceiptName,
  standaloneCollectorReceiptSchema,
  wiWorkerDiagnosticsSchema,
  wiWorkerEventSchema,
  wiWorkerSourceHasIssue,
  type StandaloneCollectorReceipt,
  type WiWorkerTerminal,
} from '@contracts';
import { invariant } from '@domain/errors';
import { parseLosslessJson } from '@domain/json';
import { bundlePath, parseBundleManifest, type ManifestEntry } from './manifest';

export type CopiedArtifact = { destination: string; sha256: string; bytes: string };

const manifest = 'manifest_sha256.txt';
const nativeManifest = 'worker-manifest_sha256.txt';
const warnings = 'export_warnings.json';
const required = [
  manifest,
  'report.json',
  'diagnostics.json',
  'stdout.log',
  'stderr.log',
  warnings,
];

export function parseStandaloneReceipt(raw: string) {
  const parsed = standaloneCollectorReceiptSchema.safeParse(parseLosslessJson(raw, true));
  invariant(parsed.success, 'COLLECTOR_RECEIPT', '独立采集回执结构或终态异常');
  return parsed.data;
}

function transcript(raw: string, receipt: StandaloneCollectorReceipt) {
  invariant(raw.endsWith('\n'), 'COLLECTOR_WIRE', 'Worker 标准输出末帧不完整');
  const lines = raw.slice(0, -1).split('\n');
  let terminal: WiWorkerTerminal | undefined;
  for (const [index, line] of lines.entries()) {
    const wire = line.replace(/\r$/, '');
    invariant(
      !terminal && !wire.includes('\r') && new TextEncoder().encode(wire).length <= 1024 * 1024,
      'COLLECTOR_WIRE',
      'Worker 标准输出含非法帧或终态后仍有输出',
    );
    const e = wiWorkerEventSchema.safeParse(parseLosslessJson(wire, true));
    invariant(
      e.success &&
        e.data.runId === receipt.runId &&
        e.data.seq === index + 1 &&
        (e.data.kind === 'started') === (index === 0),
      'COLLECTOR_WIRE',
      'Worker 标准输出的运行 ID、序号或帧结构不匹配',
    );
    if (e.data.kind === 'started') {
      invariant(
        e.data.days === receipt.options.days &&
          e.data.attachments === receipt.options.attachments &&
          e.data.evtx === receipt.options.evtx,
        'COLLECTOR_WIRE',
        'Worker 参数与回执不匹配',
      );
    }
    if (e.data.kind === 'terminal') terminal = e.data;
  }
  invariant(
    terminal &&
      terminal.outcome === receipt.workerOutcome &&
      (!terminal.bundle || receipt.options.attachments),
    'COLLECTOR_WIRE',
    'Worker 终态与回执不匹配',
  );
  return terminal;
}

export async function verifyStandaloneBundle(
  receipt: StandaloneCollectorReceipt,
  list: Map<string, ManifestEntry>,
  copied: Map<string, CopiedArtifact>,
  read: (destination: string) => Promise<string>,
  exportWarnings: string[] | null,
) {
  const refs = new Map<string, (typeof receipt.artifacts)[number]>();
  for (const entry of receipt.artifacts) {
    const path = bundlePath(entry.relativePath);
    const key = path.toLowerCase();
    invariant(
      !refs.has(key) && key !== standaloneCollectorReceiptName && path === entry.relativePath,
      'COLLECTOR_RECEIPT',
      '采集回执包含重复、保留或非规范路径',
    );
    refs.set(key, entry);
    const actual = copied.get(key);
    invariant(
      actual?.sha256 === entry.sha256 && actual.bytes === entry.sizeBytes,
      'COLLECTOR_DIGEST',
      '回执产物大小或 SHA-256 不匹配：' + path,
    );
    if (key !== manifest) {
      const expected = list.get(key);
      invariant(
        expected &&
          !expected.error &&
          expected.path === path &&
          expected.size === entry.sizeBytes &&
          expected.sha256 === entry.sha256,
        'COLLECTOR_DIGEST',
        '回执与清单不一致：' + path,
      );
    }
  }
  invariant(
    !list.has(manifest) &&
      !list.has(standaloneCollectorReceiptName) &&
      refs.size === list.size + 1 &&
      refs.size + 1 === copied.size &&
      required.every((name) => refs.get(name)?.relativePath === name),
    'COLLECTOR_RECEIPT',
    '回执、清单和实际目录不一致或缺少必须的产物',
  );
  const text = (name: string) => read(copied.get(name)!.destination);
  const terminal = transcript(await text('stdout.log'), receipt);
  for (const [path, ref] of [
    ['report.json', terminal.report],
    ['diagnostics.json', terminal.diagnostics],
  ] as const) {
    invariant(
      ref &&
        ref.relativePath.startsWith('worker-output/') &&
        ref.sha256 === refs.get(path)?.sha256 &&
        ref.sizeBytes === refs.get(path)?.sizeBytes,
      'COLLECTOR_DIGEST',
      '包内文件与 Worker 权威摘要不一致：' + path,
    );
  }
  invariant(
    terminal.report?.relativePath !== terminal.diagnostics?.relativePath,
    'COLLECTOR_DIGEST',
    'Worker 报告与诊断引用冲突',
  );
  if (terminal.bundle) {
    invariant(
      terminal.bundle.relativePath === 'worker-output/bundle' && refs.has(nativeManifest),
      'COLLECTOR_DIGEST',
      '缺少原生附件包清单或原生位置无效',
    );
    const native = parseBundleManifest(await text(nativeManifest));
    const extras = new Set([
      manifest,
      nativeManifest,
      'stdout.log',
      'stderr.log',
      'diagnostics.json',
    ]);
    invariant(
      !native.issues.length &&
        refs.size === native.entries.length + extras.size &&
        native.entries.some((e) => e.path === 'report.json') &&
        native.entries.some((e) => e.path === warnings),
      'COLLECTOR_DIGEST',
      '原生附件清单不完整',
    );
    for (const entry of native.entries) {
      const ref = refs.get(entry.key!);
      invariant(
        !extras.has(entry.key!) &&
          ref?.relativePath === entry.path &&
          ref?.sha256 === entry.sha256 &&
          ref?.sizeBytes === entry.size,
        'COLLECTOR_DIGEST',
        '原生附件清单不一致：' + entry.path,
      );
    }
  } else invariant(refs.size === required.length, 'COLLECTOR_DIGEST', '未发布附件包却包含额外产物');
  const diagnostic = wiWorkerDiagnosticsSchema.safeParse(
    parseLosslessJson(await text('diagnostics.json'), true),
  );
  invariant(
    diagnostic.success && diagnostic.data.runId === receipt.runId,
    'COLLECTOR_DIAGNOSTICS',
    '逐源诊断结构或运行 ID 不匹配',
  );
  const raw = await text('report.json');
  const report = parseLosslessJson(raw.replace(/^\uFEFF/, '')) as {
    host?: { hostname?: string };
    started?: string;
    finished?: string;
    lookback_days?: number;
    errors?: unknown[];
    log_gaps?: unknown[];
  } | null;
  invariant(
    report?.host?.hostname === receipt.host.hostname &&
      report.started === receipt.startedAt &&
      report.finished === receipt.finishedAt &&
      report.lookback_days === receipt.options.days,
    'COLLECTOR_REPORT',
    '报告的主机、采集时间或回溯窗口与回执不一致',
  );
  invariant(exportWarnings !== null, 'COLLECTOR_REPORT', '缺少有效的导出警告文件');
  invariant(
    receipt.outcome === 'partial' ||
      (!terminal.errorCode &&
        !terminal.errorMessage &&
        (!receipt.options.attachments || terminal.bundle) &&
        !diagnostic.data.sources.some(wiWorkerSourceHasIssue) &&
        !exportWarnings.length &&
        !report.errors?.length &&
        !report.log_gaps?.length),
    'COLLECTOR_RECEIPT',
    '回执将受限采集标成了成功',
  );
  return { raw, diagnostics: diagnostic.data };
}
