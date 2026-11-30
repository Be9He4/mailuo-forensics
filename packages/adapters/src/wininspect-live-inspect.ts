import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import {
  wiLiveResult,
  wiWorkerRelativePathSchema,
  type WiLiveRequest,
  type WiLiveResult,
} from '@contracts';
import { AppError, errorMessage, invariant } from '@domain/errors';

import type { LiveInspectPort } from '@modules/acquisition/src/live-inspect';
import { readWinInspectArtifact } from './wininspect-installation';
import { probeWinInspectWorker } from './wininspect-worker-probe';
import { checkWin32ReparsePoints } from './wininspect-worker-reparse';
import type { CheckReparsePoints } from './wininspect-worker-artifacts';

type Peer = (args: string[], exclusions: readonly string[]) => Promise<string>;
const maxOutput = 4 * 1024 * 1024;
function inside(root: string, path: string) {
  const rel = relative(root, path);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
}

function components(path: string) {
  const root = parse(path).root;
  const parts = path.slice(root.length).split(process.platform === 'win32' ? /[\\/]/ : '/');
  if (parts.at(-1) === '') parts.pop();
  invariant(
    path.length <= 4096 &&
      isAbsolute(path) &&
      (process.platform !== 'win32' || /^[a-z]:[\\/]$/i.test(root)) &&
      parts.every(
        (part) => wiWorkerRelativePathSchema.safeParse(part).success && !part.includes('/'),
      ),
    'WI_LIVE_PATH',
    '仅允许普通本机绝对路径；拒绝设备路径、备用数据流与越界组件。',
  );
  return { root, parts };
}

function timestampIdentity(value: string) {
  const match = /^(.{19})(?:\.(\d{1,9}))?(Z|[+-]\d\d:\d\d)$/.exec(value);
  if (!match) return undefined;
  const second = Date.parse(match[1] + match[3]);
  return Number.isFinite(second) ? [second, (match[2] ?? '').padEnd(9, '0')].join(':') : undefined;
}

function execute(path: string, args: string[], exclusions: readonly string[]) {
  return new Promise<string>((succeed, reject) => {
    const child = execFile(
      path,
      args,
      {
        shell: false,
        windowsHide: true,
        timeout: 10_000,
        maxBuffer: maxOutput,
        encoding: 'buffer',
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = stderr.toString('utf8').trim().slice(0, 1200);
          reject(
            new AppError(
              detail.startsWith('LovelyWinInspectWorker: IDENTITY:')
                ? 'WI_LIVE_IDENTITY'
                : detail.startsWith('LovelyWinInspectWorker: PATH:')
                  ? 'WI_LIVE_PATH'
                  : 'WI_LIVE_WORKER',
              detail || '本机检视 Worker 超时或执行失败：' + errorMessage(error),
            ),
          );
        } else {
          try {
            succeed(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(stdout));
          } catch {
            reject(new AppError('WI_LIVE_PROTOCOL', '本机检视 Worker 返回了无效 UTF-8。'));
          }
        }
      },
    );
    child.stdin!.on('error', () => {}); // exit/timeout is reported by execFile
    child.stdin!.end(JSON.stringify(exclusions));
  });
}

export class WinInspectLiveAdapter implements LiveInspectPort {
  constructor(
    private readonly repoRoot: string,
    private readonly protectedRoots: () => readonly string[],
    private readonly peer?: Peer,
    private readonly check: CheckReparsePoints | undefined = process.platform === 'win32'
      ? checkWin32ReparsePoints
      : undefined,
  ) {}

