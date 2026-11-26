import {
  wiWorkerEventSchema,
  wiWorkerProtocolVersion,
  type WiWorkerEvent,
  type WiWorkerOptions,
  type WiWorkerTerminal,
} from '@contracts';
import { AppError, invariant } from '@domain/errors';
import { parseLosslessJson } from '@domain/json';

export const wiWorkerMaxLineBytes = 1024 * 1024;

export function parseWiWorkerJson(line: string): unknown {
  let parsed: unknown;
  try {
    parsed = parseLosslessJson(line, true);
  } catch {
    throw new AppError('WI_WORKER_PROTOCOL', 'Worker JSON 无效');
  }
  invariant(
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed),
    'WI_WORKER_PROTOCOL',
    'Worker JSON 必须是对象',
  );
  invariant(
    'protocolVersion' in parsed && parsed.protocolVersion === wiWorkerProtocolVersion,
    'WI_WORKER_PROTOCOL_VERSION',
    'Worker 协议版本缺失或不兼容',
  );
  return parsed;
}

export class WinInspectWorkerStream {
  private utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  private line = '';
  private bytes = 0;
  private seq = 0;
  private terminal?: WiWorkerTerminal;

  constructor(
    private runId: string,
    private options: WiWorkerOptions,
    private onEvent: (event: WiWorkerEvent) => void,
  ) {}

  push(chunk: Buffer) {
    for (let at = 0; at < chunk.length; ) {
      const newline = chunk.indexOf(10, at);
      const end = newline === -1 ? chunk.length : newline + 1;
      this.bytes += end - at - (newline === -1 ? 0 : 1);
      invariant(this.bytes <= wiWorkerMaxLineBytes, 'WI_WORKER_PROTOCOL', 'Worker 帧超过 1 MiB');
      const slice = chunk.subarray(at, end);
      try {
        this.line += this.utf8.decode(slice, { stream: newline === -1 });
      } catch {
        throw new AppError('WI_WORKER_PROTOCOL', 'Worker 帧含无效 UTF-8');
      }
      if (newline !== -1) {
        this.accept(this.line.replace(/\r?\n$/, ''));
        this.bytes = 0;
        this.line = '';
      }
      at = end;
    }
  }

  private accept(line: string) {
    invariant(!this.terminal, 'WI_WORKER_PROTOCOL', 'Worker 终态后仍有输出帧');
    invariant(!line.includes('\r'), 'WI_WORKER_PROTOCOL', 'Worker 帧内含裸 CR');
    const result = wiWorkerEventSchema.safeParse(parseWiWorkerJson(line));
    invariant(
      result.success,
      'WI_WORKER_PROTOCOL',
      'Worker 帧字段无效：' +
        result.error?.issues
          .map((i) => i.path.join('.') || 'root')
          .slice(0, 3)
          .join('、'),
    );
    const event = result.data;
    invariant(event.runId === this.runId, 'WI_WORKER_PROTOCOL', 'Worker 帧 runId 不匹配');
    invariant(event.seq === this.seq + 1, 'WI_WORKER_PROTOCOL', 'Worker 帧序号不连续');
    invariant(
      (this.seq === 0) === (event.kind === 'started'),
      'WI_WORKER_PROTOCOL',
      'Worker 必须以唯一 started 帧开始',
    );
    if (event.kind === 'started') {
      const { days, attachments, evtx } = this.options;
      invariant(
        event.days === days && event.attachments === attachments && event.evtx === evtx,
        'WI_WORKER_PROTOCOL',
        'Worker 启动上下文不匹配',
      );
    }
    if (event.kind === 'terminal') {
      invariant(
        !event.bundle || this.options.attachments,
        'WI_WORKER_PROTOCOL',
        '未请求附件却收到附件包引用',
      );
      this.terminal = event;
    }
    this.seq = event.seq;
    this.onEvent(event);
  }

  finish() {
    invariant(this.bytes === 0, 'WI_WORKER_PROTOCOL', 'Worker stdout 在半行处截断');
    invariant(this.terminal, 'WI_WORKER_PROTOCOL', 'Worker 未发布终态帧');
    return this.terminal;
  }
}
