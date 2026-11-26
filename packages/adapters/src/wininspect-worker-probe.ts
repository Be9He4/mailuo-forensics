import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import {
  wiWorkerDescribeArg,
  wiWorkerDescriptorSchema,
  wiWorkerSha256Schema,
  type EngineStatus,
  type WiWorkerDescriptor,
} from '@contracts';
import { AppError, errorMessage, invariant } from '@domain/errors';
import { parseWiWorkerJson } from './wininspect-worker-stream';

export type WinInspectWorkerArtifact = { path: string; sha256: string };

export async function verifyWinInspectWorkerArtifact(artifact: WinInspectWorkerArtifact) {
  invariant(
    isAbsolute(artifact.path) && wiWorkerSha256Schema.safeParse(artifact.sha256).success,
    'WI_WORKER_BUILD',
    '缺少有效的 Worker 固定产物记录',
  );
  invariant(
    (await lstat(artifact.path)).isFile(),
    'WI_WORKER_BUILD',
    '固定 Worker 产物须为普通文件',
  );
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(artifact.path)) hash.update(bytes);
  const digest = hash.digest('hex');
  invariant(digest === artifact.sha256, 'WI_WORKER_CHANGED', '固定 Worker SHA-256 不匹配');
  return digest;
}

type DescribeExec = (
  exe: string,
  args: string[],
  options: {
    encoding: 'buffer';
    maxBuffer: number;
    timeout: number;
    windowsHide: true;
    shell: false;
  },
  callback: (error: Error | null, stdout: Buffer) => void,
) => unknown;

export async function probeWinInspectWorker(
  artifact: WinInspectWorkerArtifact,
  {
    platform = process.platform,
    execute = execFile as DescribeExec,
    timeoutMs = 15000,
  }: { platform?: string; execute?: DescribeExec; timeoutMs?: number } = {},
): Promise<EngineStatus & { descriptor?: WiWorkerDescriptor; errorCode?: string }> {
  const base = { id: 'wininspect-worker', name: 'LovelyWinInspect Console Worker' };
  if (platform !== 'win32')
    return { ...base, state: 'unsupported', detail: '当前平台不支持 Windows Console Worker' };
  try {
    await verifyWinInspectWorkerArtifact(artifact);
    const maxBuffer = 65536;
    const stdout = await new Promise<Buffer>((resolve, reject) =>
      execute(
        artifact.path,
        [wiWorkerDescribeArg],
        {
          encoding: 'buffer',
          maxBuffer,
          timeout: timeoutMs,
          windowsHide: true,
          shell: false,
        },
        (error, output) => (error ? reject(error) : resolve(output)),
      ),
    );
    invariant(stdout.byteLength <= maxBuffer, 'WI_WORKER_PROTOCOL', 'Worker 描述超过 64 KiB');
    const line = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
      .decode(stdout)
      .replace(/\r?\n$/, '');
    invariant(!/[\r\n]/.test(line), 'WI_WORKER_PROTOCOL', 'Worker 描述必须是单行 JSON');
    const result = wiWorkerDescriptorSchema.safeParse(parseWiWorkerJson(line));
    invariant(result.success, 'WI_WORKER_PROTOCOL', 'Worker 描述字段无效或声明了未授权的能力');
    invariant(result.data.platform === platform, 'WI_WORKER_PROTOCOL', 'Worker 声明的平台不匹配');
    invariant(
      result.data.capabilities.collect && result.data.stages.length > 0,
      'WI_WORKER_PROTOCOL',
      'Worker 必须支持采集并声明至少一个阶段',
    );
    return {
      ...base,
      state: 'available',
      descriptor: result.data,
      detail: '固定产物 SHA-256 与能力握手通过；未执行采集，不代表各采集源已验收',
    };
  } catch (e) {
    return {
      ...base,
      state: 'unavailable',
      errorCode: e instanceof AppError ? e.code : 'WI_WORKER_PROBE',
      detail: 'Worker 能力探测未通过：' + errorMessage(e),
    };
  }
}
