import { readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { wiWorkerSha256Schema } from '@contracts';
import { invariant } from '@domain/errors';
import type { WinInspectWorkerArtifact } from './wininspect-worker-probe';

const fileNames = {
  collectorArtifact: 'LovelyWinInspect.exe',
  offlineWorkerArtifact: 'LovelyWinInspectWorker.exe',
  responseArtifact: 'LovelyWinInspectResponse.exe',
} as const;

export type WinInspectArtifactKey = keyof typeof fileNames;

export const winInspectNativeDirectory = 'dist/native/win32-x64';

export function winInspectRuntimePath(root: string, key: WinInspectArtifactKey) {
  const install = basename(root).toLowerCase() === 'app.asar' ? root + '.unpacked' : root;
  return join(install, winInspectNativeDirectory, fileNames[key]);
}

export function winInspectArtifact(
  root: string,
  lock: Record<string, unknown>,
  key: WinInspectArtifactKey,
  installed = typeof __dirname === 'string' && !import.meta.url,
): WinInspectWorkerArtifact {
  const pin = lock[key] as Partial<WinInspectWorkerArtifact> | undefined;
  const buildError =
    key === 'collectorArtifact'
      ? 'COLLECTOR_BUILD'
      : key === 'responseArtifact'
        ? 'WI_RESPONSE_ARTIFACT'
        : 'WI_WORKER_BUILD';
  invariant(pin && typeof pin.path === 'string', buildError, '缺少固定产物记录：' + fileNames[key]);
  const hash = wiWorkerSha256Schema.safeParse(pin.sha256);
  invariant(hash.success, buildError, '固定产物 SHA-256 不匹配：锁定摘要格式无效');
  return {
    path: installed ? winInspectRuntimePath(root, key) : resolve(root, pin.path),
    sha256: hash.data,
  };
}

export async function readWinInspectArtifact(root: string, key: WinInspectArtifactKey) {
  const lock = JSON.parse(await readFile(join(root, 'baseline.lock.json'), 'utf8'));
  return winInspectArtifact(root, lock, key);
}
