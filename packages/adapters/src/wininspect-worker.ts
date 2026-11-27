import {
  spawn,
  execFile,
  type ChildProcess,
  type ExecFileOptions,
  type SpawnOptions,
} from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import {
  wiWorkerCollectArgs,
  wiWorkerOptionsSchema,
  wiWorkerProtocolVersion,
  wiWorkerRunIdSchema,
  wiWorkerStageLabels,
  type CollectionJob,
  type EvidenceRecord,
  type WiWorkerEvent,
} from '@contracts';
import type { CollectorPort } from '@domain/ports';
import { AppError, errorMessage, invariant } from '@domain/errors';
import { checkedOutputPath } from './output-path';
import { WinInspectWorkerStream } from './wininspect-worker-stream';
import { checkWin32ReparsePoints } from './wininspect-worker-reparse';
import {
  checkedWorkerDirectory,
  readWorkerDiagnostics,
  readWorkerReport,
  resolveWorkerBundle,
  sameWorkerFile,
  workerReadFlags,
  type CheckReparsePoints,
} from './wininspect-worker-artifacts';
import {
  verifyWinInspectWorkerArtifact,
  type WinInspectWorkerArtifact,
} from './wininspect-worker-probe';

export { probeWinInspectWorker, type WinInspectWorkerArtifact } from './wininspect-worker-probe';

const executeFile = promisify(execFile);
function workerExited(child: ChildProcess) {
  return child.exitCode !== null || child.signalCode !== null;
}

export async function stopWindowsWorker(
  child: ChildProcess,
  taskkill: (
    exe: string,
    args: string[],
    options: ExecFileOptions,
  ) => Promise<unknown> = executeFile,
  root = process.env.SystemRoot,
) {
  invariant(root && isAbsolute(root), 'WI_WORKER_STOP', '缺少 Windows 系统目录');
  try {
    await taskkill(
      join(root, 'System32', 'taskkill.exe'),
      ['/PID', String(child.pid), '/T', '/F'],
      {
        windowsHide: true,
        shell: false,
        timeout: 15000,
      },
    );
  } catch (e) {
    // The PID can disappear between requesting a stop and taskkill opening it.
    if (
      !(typeof e === 'object' && e !== null && 'code' in e && e.code === 128 && workerExited(child))
    )
      throw e;
  }
}

type WorkerProcessOptions = {
  launch?: (exe: string, args: string[], options: SpawnOptions) => ChildProcess;
  stopProcess?: (child: ChildProcess) => Promise<void>;
  platform?: string;
  checkReparsePoints?: CheckReparsePoints;
};

export class WinInspectWorker implements CollectorPort {
  constructor(
    private dataRoot: string,
    private artifact: WinInspectWorkerArtifact,
    private sources: () => EvidenceRecord[],
    private options: WorkerProcessOptions = {},
  ) {}

