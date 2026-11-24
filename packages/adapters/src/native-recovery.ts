import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { lstat, mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  RecoveryExport,
  RecoveryItem,
  RecoveryHistoryRow,
  RecoveryMode,
  RecoveryPage,
  RecoveryPreview,
  RecoveryRequest,
  RecoveryScan,
} from '@contracts';
import { invariant } from '@domain/errors';
import { recoveryHistoryRow, sourceRefSchema, sourceU64 } from '@contracts';

const uuid = z.string().uuid();
const unsigned = z
  .union([z.number().int().nonnegative().refine(Number.isSafeInteger), z.string().regex(/^\d+$/)])
  .transform(String)
  .pipe(sourceU64);
const counts = z.object({
  recovered: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  bytesWritten: unsigned,
  errors: z.array(z.string()),
  reportPath: z.string().nullable(),
});
const faults = z.object({ readFaultsDetected: z.boolean() });
const fileResult = counts.extend({ directory: z.string(), readFaults: faults });
const artifactResult = counts.extend({
  syntheticArtifacts: z.number().int().nonnegative(),
  reportError: z.string().nullable(),
});
const started = z.object({ scanId: uuid, taskId: uuid });
const status = z.object({
  imageId: z.string(),
  status: z.enum(['queued', 'running', 'paused', 'completed', 'failed', 'cancelled']),
  bytesScanned: unsigned,
  bytesTotal: unsigned,
  truncated: z.boolean(),
  artifactsFound: z.number().int().nonnegative(),
  error: z.string().nullish(),
  filesystem: z.object({ done: unsigned, total: unsigned.nullable() }).nullish(),
});
const allocation = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unknown') }),
  z.object({ status: z.literal('notApplicable') }),
  z.object({
    status: z.literal('checked'),
    checkedClusters: unsigned,
    allocatedClusters: unsigned,
    allocatedRanges: z.array(z.object({ startLcn: unsigned, clusterCount: unsigned })),
    rangesTruncated: z.boolean(),
  }),
]);

function allocationWarning(result?: z.infer<typeof allocation>) {
  if (result?.status === 'unknown') return '未能核对 NTFS $Bitmap，簇分配状态未知';
  if (result?.status !== 'checked' || BigInt(result.allocatedClusters) === 0n) return;
  const ranges = result.allocatedRanges.map(({ startLcn, clusterCount }) =>
    clusterCount === '1'
      ? startLcn
      : startLcn + '–' + (BigInt(startLcn) + BigInt(clusterCount) - 1n),
  );
  const lcn = ranges.length
    ? '（卷内簇 ' + ranges.join('、') + (result.rangesTruncated ? ' 等' : '') + '）'
    : '';
  return (
    'NTFS $Bitmap 显示 ' +
    result.allocatedClusters +
    ' / ' +
    result.checkedClusters +
    ' 个数据簇当前已分配' +
    lcn +
    '，内容可能被覆盖'
  );
}

const files = z.object({
  imageId: z.string(),
  truncated: z.boolean(),
  readFaults: faults,
  warnings: z.array(z.string()),
  volumes: z.array(z.object({ error: z.string().nullish(), lost: z.boolean() })),
  candidates: z.array(
    z.object({
      id: z.string(),
      volumeIndex: z.number().int().nonnegative().refine(Number.isSafeInteger),
      path: z.string(),
      readable: z.boolean(),
      node: z.object({ name: z.string(), id: z.string(), size: unsigned, deleted: z.boolean() }),
      clusterAllocation: allocation.optional(),
    }),
  ),
});
const artifacts = z.object({
  total: z.number().int().nonnegative(),
  nextCursor: z.string().nullable(),
  items: z.array(
    z.object({
      id: z.string(),
      formatId: z.string(),
      offset: unsigned,
      length: unsigned,
      readFault: z.boolean(),
    }),
  ),
});
const formatList = z.array(z.object({ id: z.string(), label: z.string() }));
const PREVIEW_BYTES = 512;
const MAX_TEMP_BYTES = 1024n * 1024n;
const PAGE_SIZE = 50;
const badRead = '源读取存在缺陷，结果可能含补零或替代数据';
type Query = (
  command: string,
  args?: Record<string, unknown>,
  timeout?: number,
  force?: true,
) => Promise<unknown>;
type ScanRequest = Extract<RecoveryRequest, { operation: 'recovery.scan' }>;
type Scan = { summary: RecoveryScan; items: Map<string, RecoveryItem> };

