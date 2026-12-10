import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, realpath, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import {
  wiDerivedAnalysis,
  wiOfflineAnalysisFile,
  wiOfflineBindingFile,
  wiOfflineBinding,
  type WiOfflineOwner,
  wiOfflineExportDirectory,
  wiOfflineExportNames,
  wiOfflineManifest,
  wiOfflineReceipt,
  wiMarksDocument,
  wiMarksMaxBytes,
  wiWorkerRelativePathSchema,
  type WiOfflineAction,
  type WiOfflineReceipt,
  type WiOfflineResult,
} from '@contracts';
import type { ReportOfflinePort } from '@domain/ports';
import { AppError, errorMessage, invariant } from '@domain/errors';
import { checkedWorkerDirectory, verifyWorkerFile } from './wininspect-worker-artifacts';
import { probeWinInspectWorker } from './wininspect-worker-probe';
import { readWinInspectArtifact } from './wininspect-installation';
import { checkWin32ReparsePoints } from './wininspect-worker-reparse';
import { parseLosslessJson } from '@domain/json';

const maxInput = 32 * 1024 * 1024;

function contains(root: string, target: string) {
  const rel = relative(root, target);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel));
}

function localPath(path: string) {
  const root = parse(path).root;
  const parts = path.slice(root.length).split(/[\\/]/).filter(Boolean);
  invariant(
    isAbsolute(path) &&
      (process.platform !== 'win32' ||
        (/^[a-z]:[\\/]$/i.test(root) &&
          parts.length > 0 &&
          parts.every((part) => wiWorkerRelativePathSchema.safeParse(part).success))),
    'UNSAFE_PATH',
    '请选择本地磁盘上已存在的普通目录；不接受设备路径、网络路径或备用数据流',
  );
  return { root, parts };
}

async function ordinaryDirectory(path: string) {
  const { root, parts } = localPath(path);
  let next = root;
  for (const part of parts) {
    next = join(next, part);
    const stat = await lstat(next).catch((error: unknown) => {
      throw new AppError('UNSAFE_PATH', '无法访问选定目录：' + errorMessage(error));
    });
    invariant(
      stat.isDirectory() && !stat.isSymbolicLink(),
      'WI_WORKER_PATH',
      '路径包含重解析点或非目录',
    );
  }
  if (process.platform === 'win32') await checkWin32ReparsePoints(root, parts);
  await checkedWorkerDirectory(next);
  return next;
}

function resolvedRoot(path: string) {
  return realpath(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return resolve(path);
    throw new AppError('UNSAFE_PATH', '无法核对受保护目录：' + errorMessage(error));
  });
}

export async function checkedSnapshotDestination(path: string, protectedRoots: readonly string[]) {
  const directory = await ordinaryDirectory(path);
  const final = join(directory, wiOfflineExportDirectory);
  const staging = final + '.tmp';
  for (const root of protectedRoots) {
    const real = await resolvedRoot(root);
    for (const protectedRoot of [resolve(root), real]) {
      invariant(
        !contains(protectedRoot, directory) &&
          !contains(final, protectedRoot) &&
          !contains(staging, protectedRoot),
        'EVIDENCE_WRITE',
        '重导出不能写入登记的证据源、工作区或桌面配置目录',
      );
    }
  }
  return directory;
}

type Peer = (args: string[], signal?: AbortSignal) => Promise<string>;

async function launch(repoRoot: string, args: string[], signal?: AbortSignal) {
  signal?.throwIfAborted();
  invariant(
    process.platform === 'win32' && process.arch === 'x64',
    'WI_OFFLINE_UNAVAILABLE',
    '离线 Worker 需要 Windows x64',
  );
  const artifact = await readWinInspectArtifact(repoRoot, 'offlineWorkerArtifact').catch(
    (error) => {
      if (error instanceof AppError && error.code === 'WI_WORKER_BUILD')
        throw new AppError('WI_OFFLINE_UNAVAILABLE', error.message);
      throw error;
    },
  );
  const result = await probeWinInspectWorker(artifact);
  invariant(
    result.descriptor?.capabilities.offlineSnapshot &&
      result.descriptor.worker.upstreamCommit === '525087c48a96967705936ed2de3c736385e69931',
    'WI_OFFLINE_UNAVAILABLE',
    result.state === 'available' ? '锁定的 Worker 不支持 WI W3' : result.detail,
  );
  invariant(
    !args.includes('--marks-file') || result.descriptor.capabilities.offlineSnapshot.caseMarks,
    'WI_MARKS_UNAVAILABLE',
    '当前锁定的 Worker 只支持纯原始快照导出。',
  );
  try {
    signal?.throwIfAborted();
    const stdout = await new Promise<Buffer>((resolve, reject) => {
      let result: Buffer | undefined;
      let failure: Error | null = null;
      const child = execFile(
        artifact.path,
        args,
        {
          shell: false,
          windowsHide: true,
          timeout: 120_000,
          maxBuffer: 65_536,
          encoding: 'buffer',
          signal,
        },
        (error, stdout, stderr) => {
          result = stdout;
          failure = error ? Object.assign(error, { stderr }) : null;
        },
      );
      child.once('close', () => (failure ? reject(failure) : resolve(result!)));
    });
    return new TextDecoder('utf-8', { fatal: true }).decode(stdout);
  } catch (error) {
    const failure = error as { stderr?: Buffer; code?: string | number };
    const stderr = failure.stderr?.toString('utf8').trim().slice(0, 1200);
    throw new AppError(
      'WI_OFFLINE_WORKER',
      '离线 Worker 执行失败：' + (stderr || String(failure.code ?? '超时或无法读取结果')),
    );
  }
}

