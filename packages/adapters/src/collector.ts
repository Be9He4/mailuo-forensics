import { spawn, execFile } from 'node:child_process';
import { mkdir, readFile, copyFile, open, readdir, realpath, lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import type { CollectionJob, EvidenceRecord } from '@contracts';
import type { CollectorPort } from '@domain/ports';
import { invariant } from '@domain/errors';
import { checkedOutputPath } from './output-path';
export class WindowsCollector implements CollectorPort {
  constructor(
    private dataRoot: string,
    private repoRoot: string,
    private sources: () => EvidenceRecord[],
    private launch: typeof spawn = spawn,
  ) {}
  async execute(job: CollectionJob, signal: AbortSignal, publish: (j: CollectionJob) => void) {
    invariant(process.platform === 'win32', 'COLLECTOR_PLATFORM', '现场采集需要 Windows');
    const baseline = JSON.parse(await readFile(join(this.repoRoot, 'baseline.lock.json'), 'utf8')),
      artifact = baseline.collectorArtifact;
    invariant(artifact, 'COLLECTOR_BUILD', '缺少固定采集器构建记录');
    const exe = resolve(this.repoRoot, artifact.path),
      bytes = await readFile(exe),
      hash = createHash('sha256').update(bytes).digest('hex');
    invariant(hash === artifact.sha256, 'COLLECTOR_CHANGED', '采集器哈希不匹配');
    const workspace = await realpath(this.dataRoot),
      key = createHash('sha256').update(workspace.toLowerCase()).digest('hex');
    const parent = join(dirname(workspace), 'collection-runs');
    await checkedOutputPath(parent, this.sources());
    let directory = dirname(workspace);
    for (const part of ['collection-runs', key, job.id]) {
      const target = join(directory, part);
      await checkedOutputPath(target, this.sources());
      const stat = await lstat(target).catch((e) => {
        if (e.code === 'ENOENT') return null;
        throw e;
      });
      invariant(
        !stat || (stat.isDirectory() && !stat.isSymbolicLink()),
        'COLLECTION_PATH',
        '运行目录不能是链接或普通文件',
      );
      await mkdir(target, { recursive: false }).catch((e) => {
        if (e.code !== 'EEXIST') throw e;
      });
      directory = target;
    }
    job.directory = directory;
    job.executableSha256 = hash;
    const copied = join(directory, 'LovelyWinInspect.exe');
    await copyFile(exe, copied);
    invariant(
      createHash('sha256')
        .update(await readFile(copied))
        .digest('hex') === hash,
      'COLLECTOR_CHANGED',
      '程序副本哈希不匹配',
    );
    const reportPath = join(directory, 'collection.json'),
      exportRoot = join(directory, 'exports');
    job.args = [
      '--json',
      reportPath,
      '--days',
      String(job.days),
      ...(job.attachments ? ['--export', '--export-root', exportRoot] : []),
      ...(job.evtx ? ['--evtx'] : []),
    ];
    publish(job);
    const stdout = await open(join(directory, 'stdout.log'), 'wx'),
      stderr = await open(join(directory, 'stderr.log'), 'wx');
    const decoder = new StringDecoder('utf8');
    let pending = '',
      stopping: Promise<void> | undefined;
    let stopError: unknown,
      writeError: unknown,
      writes: Promise<unknown> = Promise.resolve();
    try {
      if (signal.aborted) return { reportPath };
      const child = this.launch(copied, job.args, {
        cwd: directory,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const stop = () => {
        if (child.pid && child.exitCode === null && child.signalCode === null && !stopping)
          stopping = new Promise<void>((done, reject) =>
            execFile(
              'taskkill',
              ['/PID', String(child.pid), '/T', '/F'],
              { windowsHide: true },
              (e) => {
                if (e && child.exitCode === null && child.signalCode === null) stopError = e;
                done();
              },
            ),
          );
      };

      child.stdout!.on('data', (b: Buffer) => {
        writes = writes
          .then(() => stdout.write(b))
          .catch((e) => {
            writeError = e;
          });
        pending += decoder.write(b);
        let n;
        while ((n = pending.indexOf('\n')) >= 0) {
          const line = pending.slice(0, n).replace(/\r$/, '');
          pending = pending.slice(n + 1);
          const m = /^\[([^\]]+)\] .* \(\d+ ms\)$/.exec(line);
          if (
            m &&
            [
              '主机信息',
              '注册表痕迹',
              '进程信息',
              '网络连接',
              '持久化项',
              '账户信息',
              '系统日志',
              '文件痕迹',
              '基线核查',
              '研判还原',
            ].includes(m[1])
          ) {
            if (!job.completedStages.includes(m[1])) job.completedStages.push(m[1]);
            job.stage = line;
            try {
              publish(job);
            } catch (e) {
              writeError = e;
              stop();
            }
          }
        }
      });
      child.stderr!.on('data', (b: Buffer) => {
        writes = writes
          .then(() => stderr.write(b))
          .catch((e) => {
            writeError = e;
          });
      });
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
      try {
        job.exitCode = await new Promise<number | null>((done, reject) => {
          child.once('error', reject);
          child.once('close', done);
        });
        await stopping;
        await writes;
        if (stopError) throw stopError;
        if (writeError) throw writeError;
      } finally {
        signal.removeEventListener('abort', stop);
      }
    } finally {
      await stdout.close();
      await stderr.close();
    }
    let bundlePath: string | undefined;
    if (job.attachments) {
      const dirs = await readdir(exportRoot, { withFileTypes: true }).catch(() => []);
      if (dirs.length === 1 && dirs[0].isDirectory()) bundlePath = join(exportRoot, dirs[0].name);
    }
    return { reportPath, bundlePath };
  }
  async logs(job: CollectionJob, stream: 'stdout' | 'stderr', offset: string, length: number) {
    if (!job.directory) return { text: '', nextOffset: offset, size: '0' };
    const handle = await open(join(job.directory, stream + '.log'), 'r');
    try {
      const stat = await handle.stat({ bigint: true });
      invariant(
        BigInt(offset) <= BigInt(Number.MAX_SAFE_INTEGER),
        'OFFSET_RANGE',
        '日志偏移超出支持范围',
      );
      const b = Buffer.alloc(length),
        r = await handle.read(b, 0, length, Number(offset));
      return {
        text: b.subarray(0, r.bytesRead).toString('utf8'),
        nextOffset: String(BigInt(offset) + BigInt(r.bytesRead)),
        size: String(stat.size),
      };
    } finally {
      await handle.close();
    }
  }
}
