import type { NativeReply as Reply } from '@domain/native-result';
import { randomUUID } from 'node:crypto';
import {
  contentStat,
  decodedText,
  dockerIndexStatus,
  driveLetterReport,
  engineModules,
  evidenceInfo,
  evidenceTree,
  imageMultiDigest,
  indexDeleteAck,
  indexMetaMatch,
  iosAuditReport,
  qrScanResult,
  ocrScanResult,
  type EvidenceInspectRequest,
} from '@contracts';
import { invariant } from '@domain/errors';
import { LovelyCarveSession } from './lovelycarve';
import { checkedNativeReply as checked } from './native-reply';

export const inspectCommands = {
  'evidence.info': 'images get',
  'evidence.multiHash': 'images hash',
  'evidence.driveLetters': 'images drive-letters list',
  'files.textPreview': 'files text get',
  'files.contentStat': 'files content get',
  'files.qrScan': 'files qr-codes scan',
  'files.ocrScan': 'files ocr scan',
  'files.tree': 'files tree list',
  'indexes.lookupMeta': 'indexes files lookup',
  'indexes.delete': 'indexes delete',
  'ios.audit': 'ios-backups audit',
  'evidence.dockerStatus': 'files docker get',
  'evidence.dockerBuild': 'files docker build',
} as const;
export type InspectSend = (
  command: string,
  args?: Record<string, unknown>,
  config?: {
    timeout?: number;
    includeImage?: false;
    force?: true;
  },
) => Promise<unknown>;

export async function queryEngineModules(
  cliPath: string,
  repoRoot?: string,
  scope?: { cwd: string; env: NodeJS.ProcessEnv },
) {
  const session = new LovelyCarveSession(cliPath, {
    timeoutMs: 15_000,
    requireV3: true,
    repoRoot,
    ...scope,
  });
  try {
    const descriptor = await session.request('system get');
    const modules = checked(engineModules, await session.request('system modules list'));
    return { descriptor, modules };
  } finally {
    await session.close();
  }
}

export async function runInspectTools(
  request: Extract<EvidenceInspectRequest, { operation: keyof typeof inspectCommands }>,
  send: InspectSend,
  context: {
    imageId: string;
    fileSize?: string;
    treeTarget?: { path: string } | { nodeId: string };
  },
) {
  const cmd = inspectCommands[request.operation];
  switch (request.operation) {
    case 'evidence.info': {
      const info = checked(evidenceInfo, await send(cmd));
      invariant(info.id === context.imageId, 'ENGINE_SCHEMA', '原生检材信息与当前会话不符');
      return info satisfies Reply<typeof request.operation>;
    }
    case 'evidence.multiHash': {
      const { algorithms, readFaultPolicy } = request;
      const result = checked(
        imageMultiDigest,
        await send(
          cmd,
          {
            algorithms,
            readFaultPolicy,
            taskId: randomUUID(),
          },
          { timeout: 30 * 60_000 },
        ),
      );
      for (const algo of algorithms)
        invariant(result[algo] !== null, 'ENGINE_SCHEMA', `原生哈希回执缺少 ${algo}`);
      invariant(
        readFaultPolicy !== 'strict' || !result.readFaultsDetected,
        'IMAGE_HASH_READ_FAULT',
        '严格读取检测到坏区，不能发布哈希',
      );
      return result satisfies Reply<typeof request.operation>;
    }
    case 'evidence.driveLetters':
      return checked(driveLetterReport, await send(cmd, {}, { timeout: 120_000 })) satisfies Reply<
        typeof request.operation
      >;
    case 'files.textPreview': {
      const data = checked(
        decodedText,
        await send(cmd, { nodeId: request.nodeId, maxBytes: request.maxBytes }),
      );
      return {
        ...data,
        truncated: BigInt(context.fileSize!) > BigInt(request.maxBytes),
      } satisfies Reply<typeof request.operation>;
    }
    case 'files.contentStat': {
      const data = checked(contentStat, await send(cmd, { nodeId: request.nodeId }));
      invariant(data.nodeId === request.nodeId, 'ENGINE_SCHEMA', '内容探针回执的节点不匹配');
      return data satisfies Reply<typeof request.operation>;
    }
    case 'files.qrScan':
      return checked(
        qrScanResult,
        await send(
          cmd,
          { nodeId: request.nodeId, expectedCount: request.expectedCount },
          { timeout: 120_000 },
        ),
      ) satisfies Reply<typeof request.operation>;
    case 'files.ocrScan':
      return checked(
        ocrScanResult,
        await send(cmd, { nodeId: request.nodeId }, { timeout: 120_000 }),
      ) satisfies Reply<typeof request.operation>;
    case 'files.tree': {
      const data = checked(
        evidenceTree,
        await send(
          cmd,
          {
            ...context.treeTarget,
            name: request.name,
            depth: request.depth,
            limit: request.limit,
          },
          { timeout: 120_000 },
        ),
      );
      invariant(data.items.length <= request.limit, 'ENGINE_SCHEMA', '目录树回执超过请求限额');
      return data satisfies Reply<typeof request.operation>;
    }
    case 'indexes.lookupMeta': {
      const { volId, metaAddr, metaAddrHigh, fullPath } = request.query;
      return checked(
        indexMetaMatch,
        await send(
          cmd,
          {
            query: {
              imageId: context.imageId,
              volId: BigInt(volId),
              metaAddr: BigInt(metaAddr),
              metaAddrHigh: BigInt(metaAddrHigh),
              fullPath,
            },
          },
          { includeImage: false },
        ),
      ) satisfies Reply<typeof request.operation>;
    }
    case 'indexes.delete':
      return checked(
        indexDeleteAck,
        await send(cmd, { volumeKey: request.volumeKey }, { force: true }),
      ) satisfies Reply<typeof request.operation>;
    case 'ios.audit':
      return checked(iosAuditReport, await send(cmd, {}, { timeout: 30 * 60_000 })) satisfies Reply<
        typeof request.operation
      >;
    case 'evidence.dockerStatus':
    case 'evidence.dockerBuild':
      return checked(
        dockerIndexStatus,
        await send(cmd, { rootId: request.rootId }, { timeout: 30 * 60_000 }),
      ) satisfies Reply<typeof request.operation>;
  }
}