/** Native scan IDs never outlive the owning evidence session generation. */
export class NativeRecovery {
  private readonly scans = new Map<string, Scan>();
  private active?: { scanId: string; signature: boolean };
  constructor(
    private readonly query: Query,
    private readonly imageId: string,
    private readonly scratchRoot: string,
    private readonly evidenceId?: string,
  ) {}

  async options() {
    return {
      formats: formatList
        .parse(await this.query('carve formats list'))
        .map(({ id, label }) => ({ id, name: label })),
      latest: Object.fromEntries(
        [...this.scans.values()].map(({ summary }) => [summary.mode, summary]),
      ),
    };
  }

  async scan(
    request: ScanRequest,
    signal: AbortSignal,
    progress: (
      done: string,
      total: string,
      scan?: { scanId: string; status: RecoveryHistoryRow['status'] },
    ) => void,
  ): Promise<RecoveryScan> {
    const { mode, partition, formats } = request;
    const signature = mode === 'signature';
    if (signature) {
      const available = (await this.options()).formats;
      invariant(
        formats.length && formats.every((id) => available.some((f) => f.id === id)),
        'RECOVERY_FORMAT',
        '请选择引擎支持的签名格式',
      );
    }
    signal.throwIfAborted();
    const { scanId, taskId } = started.parse(
      await this.query('carve scans create', {
        options: {
          scope: partition === undefined ? 'whole' : 'partition',
          ...(partition === undefined ? {} : { partition_id: partition }),
          signatures: signature,
          ...(signature
            ? { format_ids: [...new Set(formats)], max_results: 2000 }
            : { filesystems: { ntfs: true } }),
        },
      }),
    );
    this.active = { scanId, signature };
    progress('0', '0', { scanId, status: 'queued' });
    let cancelSent = false;
    let snapshot;
    try {
      for (;;) {
        snapshot = status.parse(await this.query('carve scans get', { scanId }));
        invariant(snapshot.imageId === this.imageId, 'RECOVERY_SOURCE', '恢复扫描不属于当前检材');
        const inProgress = ['queued', 'running', 'paused'].includes(snapshot.status);
        if (inProgress && signal.aborted && !cancelSent) {
          await this.query('tasks cancel', { taskId });
          cancelSent = true;
        }
        const phase = { scanId, status: snapshot.status };
        if (signature) progress(snapshot.bytesScanned, snapshot.bytesTotal, phase);
        else progress(snapshot.filesystem?.done ?? '0', snapshot.filesystem?.total ?? '0', phase);
        if (!inProgress) break;
        await delay(100);
      }
    } finally {
      this.active = undefined;
    }
    if (this.scans.size) {
      const retained = z
        .array(z.object({ scanId: uuid }))
        .parse(await this.query('carve scans list'));
      for (const [key, scan] of this.scans)
        if (!retained.some((row) => row.scanId === scan.summary.scanId)) this.scans.delete(key);
    }
    signal.throwIfAborted();
    invariant(snapshot.status === 'completed', 'RECOVERY_SCAN', snapshot.error ?? '恢复扫描未完成');

    const items = new Map<string, RecoveryItem>();
    const warnings: string[] = [];
    if (signature) {
      if (snapshot.truncated) warnings.push('签名结果达到 2,000 条上限，列表不完整');
    } else {
      const recovered = files.parse(await this.query('carve files list', { scanId }, 120_000));
      invariant(recovered.imageId === this.imageId, 'RECOVERY_SOURCE', '恢复结果不属于当前检材');
      warnings.push(
        ...recovered.warnings,
        ...recovered.volumes.flatMap((v) => (v.error ? [v.error] : [])),
      );
      if (recovered.truncated) warnings.push('文件系统扫描达到引擎上限，列表不完整');
      if (recovered.readFaults.readFaultsDetected) warnings.push(badRead);
      for (const item of recovered.candidates) {
        if (!item.node.deleted || recovered.volumes[item.volumeIndex]?.lost !== false) continue;
        items.set(item.id, {
          id: item.id,
          name: item.node.name,
          source: item.path + ' · ' + item.node.id,
          size: item.node.size,
          readable: item.readable,
          warning: allocationWarning(item.clusterAllocation),
          sourceRef: this.ntfsSource(item, partition),
        });
      }
    }
    const summary = {
      scanId,
      mode,
      partition,
      warnings,
      total: signature ? snapshot.artifactsFound : items.size,
    };
    this.scans.set(scanId, { summary, items });
    return summary;
  }

  async history(query = this.query) {
    const rows = z.array(recoveryHistoryRow).parse(await query('carve scans list'));
    invariant(
      rows.every((row) => row.imageId === this.imageId),
      'RECOVERY_SOURCE',
      '扫描历史不属于当前检材',
    );
    return rows;
  }

