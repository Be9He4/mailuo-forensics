import type { OperationResult, AppBridge, AppRequest, AppResponse } from '@contracts';
declare global {
  interface Window {
    mailuo?: AppBridge;
  }
}

export const bridge: AppBridge = window.mailuo ?? {
  async invoke<R extends AppRequest>(request: R): Promise<AppResponse<OperationResult<R>>> {
    const response = await fetch('/api/invoke', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    if (!response.ok) throw new Error(`开发桥接请求失败 ${response.status}`);
    return response.json();
  },
  async chooseDirectory() {
    return null;
  },
  async chooseReport() {
    return null;
  },
  async choosePluginArchive() {
    return null;
  },
  async chooseEvidenceFile() {
    return null;
  },
  async chooseExportFile() {
    return null;
  },
};
export class BridgeError extends Error {
  constructor(readonly response: Extract<AppResponse, { ok: false }>['error']) {
    super(`${response.code} · ${response.message}`);
  }
}

export async function invoke<const R extends AppRequest>(request: R): Promise<OperationResult<R>> {
  const response = await bridge.invoke(request);
  if (!response.ok) throw new BridgeError(response.error);
  return response.data;
}

export function onEvent(listener: (kind: import('@contracts').DesktopEvent) => void) {
  return bridge.onEvent?.(listener) ?? (() => {});
}
