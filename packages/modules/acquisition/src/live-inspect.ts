import {
  wiOperation,
  type AppResponse,
  type WiLiveRequest,
  type WiLiveResult,
  type WiMode,
} from '@contracts';
import { invariant } from '@domain/errors';

export interface LiveInspectPort {
  run(request: WiLiveRequest, assertCurrent: () => void): Promise<WiLiveResult>;
}

export function acquisitionModeRejection(
  raw: unknown,
  mode: WiMode,
): Extract<AppResponse, { ok: false }> | undefined {
  if (wiOperation(raw, 'acquisition.liveInspect') && mode !== 'live-collection')
    return {
      ok: false,
      error: {
        code: 'WI_LIVE_MODE_FORBIDDEN',
        message: '只有现场采集模式可以查询本机进程或文件。',
      },
    };
  const markedExport =
    wiOperation(raw, 'acquisition.exportSnapshot') &&
    (raw as { includeCaseMarks?: unknown }).includeCaseMarks === true;
  if ((wiOperation(raw, 'acquisition.marks') || markedExport) && mode !== 'read-only-case')
    return {
      ok: false,
      error: { code: 'WI_MARKS_MODE_FORBIDDEN', message: '请在只读案件中使用本案标注。' },
    };
}

export class LiveInspectService {
  private busy = false;
  private confirmedHost?: { epoch: number; host: string };

  constructor(
    private readonly port: LiveInspectPort,
    private readonly scope: () => { mode: WiMode; epoch: number },
  ) {}

  async run(request: WiLiveRequest) {
    const { mode, epoch } = this.scope();
    invariant(
      mode === 'live-collection',
      'WI_LIVE_MODE_FORBIDDEN',
      '只有现场采集模式可以查询本机。',
    );
    if (request.kind === 'process-modules') {
      invariant(
        this.confirmedHost?.epoch === epoch && this.confirmedHost.host === request.host,
        'WI_LIVE_IDENTITY',
        '请先读取并确认本机主机名。',
      );
    } else if (request.kind !== 'probe') {
      invariant(
        this.confirmedHost?.epoch === epoch,
        'WI_LIVE_UNAVAILABLE',
        '请先探测本机只读检视。',
      );
    }
    invariant(!this.busy, 'WI_LIVE_BUSY', '另一项本机检视尚未结束。');
    this.busy = true;
    try {
      if (request.kind === 'probe') this.confirmedHost = undefined;
      const assertCurrent = () =>
        invariant(
          this.scope().epoch === epoch,
          'WI_LIVE_STALE',
          '模式或案件已切换，本机结果已丢弃。',
        );
      const result = await this.port.run(request, assertCurrent);
      assertCurrent();
      if (result.kind === 'probe' && result.host) this.confirmedHost = { epoch, host: result.host };
      return result;
    } finally {
      this.busy = false;
    }
  }
}