  async control(action: 'pause' | 'resume', scanId: string, query = this.query) {
    invariant(
      this.active?.scanId === scanId && this.active.signature,
      'RECOVERY_SESSION',
      '只能控制当前检材正在运行的签名扫描',
    );
    const row = recoveryHistoryRow.parse(
      await query(action === 'pause' ? 'carve scans pause' : 'carve scans resume', { scanId }),
    );
    invariant(
      row.scanId === scanId && row.imageId === this.imageId,
      'RECOVERY_SOURCE',
      '扫描不属于当前检材',
    );
    return row;
  }

  async remove(scanId: string, confirmed: true, query = this.query) {
    invariant(confirmed === true, 'CONFIRM_REQUIRED', '请确认删除已结束的扫描');
    await query('carve scans delete', { scanId }, undefined, true);
    this.scans.delete(scanId);
    return { scanId, deleted: true };
  }

  private ntfsSource(item: z.infer<typeof files>['candidates'][number], partition?: number) {
    const result = item.clusterAllocation;
    const location = {
      evidenceId: this.evidenceId,
      volumeIndex: String(item.volumeIndex),
      partitionId: partition === undefined ? undefined : String(partition),
      nodeId: item.node.id,
      displayPath: item.path,
    };
    if (result?.status === 'checked' && result.allocatedRanges.length) {
      return sourceRefSchema.parse({
        ...location,
        basis: 'physical-ranges',
        ranges: result.allocatedRanges.map(({ startLcn, clusterCount }) => ({
          offset: startLcn,
          length: clusterCount,
          unit: 'clusters',
          allocated: true,
        })),
        rangesTruncated: result.rangesTruncated,
        limitation:
          '仅列出 $Bitmap 显示已分配的卷内簇；这些区间不是完整文件布局，也不能证明原字节已被覆盖',
      });
    }
    return sourceRefSchema.parse({
      ...location,
      basis: 'logical-only',
      rangesTruncated: result?.status === 'checked' ? result.rangesTruncated : undefined,
      limitation:
        result?.status === 'checked'
          ? '没有返回已分配的簇区间；$Bitmap 核对不提供完整文件布局'
          : result?.status === 'notApplicable'
            ? '此候选不适用簇分配核对，未返回物理区间'
            : '簇分配状态未知，未返回可核对的物理区间',
    });
  }

  private get(scanId: string) {
    const scan = this.scans.get(scanId);
    invariant(scan, 'RECOVERY_SESSION', '当前检材没有这次扫描，请重新扫描');
    return scan;
  }

  async page(scanId: string, cursor?: string): Promise<RecoveryPage> {
    const { summary, items } = this.get(scanId);
    if (summary.mode === 'signature') {
      const raw = artifacts.parse(
        await this.query('carve artifacts list', { scanId, cursor, limit: PAGE_SIZE }),
      );
      const rows = raw.items.map(
        (row): RecoveryItem => ({
          id: row.id,
          name: row.formatId.toUpperCase(),
          source: '检材字节偏移 ' + row.offset,
          sourceRef: sourceRefSchema.parse({
            basis: 'carved-offset',
            evidenceId: this.evidenceId,
            partitionId: summary.partition === undefined ? undefined : String(summary.partition),
            ranges: [{ offset: row.offset, length: row.length, unit: 'bytes' }],
            limitation: '偏移位于引擎扫描的检材字节流，不是宿主文件或设备的绝对物理地址',
          }),
          size: row.length,
          readable: true,
          ...(row.readFault ? { warning: badRead } : {}),
        }),
      );
      for (const row of rows) items.set(row.id, row);
      return { total: raw.total, items: rows, nextCursor: raw.nextCursor };
    }
    const start = Number(cursor ?? 0);
    invariant(
      Number.isSafeInteger(start) && start <= items.size,
      'RECOVERY_PAGE',
      '恢复结果页超出范围',
    );
    const end = start + PAGE_SIZE;
    return {
      items: [...items.values()].slice(start, end),
      total: items.size,
      nextCursor: end < items.size ? String(end) : null,
    };
  }

  private candidate(scanId: string, candidateId: string) {
    const { summary, items } = this.get(scanId);
    const item = items.get(candidateId);
    invariant(item?.readable, 'RECOVERY_MAPPING', '候选没有可读的数据映射，或不属于当前扫描');
    return { mode: summary.mode, item };
  }

  private async write(
    mode: RecoveryMode,
    scanId: string,
    candidateId: string,
    destination: string,
  ) {
    return this.query(
      'carve scans export',
      {
        scanId,
        options: {
          destination,
          task_id: randomUUID(),
          artifact_ids: mode === 'signature' ? [candidateId] : [],
          file_ids: mode === 'ntfs' ? [candidateId] : [],
        },
      },
      30 * 60_000,
    );
  }