export class WinInspectOfflineAdapter implements ReportOfflinePort {
  private readonly peer: Peer;

  constructor(
    repoRoot: string,
    private readonly dataRoot: string,
    private readonly evidenceRoots: () => readonly string[],
    private readonly desktopProfileRoot?: string,
    peer?: Peer,
  ) {
    this.peer = peer ?? ((args, signal) => launch(repoRoot, args, signal));
  }

  async run(
    raw: string,
    expectedSha256: string,
    action: WiOfflineAction,
    owner?: WiOfflineOwner,
    signal?: AbortSignal,
  ): Promise<WiOfflineResult> {
    const bytes = Buffer.from(raw, 'utf8');
    invariant(
      bytes.length > 0 && bytes.length <= maxInput,
      'REPORT_SIZE',
      '报告须为不超过 32 MiB 的 JSON 文件',
    );
    invariant(
      createHash('sha256').update(bytes).digest('hex') === expectedSha256,
      'SOURCE_CHANGED',
      '保存的快照与导入时的 SHA-256 不一致',
    );

    const dataRoot = await ordinaryDirectory(this.dataRoot);
    const roots = [...new Set(this.evidenceRoots())];
    const external =
      action.kind === 'export'
        ? await checkedSnapshotDestination(action.destination, [
            ...roots,
            dataRoot,
            ...(this.desktopProfileRoot ? [this.desktopProfileRoot] : []),
          ])
        : null;
    for (const root of roots) {
      const actual = await resolvedRoot(root);
      invariant(
        !contains(resolve(root), dataRoot) && !contains(actual, dataRoot),
        'EVIDENCE_WRITE',
        '工作区不得位于登记的证据源内',
      );
    }
    const run = await mkdtemp(join(dataRoot, 'wi-offline-'));
    const input = join(run, 'input.json');
    const marksPath = join(run, 'case-marks.json');
    let marksSha256: string | undefined;
    let retain = false;
    try {
      await writeFile(input, bytes, { flag: 'wx' });
      const args = [action.kind, '--input', input, '--out-dir', external ?? run];
      if (action.kind === 'analyze' && action.referenceTime)
        args.push('--reference-time', action.referenceTime);
      if (action.kind === 'export') {
        args.push('--format', action.format);
        if (action.caseMarks) {
          const marks = wiMarksDocument.safeParse(action.caseMarks);
          invariant(
            marks.success && marks.data.sourceReportSha256 === expectedSha256,
            'WI_MARKS_CORRUPT',
            '派生标注必须绑定此次导出的原始报告。',
          );
          const payload = Buffer.from(JSON.stringify(marks.data));
          invariant(payload.length <= wiMarksMaxBytes, 'WI_MARKS_SIZE', '标注副本超过 4 MiB。');
          await checkedWorkerDirectory(
            run,
            process.platform === 'win32' ? checkWin32ReparsePoints : undefined,
          );
          await writeFile(marksPath, payload, { flag: 'wx', mode: 0o600 });
          marksSha256 = createHash('sha256').update(payload).digest('hex');
          args.push('--marks-file', marksPath);
        }
      }
      const receipt = this.receipt(
        await this.peer(args, signal),
        expectedSha256,
        action,
        marksSha256,
      );
      signal?.throwIfAborted();
      const folder = external ? join(external, wiOfflineExportDirectory) : run;
      const check =
        process.platform === 'win32'
          ? async (root: string, files: readonly string[]) => {
              const path = localPath(root);
              await checkWin32ReparsePoints(path.root, [...path.parts, ...files]);
            }
          : undefined;
      const verifiedText = new Map<string, string>();
      for (const artifact of receipt.artifacts) {
        const needsText = action.kind === 'analyze' || artifact.relativePath === wiOfflineManifest;
        const content = await verifyWorkerFile(folder, artifact, needsText, check);
        if (content !== undefined) verifiedText.set(artifact.relativePath, content);
      }
      if (action.kind === 'export') {
        this.checkManifest(verifiedText.get(wiOfflineManifest)!, receipt);
        return {
          ...receipt,
          kind: 'export',
          outputDirectory: folder,
        } satisfies import('@contracts').OperationResultMap['acquisition.exportSnapshot'];
      }
      const analysis = wiDerivedAnalysis.safeParse(
        this.json(verifiedText.get(wiOfflineAnalysisFile)!),
      );
      invariant(
        analysis.success && analysis.data.sourceReportSha256 === expectedSha256,
        'WI_OFFLINE_PROTOCOL',
        '派生 JSON 字段、汇总计数或源报告 SHA-256 不匹配',
      );
      if (owner) {
        const binding = wiOfflineBinding.parse({
          ...owner,
          version: 1,
          sourceReportSha256: expectedSha256,
          artifactSha256: receipt.artifacts[0].sha256,
        });
        await checkedWorkerDirectory(folder, check);
        await writeFile(join(folder, wiOfflineBindingFile), JSON.stringify(binding) + '\n', {
          flag: 'wx',
          mode: 0o600,
        });
      }
      retain = true;
      return {
        ...receipt,
        kind: 'analyze',
        artifactPath: join(folder, wiOfflineAnalysisFile),
        analysis: analysis.data,
      } satisfies import('@contracts').OperationResultMap['acquisition.analyzeOffline'];
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('WI_OFFLINE_IO', errorMessage(error));
    } finally {
      await unlink(input).catch(() => {});
      if (marksSha256) await unlink(marksPath).catch(() => {});
      // Never recursively clean a user-selected location or a file we did not create.
      if (!retain && !external && signal?.aborted) await rm(run, { recursive: true, force: true });
      else if (!retain) await rmdir(run).catch(() => {});
    }
  }

