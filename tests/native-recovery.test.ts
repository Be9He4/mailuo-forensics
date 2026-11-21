import { describe, expect, it, vi } from 'vitest';
import { NativeRecovery } from '@adapters/native-recovery';

const scanId = '8421fb9b-1a55-4458-af72-0fa32f54ccba';
const taskId = '65e30b37-8ffa-47b9-8567-96a91d70064c';
const imageId = 'registered-image';
const request = {
  operation: 'recovery.scan',
  evidenceId: '1eeb0947-1d95-4c53-a1a4-6f46b9d25290',
  mode: 'ntfs',
  partition: 0,
  formats: [],
} as const;
const completed = {
  imageId,
  status: 'completed',
  bytesScanned: 0,
  bytesTotal: 100,
  truncated: false,
  artifactsFound: 0,
};
const files = {
  imageId,
  truncated: true,
  readFaults: { readFaultsDetected: true },
  warnings: ['已跳过损坏记录'],
  volumes: [{ lost: false }, { lost: true }],
  candidates: [
    {
      id: 'a',
      path: '/known',
      volumeIndex: 0,
      readable: true,
      node: { name: 'known', id: 'ntfs:part:0:5', deleted: true, size: '9007199254740993' },
    },
    {
      id: 'b',
      path: '/no-mapping',
      volumeIndex: 0,
      readable: false,
      node: { name: 'no-mapping', id: 'ntfs:part:0:6', deleted: true, size: 10 },
    },
    {
      id: 'c',
      path: '/active',
      volumeIndex: 0,
      readable: true,
      node: { name: 'active', id: 'ntfs:part:0:7', deleted: false, size: 1 },
    },
    {
      id: 'd',
      path: '/lost-volume',
      volumeIndex: 1,
      readable: true,
      node: { name: 'lost-volume', id: 'ntfs:part:1:8', deleted: true, size: 1 },
    },
  ],
};
describe('recovery adapter', () => {
  it('limits the NTFS mode to deleted entries in the known volume and reports incomplete reads', async () => {
    const query = vi.fn(async (command: string) => {
      if (command === 'carve scans create') return { scanId, taskId };
      if (command === 'carve scans get') return completed;
      if (command === 'carve files list') return files;
      if (command === 'carve scans export')
        return {
          files: {
            recovered: 0,
            failed: 1,
            bytesWritten: 0,
            reportPath: 'failed.jsonl',
            errors: ['Short read in deleted file'],
            directory: 'recover',
            readFaults: { readFaultsDetected: true },
          },
        };
      throw new Error(command);
    });
    const recovery = new NativeRecovery(query, imageId, 'scratch');
    const scan = await recovery.scan(
      { ...request, formats: [] },
      new AbortController().signal,
      vi.fn(),
    );
    expect(scan.total).toBe(2);
    expect(scan.warnings.join('；')).toContain('列表不完整');
    expect(query).toHaveBeenCalledWith('carve scans create', {
      options: {
        scope: 'partition',
        partition_id: 0,
        signatures: false,
        filesystems: { ntfs: true },
      },
    });
    const page = await recovery.page(scanId);
    expect(page.items.map(({ size, readable }) => [size, readable])).toEqual([
      ['9007199254740993', true],
      ['10', false],
    ]);
    await expect(recovery.export(scanId, 'b', 'unused')).rejects.toMatchObject({
      code: 'RECOVERY_MAPPING',
    });
    await expect(recovery.preview(scanId, 'a')).rejects.toMatchObject({
      code: 'RECOVERY_PREVIEW_SIZE',
    });
    const result = await recovery.export(scanId, 'a', 'output');
    expect(result).toMatchObject({
      recovered: 0,
      failed: 1,
      bytesWritten: '0',
      reportPath: 'failed.jsonl',
    });
    expect(result.warnings).toContain('Short read in deleted file');
    expect(result.warnings).toContain('未导出候选的完整逻辑字节');
  });

  it('preserves exact volume cluster IDs and reports an incomplete audit', async () => {
    const query = vi.fn(async (command: string) => {
      if (command === 'carve scans create') return { scanId, taskId };
      if (command === 'carve scans get') return completed;
      if (command === 'carve files list')
        return {
          ...files,
          candidates: [
            {
              ...files.candidates[0],
              clusterAllocation: {
                status: 'checked',
                checkedClusters: 8,
                allocatedClusters: 3,
                allocatedRanges: [{ startLcn: '9007199254740993', clusterCount: 2 }],
                rangesTruncated: true,
              },
            },
            { ...files.candidates[1], clusterAllocation: { status: 'unknown' } },
          ],
        };
      if (command === 'carve scans export')
        return {
          files: {
            recovered: 1,
            failed: 0,
            bytesWritten: '9007199254740993',
            reportPath: 'report.jsonl',
            errors: [],
            directory: 'recovered',
            readFaults: { readFaultsDetected: false },
          },
        };
      throw new Error(command);
    });
    const recovery = new NativeRecovery(query, imageId, 'scratch');
    await recovery.scan({ ...request, formats: [] }, new AbortController().signal, vi.fn());
    const { items } = await recovery.page(scanId);
    expect(items[0].warning).toContain(
      '3 / 8 个数据簇当前已分配（卷内簇 9007199254740993–9007199254740994 等）',
    );
    expect(items[1].warning).toContain('簇分配状态未知');
    expect((await recovery.export(scanId, 'a', 'output')).warnings).toEqual([items[0].warning]);
  });

  it('cancels the owning native task and waits for its terminal state', async () => {
    const controller = new AbortController();
    let cancelled = false;
    const query = vi.fn(async (command: string) => {
      if (command === 'carve scans create') {
        controller.abort();
        return { scanId, taskId };
      }
      if (command === 'carve scans get')
        return {
          ...completed,
          status: cancelled ? 'cancelled' : 'running',
        };
      if (command === 'tasks cancel') {
        cancelled = true;
        return null;
      }
      throw new Error(command);
    });
    const recovery = new NativeRecovery(query, imageId, 'scratch');
    await expect(
      recovery.scan({ ...request, formats: [] }, controller.signal, vi.fn()),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(query.mock.calls.map(([command]) => command)).toEqual([
      'carve scans create',
      'carve scans get',
      'tasks cancel',
      'carve scans get',
    ]);
    await expect(recovery.page(scanId)).rejects.toMatchObject({ code: 'RECOVERY_SESSION' });
  });
});