  async export(scanId: string, candidateId: string, destination: string): Promise<RecoveryExport> {
    const { mode, item } = this.candidate(scanId, candidateId);
    const raw = await this.write(mode, scanId, candidateId, destination);
    const warnings = item.warning ? [item.warning] : [];
    const result =
      mode === 'ntfs'
        ? z.object({ files: fileResult }).parse(raw).files
        : artifactResult.parse(raw);
    if ('readFaults' in result && result.readFaults.readFaultsDetected) warnings.push(badRead);
    if ('syntheticArtifacts' in result && result.syntheticArtifacts) warnings.push(badRead);
    if ('reportError' in result && result.reportError) warnings.push(result.reportError);
    if (!result.reportPath) warnings.push('引擎未生成来源与哈希报告');
    if (result.recovered !== 1 || result.bytesWritten !== item.size)
      warnings.push('未导出候选的完整逻辑字节');
    return {
      recovered: result.recovered,
      failed: result.failed,
      bytesWritten: result.bytesWritten,
      reportPath: result.reportPath,
      warnings: [...new Set([...warnings, ...result.errors])],
    };
  }

  async preview(scanId: string, candidateId: string): Promise<RecoveryPreview> {
    const { mode, item } = this.candidate(scanId, candidateId);
    if (mode === 'signature') {
      const bytes = z
        .object({
          encoding: z.literal('hex'),
          data: z
            .string()
            .regex(/^(?:[0-9a-f]{2})*$/i)
            .max(PREVIEW_BYTES * 2),
        })
        .parse(
          await this.query('carve artifacts get', {
            scanId,
            artifactId: candidateId,
            maxBytes: PREVIEW_BYTES,
          }),
        );
      invariant(
        BigInt(bytes.data.length / 2) === minSize(item.size),
        'RECOVERY_SHORT_READ',
        '签名候选预览读取不完整',
      );
      return { hex: bytes.data, warning: item.warning };
    }
    invariant(
      BigInt(item.size) <= MAX_TEMP_BYTES,
      'RECOVERY_PREVIEW_SIZE',
      '文件系统候选超过 1 MiB，请导出后查看；预览不会生成大文件',
    );
    // Baseline has no filesystem-candidate byte API. Use its bounded recovery reader
    // on this small candidate in private scratch, never the live-file range reader.
    const scratch = await mkdtemp(join(this.scratchRoot, 'recovery-preview-'));
    try {
      const { files: result } = z
        .object({ files: fileResult })
        .parse(await this.write(mode, scanId, candidateId, scratch));
      invariant(
        result.recovered === 1 &&
          !result.failed &&
          result.reportPath &&
          result.bytesWritten === item.size,
        'RECOVERY_PREVIEW',
        result.errors[0] ?? '未能读取候选的完整逻辑字节',
      );
      assertInside(scratch, result.reportPath);
      const rows = (await readFile(result.reportPath, 'utf8')).trim().split('\n');
      invariant(rows.length === 2, 'RECOVERY_REPORT', '候选预览缺少明确的来源记录');
      const entry = z
        .object({
          output: z.string(),
          read_faults: z.object({ read_faults_detected: z.boolean() }),
        })
        .parse(JSON.parse(rows[1]));
      assertInside(scratch, entry.output);
      const metadata = await lstat(entry.output, { bigint: true });
      invariant(
        metadata.isFile() && metadata.size === BigInt(item.size),
        'RECOVERY_SHORT_READ',
        '候选预览长度不符',
      );
      const buffer = Buffer.alloc(Number(minSize(item.size)));
      const file = await open(entry.output, 'r');
      try {
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
        invariant(bytesRead === buffer.length, 'RECOVERY_SHORT_READ', '候选预览读取不完整');
        return {
          hex: buffer.toString('hex'),
          warning:
            [
              item.warning,
              entry.read_faults.read_faults_detected || result.readFaults.readFaultsDetected
                ? badRead
                : undefined,
            ]
              .filter(Boolean)
              .join('；') || undefined,
        };
      } finally {
        await file.close();
      }
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }
}

function minSize(size: string) {
  return BigInt(size) < BigInt(PREVIEW_BYTES) ? BigInt(size) : BigInt(PREVIEW_BYTES);
}

function assertInside(root: string, path: string) {
  const child = relative(root, path);
  invariant(
    child && !isAbsolute(child) && child !== '..' && !child.startsWith('..' + sep),
    'RECOVERY_REPORT',
    '预览输出不在独立临时目录内',
  );
}
