import { wiResponseOperation, type AppResponse, type WiMode } from '@contracts';

/** The caller supplies a main-process-owned mode, never a field from the request. */
export function responseModeRejection(
  raw: unknown,
  mode: WiMode,
): Extract<AppResponse, { ok: false }> | undefined {
  const operation = wiResponseOperation(raw);
  if (!operation || mode === 'live-response') return;
  if (mode === 'live-collection' && operation === 'response.readAudit') return;
  return {
    ok: false,
    error: {
      code: 'WI_RESPONSE_MODE_FORBIDDEN',
      message:
        mode === 'read-only-case'
          ? '只读案件模式不允许调用现场处置或本机定位。'
          : '现场采集模式只允许从独立的只读入口查看已有处置审计。',
    },
  };
}
