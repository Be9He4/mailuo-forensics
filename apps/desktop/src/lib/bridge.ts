import type { AppBridge, AppRequest, AppResponse } from '../../../../packages/contracts/src/index';
declare global {
  interface Window {
    mailuo?: AppBridge;
  }
}

export const bridge: AppBridge = window.mailuo ?? {
  async invoke(request: AppRequest): Promise<AppResponse> {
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

export async function invoke<T>(request: AppRequest): Promise<T> {
  const response = await bridge.invoke(request);
  if (!response.ok) throw new BridgeError(response.error);
  return response.data as T;
}