  async execute(job: CollectionJob, signal: AbortSignal, publish: (job: CollectionJob) => void) {
    const worker: NonNullable<CollectionJob['worker']> = {
      protocolVersion: wiWorkerProtocolVersion,
    };
    job.worker = worker;
    try {
      signal.throwIfAborted();
      invariant(
        (this.options.platform ?? process.platform) === 'win32',
        'WI_WORKER_PLATFORM',
        '现场采集需要 Windows',
      );
      invariant(
        wiWorkerRunIdSchema.safeParse(job.id).success,
        'WI_WORKER_OPTIONS',
        '无效的运行 ID',
      );
      const options = wiWorkerOptionsSchema.safeParse({
        days: job.days,
        attachments: job.attachments,
        evtx: job.evtx,
      });
      invariant(options.success, 'WI_WORKER_OPTIONS', '采集天数或附件参数无效');
      job.executableSha256 = await verifyWinInspectWorkerArtifact(this.artifact);
      signal.throwIfAborted();
      const check =
        this.options.checkReparsePoints ??
        (process.platform === 'win32' ? checkWin32ReparsePoints : undefined);
      const { directory, original } = await this.prepareDirectory(job.id, check);
      job.directory = directory;
      job.args = wiWorkerCollectArgs(job.id, directory, options.data);
      const stream = new WinInspectWorkerStream(job.id, options.data, (event: WiWorkerEvent) => {
        if (event.kind === 'terminal') {
          // Retain a terminal receipt only once the entire stream has been accepted.
          return;
        }
        worker.progress = event;
        if (event.kind === 'stage') {
          const label = wiWorkerStageLabels[event.stage];
          job.stage = '[' + label + '] ' + event.summary;
          if (event.status === 'done' && !job.completedStages.includes(label))
            job.completedStages.push(label);
        }
        publish(job);
      });
      const stdout = await open(join(directory, 'stdout.log'), 'wx');
      let exitSignal: NodeJS.Signals | null;
      try {
        const stderr = await open(join(directory, 'stderr.log'), 'wx');
        try {
          publish(job);
          signal.throwIfAborted();
          exitSignal = await this.runProcess(job, stdout, stderr, stream, signal);
        } finally {
          await stderr.close();
        }
      } finally {
        await stdout.close();
      }
      signal.throwIfAborted();
      invariant(!exitSignal, 'WI_WORKER_EXIT', 'Worker 被信号终止：' + exitSignal);
      const terminal = stream.finish();
      worker.terminal = terminal;
      const note = [terminal.errorCode, terminal.errorMessage, terminal.summary]
        .filter(Boolean)
        .join('：');
      if (terminal.outcome === 'cancelled')
        throw new AppError('TASK_CANCELLED', note || 'Worker 已取消');
      if (terminal.outcome === 'failed')
        throw new AppError('WI_WORKER_FAILED', note || 'Worker 报告失败');
      if (terminal.outcome === 'partial' || terminal.errorCode || terminal.errorMessage)
        job.issues.push(note || 'Worker 报告部分完成');

      invariant(
        sameWorkerFile(original, await checkedWorkerDirectory(directory, check)),
        'WI_WORKER_PATH',
        '运行目录已被替换',
      );
      if (terminal.diagnostics) {
        worker.diagnostics = await readWorkerDiagnostics(
          directory,
          terminal.diagnostics,
          job.id,
          check,
        );
        for (const source of worker.diagnostics.sources) {
          if ((source.status !== 'ok' && source.status !== 'empty') || source.truncated)
            job.issues.push(
              [
                source.stage + '/' + source.sourceId + ' ' + source.label,
                source.truncated && source.status !== 'truncated'
                  ? source.status + '/truncated'
                  : source.status,
                source.code,
                source.detail,
              ]
                .filter(Boolean)
                .join('：'),
            );
        }
      }
      invariant(terminal.report, 'WI_WORKER_REPORT', 'Worker 未发布权威报告');
      const verifiedReport = await readWorkerReport(directory, terminal.report, check);
      const bundlePath =
        terminal.bundle &&
        (await resolveWorkerBundle(directory, terminal.bundle.relativePath, check));
      signal.throwIfAborted();
      return { reportPath: verifiedReport.sourcePath, verifiedReport, bundlePath };
    } catch (e) {
      if (job.exitCode != null && job.exitCode !== 0)
        job.issues.push('采集器退出码：' + job.exitCode);
      if (e instanceof AppError && e.code === 'WI_WORKER_STOP') {
        worker.failureCode = e.code;
        throw e;
      }
      if (signal.aborted) throw new AppError('TASK_CANCELLED', 'Worker 已取消');
      if (e instanceof AppError) {
        if (e.code !== 'TASK_CANCELLED') worker.failureCode = e.code;
        throw e;
      }
      worker.failureCode = 'WI_WORKER_EXECUTE';
      throw new AppError(worker.failureCode, errorMessage(e));
    }
  }