  private async exclusions() {
    const paths = new Set<string>();
    for (const root of this.protectedRoots()) {
      const name = resolve(root);
      if (process.platform === 'win32' && !/^[a-z]:\\/i.test(name)) continue;
      paths.add(name);
      try {
        paths.add(await realpath(name));
      } catch (error) {
        invariant(
          ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? ''),
          'WI_LIVE_PATH',
          '无法核对受保护路径。',
        );
      }
    }
    invariant(
      Buffer.byteLength(JSON.stringify([...paths])) <= 1024 * 1024,
      'WI_LIVE_PATH',
      '受保护路径清单超过检视上限。',
    );
    return [...paths];
  }

  private async checkPath(path: string, exclusions: string[], directory: boolean) {
    try {
      const { root, parts } = components(path);
      const allowed = (name: string) => !exclusions.some((excluded) => inside(excluded, name));
      invariant(allowed(path), 'WI_LIVE_PATH', '不能检视证据根、工作区、程序或桌面配置。');
      await this.check?.(root, parts);
      let cursor = root;
      for (const [i, part] of parts.entries()) {
        cursor = join(cursor, part);
        const stat = await lstat(cursor, { bigint: true });
        invariant(
          i < parts.length - 1 || directory
            ? stat.isDirectory()
            : stat.isFile() && stat.nlink === 1n,
          'WI_LIVE_PATH',
          '拒绝重解析点、多链接文件及非普通路径。',
        );
      }
      const actual = await realpath(path);
      invariant(allowed(actual), 'WI_LIVE_PATH', '目标的实际位置受保护。');
    } catch (error) {
      throw new AppError('WI_LIVE_PATH', errorMessage(error));
    }
  }

  async run(request: WiLiveRequest, assertCurrent = () => {}): Promise<WiLiveResult> {
    let peer = this.peer;
    if (!peer) {
      const unavailable = (detail: string): WiLiveResult => {
        if (request.kind === 'probe')
          return { kind: 'probe', available: false, detail: detail.slice(0, 1200) };
        throw new AppError('WI_LIVE_UNAVAILABLE', detail);
      };
      if (process.platform !== 'win32' || process.arch !== 'x64')
        return unavailable('本机只读检视需要 Windows x64。');
      const artifact = await readWinInspectArtifact(this.repoRoot, 'offlineWorkerArtifact').catch(
        errorMessage,
      );
      if (typeof artifact === 'string') return unavailable(artifact);
      assertCurrent();
      const probe = await probeWinInspectWorker(artifact);
      if (
        !probe.descriptor?.capabilities.liveInspect ||
        probe.descriptor.worker.upstreamCommit !== '525087c48a96967705936ed2de3c736385e69931'
      )
        return unavailable(
          probe.state === 'available' ? '当前锁定 Worker 不支持本机只读检视。' : probe.detail,
        );
      peer = (args, protectedPaths) => execute(artifact.path, args, protectedPaths);
    }
    assertCurrent();
    const args: string[] = [request.kind === 'probe' ? 'live-host' : request.kind];
    const exclusions = request.kind === 'probe' ? [] : await this.exclusions();
    if (request.kind !== 'probe' && !this.peer) args.push('--exclusions-stdin');
    if (request.kind === 'process-modules')
      args.push(
        '--host',
        request.host,
        '--pid',
        String(request.pid),
        '--start-time',
        request.startTime,
      );
    if (
      request.kind === 'fs-list' ||
      request.kind === 'fs-search' ||
      request.kind === 'fs-preview'
    ) {
      const path =
        request.kind === 'fs-list'
          ? request.dir
          : request.kind === 'fs-search'
            ? request.root
            : request.path;
      assertCurrent();
      await this.checkPath(path, exclusions, request.kind !== 'fs-preview');
      if (request.kind === 'fs-preview') args.push('--path', path);
      if (request.kind === 'fs-list') args.push('--dir', path);
      if (request.kind === 'fs-search') args.push('--root', path, '--name', request.name);
      if (request.kind !== 'fs-preview' && request.showHidden) args.push('--show-hidden');
    }
    assertCurrent();
    const raw = (await peer(args, exclusions)).replace(/\r?\n$/, '');
    invariant(
      Buffer.byteLength(raw) <= maxOutput && !/[\r\n]/.test(raw),
      'WI_LIVE_PROTOCOL',
      '本机检视 Worker 应返回一行有界 JSON。',
    );
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new AppError('WI_LIVE_PROTOCOL', '本机检视 Worker 返回了无效 JSON。');
    }
    const parsed = wiLiveResult.safeParse(value);
    invariant(
      parsed.success && parsed.data.kind === request.kind,
      'WI_LIVE_PROTOCOL',
      '本机检视回执与请求不匹配。',
    );
    const result = parsed.data;
    if (request.kind === 'process-modules' && result.kind === request.kind) {
      const identity = timestampIdentity(request.startTime);
      invariant(
        identity &&
          result.host === request.host &&
          result.pid === request.pid &&
          timestampIdentity(result.startTime) === identity,
        'WI_LIVE_IDENTITY',
        '目标主机、PID 或启动时间已变化。',
      );
    }
    if (result.kind === 'fs-roots' || result.kind === 'fs-list' || result.kind === 'fs-search') {
      for (const entry of result.entries) {
        components(entry.path);
        invariant(
          !exclusions.some((path) => inside(path, entry.path)) &&
            (request.kind !== 'fs-list' || relative(request.dir, parse(entry.path).dir) === '') &&
            (request.kind !== 'fs-search' ||
              (inside(request.root, entry.path) && relative(request.root, entry.path) !== '')),
          'WI_LIVE_PATH',
          '本机检视回执包含受保护或越界路径。',
        );
      }
    }
    if (request.kind === 'fs-preview' && result.kind === request.kind)
      invariant(
        relative(request.path, result.path) === '',
        'WI_LIVE_PROTOCOL',
        '预览回执路径与请求不一致。',
      );
    return result;
  }
}
