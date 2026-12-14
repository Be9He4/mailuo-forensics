import type { MemoryAnalysisPort, MemoryRowInput } from '@domain/ports';
import type { MemoryEngineDescriptor, MemoryImageSummary, MemoryRunInput } from '@contracts';
import { inspectMemory, scanMemory, withMemoryFile } from './memory-probe';
import { MemoryVolatility } from './memory-volatility';

export const memoryBuiltinVersion = '1.0.0';
export type MemoryVmk = {
  describe: () => Promise<MemoryEngineDescriptor>;
  scan: (
    image: MemoryImageSummary,
    path: string,
    target: Extract<MemoryRunInput, { plugin: 'vmk-scan' }>['target'],
    signal: AbortSignal,
  ) => Promise<{
    engineVersion: string;
    rows: MemoryRowInput[];
    warnings: string[];
    partial: boolean;
  }>;
};

export class OfflineMemoryAdapter implements MemoryAnalysisPort {
  private readonly vol: MemoryVolatility;

  constructor(
    root: string,
    private readonly roots: () => string[],
    config: string | undefined,
    private readonly vmk: MemoryVmk,
    private readonly acquire: (paths: string[], signal: AbortSignal) => Promise<() => void>,
  ) {
    this.vol = new MemoryVolatility(root, config);
  }

  async inspect(path: string, raw: boolean, signal: AbortSignal) {
    const release = await this.acquire([path], signal);
    try {
      return await inspectMemory(path, raw, this.roots(), signal);
    } finally {
      release();
    }
  }

  async engines(): Promise<MemoryEngineDescriptor[]> {
    return [
      {
        id: 'builtin',
        state: 'available',
        version: memoryBuiltinVersion,
        symbols: 'not-required',
        detail: '离线镜像头部、ASCII／UTF-16LE 可打印片段与 IOC 候选；不需符号表。',
        plugins: ['ioc-scan'],
      },
      ...(await Promise.all([this.vol.describe(), this.vmk.describe()])),
    ];
  }

  async run(image: MemoryImageSummary, input: MemoryRunInput, signal: AbortSignal) {
    // LC-107 obtains both source locks together in its adapter.
    const release =
      input.plugin === 'vmk-scan' ? undefined : await this.acquire([image.path], signal);
    try {
      return await withMemoryFile(
        image.path,
        this.roots(),
        image,
        signal,
        async (file, size, path) => {
          if (input.plugin === 'ioc-scan')
            return {
              ...(await scanMemory(file, size, input.scan, signal)),
              engineVersion: memoryBuiltinVersion,
              pluginName: input.plugin,
              pluginVersion: memoryBuiltinVersion,
            };
          if (input.plugin === 'vmk-scan')
            return {
              ...(await this.vmk.scan(image, path, input.target, signal)),
              pluginName: 'bitlocker vmks scan',
              pluginVersion: 'LC-107',
            };
          return this.vol.run(image, path, input.plugin, signal);
        },
      );
    } finally {
      release?.();
    }
  }
}