  private async prepareDirectory(runId: string, check?: CheckReparsePoints) {
    const workspace = await realpath(this.dataRoot);
    const key = createHash('sha256').update(workspace.toLowerCase()).digest('hex');
    let directory = dirname(workspace);
    let original!: Awaited<ReturnType<typeof checkedWorkerDirectory>>;
    for (const part of ['collection-runs', key, runId]) {
      const target = await checkedOutputPath(join(directory, part), this.sources());
      invariant(target === join(directory, part), 'WI_WORKER_PATH', '运行目录的父路径已变化');
      try {
        await mkdir(target);
      } catch (e) {
        if (part === runId || (e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
      original = await checkedWorkerDirectory(target, check);
      directory = target;
    }
    return { directory, original };
  }

  private async runProcess(
    job: CollectionJob,
    stdout: Awaited<ReturnType<typeof open>>,
    stderr: Awaited<ReturnType<typeof open>>,
    stream: WinInspectWorkerStream,
    signal: AbortSignal,
  ) {
    const child = (this.options.launch ?? spawn)(this.artifact.path, job.args!, {
      cwd: job.directory,
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let failure: unknown;
    let stopFailure: AppError | undefined;
    let stopping: Promise<void> | undefined;
    let abandonClose!: () => void;
    const stop = () => {
      if (stopping || !child.pid || workerExited(child)) return;
      stopping = Promise.resolve()
        .then(() => (this.options.stopProcess ?? stopWindowsWorker)(child))
        .catch((e) => {
          stopFailure = new AppError(
            'WI_WORKER_STOP',
            '无法确认 Worker 子进程树已停止：' + errorMessage(e),
          );
          // A failed stop may leave the child and its pipes open indefinitely.
          abandonClose();
        });
    };
    const closed = new Promise<NodeJS.Signals | null>((resolve) => {
      let settled = false;
      const settle = (code: number | null, exitSignal: NodeJS.Signals | null) => {
        if (settled) return;
        settled = true;
        job.exitCode = code;
        resolve(exitSignal);
      };
      abandonClose = () => {
        settle(child.exitCode, child.signalCode);
        child.stdout?.destroy();
        child.stderr?.destroy();
      };
      child.once('close', settle);
      child.on('error', (e) => {
        failure ??= new AppError('WI_WORKER_START', errorMessage(e));
        if (!child.pid) abandonClose();
        else stop();
      });
    });
    const drain = async (
      pipe: ChildProcess['stdout'],
      log: typeof stdout,
      protocol?: WinInspectWorkerStream,
    ) => {
      try {
        invariant(pipe, 'WI_WORKER_STDIO', 'Worker 标准流未连接');
        for await (const chunk of pipe) {
          await log.writeFile(chunk);
          if (protocol && !failure && !signal.aborted) {
            try {
              protocol.push(chunk);
            } catch (e) {
              failure = e;
              stop();
            }
          }
        }
      } catch (e) {
        failure ??= e;
        stop();
      }
    };
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    try {
      const [exitSignal] = await Promise.all([
        closed,
        drain(child.stdout, stdout, stream),
        drain(child.stderr, stderr),
      ]);
      await stopping;
      if (stopFailure) throw stopFailure;
      if (failure) throw failure;
      return exitSignal;
    } finally {
      signal.removeEventListener('abort', stop);
    }
  }

  async logs(job: CollectionJob, stream: 'stdout' | 'stderr', offset: string, length: number) {
    invariant(
      Number.isSafeInteger(length) && length >= 1 && length <= 1024 * 1024,
      'LENGTH_RANGE',
      '日志读取长度必须为 1 至 1048576 字节',
    );
    if (!job.directory) return { text: '', nextOffset: offset, size: '0' };
    await checkedWorkerDirectory(job.directory);
    const path = join(job.directory, stream + '.log');
    const stat = await lstat(path, { bigint: true });
    invariant(stat.isFile() && !stat.isSymbolicLink(), 'WI_WORKER_PATH', '日志必须是普通文件');
    invariant(
      BigInt(offset) >= 0n && BigInt(offset) <= BigInt(Number.MAX_SAFE_INTEGER),
      'OFFSET_RANGE',
      '日志偏移超出支持范围',
    );
    const handle = await open(path, workerReadFlags).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ELOOP') throw new AppError('WI_WORKER_PATH', '日志在打开时被替换为链接');
      throw e;
    });
    try {
      const info = await handle.stat({ bigint: true });
      invariant(
        info.isFile() && sameWorkerFile(stat, info),
        'WI_WORKER_PATH',
        '日志在打开时被替换',
      );
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, Number(offset));
      return {
        text: buffer.subarray(0, bytesRead).toString('utf8'),
        nextOffset: String(BigInt(offset) + BigInt(bytesRead)),
        size: String(info.size),
      };
    } finally {
      await handle.close();
    }
  }
}
