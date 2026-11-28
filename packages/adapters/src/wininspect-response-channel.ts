import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { AppError } from '@domain/errors';

/** One process owns one live catalogue and one consumable preflight. */
export class WinInspectResponseChannel {
  private readonly child: ChildProcessWithoutNullStreams;
  private pending?: {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  };
  private stopped = false;
  private chunks: Buffer[] = [];
  private size = 0;
  private diagnostic = '';

  constructor(exe: string) {
    this.child = spawn(exe, ['--session'], { shell: false, windowsHide: true });
    this.child.stdout.on('data', (chunk: Buffer) => this.frame(chunk));
    this.child.stderr.on('data', (chunk: Buffer) => {
      this.diagnostic = (this.diagnostic + chunk.toString()).slice(-4096);
    });
    this.child.on('error', (error) => this.stop(error));
    this.child.stdin.on('error', (error) => this.stop(error));
    this.child.on('close', (code, signal) =>
      this.stop(
        new AppError(
          'WI_RESPONSE_CHANNEL',
          this.diagnostic.trim() || '处置程序已退出：' + (code ?? signal),
        ),
      ),
    );
  }

  request(input: unknown): Promise<unknown> {
    if (this.stopped || this.pending)
      return Promise.reject(new AppError('WI_RESPONSE_CHANNEL', '处置通道已关闭或忙碌。'));
    const packet = JSON.stringify(input) + '\n';
    if (Buffer.byteLength(packet) >= 1024 * 1024)
      return Promise.reject(new AppError('WI_RESPONSE_PROTOCOL', '处置请求超过传输上限。'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.stop(new AppError('WI_RESPONSE_CHANNEL', '处置程序回执超时。')),
        90_000,
      );
      this.pending = { resolve, reject, timer };
      this.child.stdin.write(packet, (error) => {
        if (error) this.stop(error);
      });
    });
  }

  stop(error: Error = new AppError('WI_RESPONSE_CHANNEL', '处置通道已关闭。')) {
    if (this.stopped) return;
    this.stopped = true;
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(error);
      this.pending = undefined;
    }
    this.chunks = [];
    this.child.stdin.destroy();
    this.child.kill();
  }

  private frame(chunk: Buffer) {
    if (this.stopped) return;
    const index = chunk.indexOf(10);
    this.size += chunk.length;
    if (
      !this.pending ||
      this.size > 16 * 1024 * 1024 ||
      (index >= 0 && index !== chunk.length - 1)
    ) {
      this.stop(new AppError('WI_RESPONSE_PROTOCOL', '处置通道返回超限或非单行数据。'));
      return;
    }
    this.chunks.push(chunk);
    if (index < 0) return;
    try {
      const line = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
        .decode(Buffer.concat(this.chunks, this.size))
        .replace(/\r?\n$/, '');
      if (/[\r\n]/.test(line)) throw new Error('invalid line ending');
      const response: unknown = JSON.parse(line);
      clearTimeout(this.pending.timer);
      this.pending.resolve(response);
      this.pending = undefined;
      this.chunks = [];
      this.size = 0;
    } catch {
      this.stop(new AppError('WI_RESPONSE_PROTOCOL', '处置通道返回的 JSON 无效。'));
    }
  }
}