  private json(raw: string) {
    try {
      return parseLosslessJson(raw, true);
    } catch {
      throw new AppError('WI_OFFLINE_PROTOCOL', '离线 Worker 返回了无效 JSON');
    }
  }

  private receipt(stdout: string, sha256: string, action: WiOfflineAction, marksSha256?: string) {
    const line = stdout.replace(/\r?\n$/, '');
    invariant(
      !/[\r\n]/.test(line) && Buffer.byteLength(line) <= 65_536,
      'WI_OFFLINE_PROTOCOL',
      '离线 Worker 应返回一行有界回执',
    );
    const receipt = wiOfflineReceipt.safeParse(this.json(line));
    invariant(
      receipt.success &&
        receipt.data.kind === action.kind &&
        receipt.data.sourceReportSha256 === sha256 &&
        receipt.data.marksSha256 === marksSha256,
      'WI_OFFLINE_PROTOCOL',
      '离线回执类型、版本或源报告 SHA-256 不匹配',
    );
    const expected =
      action.kind === 'analyze'
        ? [wiOfflineAnalysisFile]
        : wiOfflineExportNames(action.format, Boolean(marksSha256));
    const directory = action.kind === 'analyze' ? '.' : wiOfflineExportDirectory;
    const names = new Set(receipt.data.artifacts.map((row) => row.relativePath));
    invariant(
      receipt.data.directory === directory &&
        receipt.data.artifacts.length === expected.length &&
        expected.every((name) => names.has(name)),
      'WI_OFFLINE_PROTOCOL',
      '离线产物清单与请求格式不匹配',
    );
    return receipt.data;
  }

  private checkManifest(raw: string, receipt: WiOfflineReceipt) {
    const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/);
    const rows = receipt.artifacts.filter((file) => file.relativePath !== wiOfflineManifest);
    const expected = [
      receipt.marksSha256
        ? 'LovelyWinInspect 含本案标注的派生导出'
        : 'LovelyWinInspect 只读快照重导出',
      '源报告 SHA-256: ' + receipt.sourceReportSha256,
      ...(receipt.marksSha256 ? ['本案标注 SHA-256: ' + receipt.marksSha256] : []),
      '',
      '文件\t大小\tSHA256',
      ...rows.map(({ relativePath, sizeBytes, sha256 }) =>
        [relativePath, sizeBytes, sha256].join('\t'),
      ),
      '',
    ];
    invariant(
      lines.length === expected.length && lines.every((value, index) => value === expected[index]),
      'WI_OFFLINE_PROTOCOL',
      'SHA-256 清单与发布回执不一致',
    );
  }
}
