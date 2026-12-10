import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { AppError } from '@domain/errors';
import { parseLosslessJson, stringifyLosslessJson } from '@domain/json';

type RequestContext = { timezone?: string; force?: boolean; assertCurrent?: () => void };

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};
const maxLineBytes = 16 * 1024 * 1024;
const caseRegistryCommands = new Set([
  'cases create',
  'cases open',
  'cases list',
  'cases edit',
  'cases delete',
]);
/** Fixed-baseline CLI protocol v3. Calls are serialized; a timed-out session is invalidated. */
export class LovelyCarveSession {
  private process?: ChildProcessWithoutNullStreams;
  private pending = new Map<string, Pending>();
  private queue: Promise<unknown> = Promise.resolve();
  private fragments: Buffer[] = [];
  private bytes = 0;
  private diagnostics = '';
  private invalid = false;
  private protocolVerified = false;
  private scopedCaseHome = false;
  private tempDirectory?: string;
  private cleanupError?: unknown;
  private exited?: Promise<void>;
  get mediaScratchRoot() {
    return this.tempDirectory && join(this.tempDirectory, 'lovelycarve-preview-cache');
  }
  constructor(
    private readonly executable: string,
    private readonly options: {
      prefixArgs?: string[];
      timeoutMs?: number;
      cwd?: string;
      repoRoot?: string;
      env?: NodeJS.ProcessEnv;
      requireV3?: boolean;
      requireScopedCaseHome?: boolean;
      privateTempRoot?: string;
    } = {},
  ) {}
  request(
    command: string,
    args: Record<string, unknown> = {},
    timeoutMs?: number,
    context?: RequestContext,
  ): Promise<unknown> {
    const result = this.queue.then(async () => {
      if (!this.options.requireV3 && !this.options.requireScopedCaseHome) {
        context?.assertCurrent?.();
        return this.send(command, args, timeoutMs, context);
      }
      if (command === 'system get') return this.describe(args);
      if (!this.protocolVerified) await this.describe({});
      if (
        this.options.requireScopedCaseHome &&
        caseRegistryCommands.has(command) &&
        !this.scopedCaseHome
      )
        throw new AppError(
          'CASE_REGISTRY_UNSUPPORTED',
          '当前 Windows CLI 不支持工作区隔离的原生案件登记簿；请使用新版 Release CLI。',
        );
      context?.assertCurrent?.();
      return this.send(command, args, timeoutMs, context);
    });
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
  private async describe(args: Record<string, unknown>): Promise<unknown> {
    const descriptor = (await this.send('system get', args)) as {
      session?: { protocol?: unknown; protocolVersion?: unknown };
      cliDataHomeOverride?: unknown;
    } | null;
    if (descriptor?.session?.protocol !== 'jsonl' || descriptor.session.protocolVersion !== 3) {
      const error = new AppError('ENGINE_PROTOCOL_VERSION', '原生引擎必须声明 JSONL 协议版本 3');
      this.invalidate(error.code, error.message);
      throw error;
    }
    this.protocolVerified = true;
    this.scopedCaseHome = descriptor.cliDataHomeOverride === true;
    return descriptor;
  }
  private start(): ChildProcessWithoutNullStreams {
    if (this.invalid) throw new AppError('ENGINE_SESSION_CLOSED', '引擎会话已失效，请重新建立会话');
    if (this.process) return this.process;
    let env = this.options.env;
    if (process.platform === 'linux') {
      const base = env ?? process.env;
      const runtime = join(this.options.repoRoot ?? process.cwd(), 'engines/runtime/linux-x64');
      const paths = base.LD_LIBRARY_PATH?.split(':').filter(Boolean) ?? [];
      env = { ...base, LD_LIBRARY_PATH: [...new Set([...paths, runtime])].join(':') };
    }
    if (this.options.privateTempRoot) {
      this.tempDirectory = mkdtempSync(
        join(realpathSync(this.options.privateTempRoot), '.lc-session-'),
      );
      env = {
        ...(env ?? process.env),
        TMPDIR: this.tempDirectory,
        TMP: this.tempDirectory,
        TEMP: this.tempDirectory,
      };
    }
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(
        this.executable,
        [...(this.options.prefixArgs ?? []), 'session', '--jobs', '1'],
        {
          shell: false,
          windowsHide: true,
          cwd: this.options.cwd,
          env,
          stdio: 'pipe',
        },
      );
    } catch (error) {
      this.cleanTemp();
      throw error;
    }
    this.process = child;
    this.exited = new Promise<void>((done) =>
      child.once('close', () => {
        this.cleanTemp();
        done();
      }),
    );
    child.stdout.on('data', (chunk: Buffer) => this.consume(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      this.diagnostics = (this.diagnostics + chunk.toString('utf8')).slice(-16_384);
    });
    child.on('error', (error) => this.fail(new AppError('ENGINE_START', error.message)));
    child.on('close', (code, signal) =>
      this.fail(
        new AppError(
          'ENGINE_EXIT',
          `引擎退出（${code ?? signal ?? 'unknown'}）${this.diagnostics ? '：' + this.diagnostics.slice(-600) : ''}`,
        ),
      ),
    );
    child.stdin.on('error', (error) => this.fail(new AppError('ENGINE_STDIN', error.message)));
    return child;
  }
  private consume(chunk: Buffer): void {
    for (let at = 0; !this.invalid && at < chunk.length; ) {
      const newline = chunk.indexOf(10, at);
      const end = newline < 0 ? chunk.length : newline;
      this.bytes += end - at;
      if (this.bytes > maxLineBytes) {
        this.invalidate('ENGINE_PROTOCOL', '引擎响应超过行长度限制');
        return;
      }
      const fragment = chunk.subarray(at, end);
      if (newline < 0) {
        this.fragments.push(fragment);
        return;
      }
      const frame = this.fragments.length
        ? Buffer.concat([...this.fragments, fragment], this.bytes)
        : fragment;
      this.fragments = [];
      this.bytes = 0;
      at = end + 1;
      const line = frame.toString('utf8');
      if (!line.trim()) continue;
      let response: Record<string, unknown>;
      try {
        response = parseLosslessJson(line) as Record<string, unknown>;
      } catch {
        this.invalidate('ENGINE_PROTOCOL', '引擎 stdout 包含非 JSON 响应');
        return;
      }
      if (!response || typeof response !== 'object' || typeof response.id !== 'string') {
        this.invalidate('ENGINE_PROTOCOL', '引擎响应缺少请求标识');
        return;
      }
      const entry = this.pending.get(response.id);
      if (!entry) {
        this.invalidate('ENGINE_PROTOCOL', '引擎返回未知请求标识');
        return;
      }
      clearTimeout(entry.timer);
      this.pending.delete(response.id);
      if ('error' in response) {
        const error = response.error as { code?: string; message?: string };
        entry.reject(new AppError(error?.code ?? 'ENGINE_ERROR', error?.message ?? '引擎返回错误'));
      } else if ('result' in response) entry.resolve(response.result);
      else {
        entry.reject(new AppError('ENGINE_PROTOCOL', '引擎响应缺少结果'));
        this.invalidate('ENGINE_PROTOCOL', '引擎响应缺少结果');
        return;
      }
    }
  }
  private async send(
    command: string,
    args: Record<string, unknown>,
    timeoutMs?: number,
    context?: RequestContext,
  ): Promise<unknown> {
    const id = randomUUID();
    const body = stringifyLosslessJson({
      id,
      command,
      args,
      ...(context?.timezone === undefined ? {} : { timezone: context.timezone }),
      ...(context?.force === true ? { force: true } : {}),
    });
    if (Buffer.byteLength(body) > maxLineBytes)
      throw new AppError('REQUEST_SIZE', '请求超过协议上限');
    const child = this.start();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.invalidate('ENGINE_TIMEOUT', '引擎响应超时，会话已关闭以防止状态错位'),
        timeoutMs ?? this.options.timeoutMs ?? 30_000,
      );
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(body + '\n', (error) => {
        if (error) this.fail(new AppError('ENGINE_STDIN', error.message));
      });
    });
  }
  private fail(error: Error): void {
    this.invalid = true;
    this.fragments = [];
    this.bytes = 0;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }
  private invalidate(code: string, message: string): void {
    this.fail(new AppError(code, message));
    this.process?.kill();
  }
  private cleanTemp() {
    if (!this.tempDirectory) return;
    try {
      rmSync(this.tempDirectory, { recursive: true, force: true });
      this.tempDirectory = undefined;
      this.cleanupError = undefined;
    } catch (error) {
      this.cleanupError = new AppError(
        'ENGINE_TEMP_CLEANUP',
        `无法清除临时目录 ${this.tempDirectory}：${String(error)}`,
      );
    }
  }
  async stopRequest(): Promise<void> {
    this.invalidate('ENGINE_SESSION_CLOSED', '工作流已取消，关闭在途请求');
    await this.close();
  }
  async close(): Promise<void> {
    this.fail(new AppError('ENGINE_SESSION_CLOSED', '会话已关闭'));
    const child = this.process;
    if (child && child.exitCode === null && child.signalCode === null) {
      const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
      timer.unref();
      child.stdin.end();
      try {
        await this.exited;
      } finally {
        clearTimeout(timer);
      }
    } else {
      await this.exited;
    }
    if (this.cleanupError) throw this.cleanupError;
  }
}
