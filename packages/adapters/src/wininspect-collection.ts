import type { EngineStatus, EvidenceRecord } from '@contracts';
import { errorMessage, invariant } from '@domain/errors';
import { WindowsCollector } from './collector';
import { probeCollector } from './collector-probe';
import { winInspectArtifact } from './wininspect-installation';
import { WinInspectWorker, probeWinInspectWorker } from './wininspect-worker';
import { verifyInstalledWin32Attributes } from './wininspect-worker-reparse';

export function createWindowsCollection({
  dataRoot,
  repoRoot,
  baseline,
  sources,
  platform = process.platform,
  arch = process.arch,
  setting = process.env.MAILUO_WI_COLLECTOR,
}: {
  dataRoot: string;
  repoRoot: string;
  baseline: Record<string, unknown>;
  sources: () => EvidenceRecord[];
  platform?: string;
  arch?: string;
  setting?: string;
}) {
  invariant(
    !setting || setting === 'worker' || setting === 'legacy',
    'INVALID_CONFIGURATION',
    'MAILUO_WI_COLLECTOR 只能是 worker 或 legacy',
  );
  if (platform !== 'win32' || setting === 'legacy') {
    const initial: EngineStatus = {
      id: 'wininspect',
      name: 'LovelyWinInspect（旧版）',
      state: platform === 'win32' ? 'unavailable' : 'unsupported',
      detail: platform === 'win32' ? '尚未探测旧版固定采集器' : '现场采集需要 Windows',
    };
    return {
      initial,
      port: new WindowsCollector(dataRoot, repoRoot, sources),
      probe: async () => ({
        ...(await probeCollector(repoRoot, platform)),
        name: initial.name,
      }),
    };
  }
  const artifact = winInspectArtifact(repoRoot, baseline, 'offlineWorkerArtifact');
  const initial: EngineStatus = {
    id: 'wininspect-worker',
    name: 'LovelyWinInspect Console Worker',
    state: arch === 'x64' ? 'unavailable' : 'unsupported',
    detail: arch === 'x64' ? '尚未探测固定 Worker' : 'Worker 需要 Windows x64',
  };
  return {
    initial,
    port: new WinInspectWorker(dataRoot, artifact, sources),
    probe: async (): Promise<EngineStatus> => {
      if (arch !== 'x64') return initial;
      const result = await probeWinInspectWorker(artifact);
      if (result.state !== 'available') return result;
      try {
        await verifyInstalledWin32Attributes();
        return result;
      } catch (e) {
        return { ...initial, detail: errorMessage(e) };
      }
    },
  };
}
