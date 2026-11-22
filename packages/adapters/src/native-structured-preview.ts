import {
  binaryPreviewSchema,
  ggufPreviewSchema,
  sourceRefSchema,
  vimSwapPreviewSchema,
  zipMemberMaxBytesSchema,
  zipMemberWireSchema,
  zipPreviewSchema,
  type NativeSource,
  type StructuredPreviewRequest,
  type StructuredPreviewResult,
  type ZipMemberPreview,
} from '@contracts';
import { AppError, invariant } from '@domain/errors';
import type { z } from 'zod';

export const structuredCommands = {
  'files.binary': 'files binary get',
  'files.gguf': 'files gguf get',
  'files.zip': 'files zip get',
  'files.zipMember': 'files zip members get',
  'files.vimSwap': 'files vim-swap get',
} as const satisfies Record<StructuredPreviewRequest['operation'], string>;

function checked<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    throw new AppError(
      'ENGINE_SCHEMA',
      `结构化预览返回不符合固定 CLI 契约：${parsed.error.message}`,
    );
  return parsed.data;
}

function decodeMember(raw: unknown, maxBytes: number): ZipMemberPreview {
  maxBytes = zipMemberMaxBytesSchema.parse(maxBytes);
  const wire = checked(zipMemberWireSchema, raw);
  const expected = wire.data.length / 2;
  invariant(expected <= maxBytes, 'ENGINE_SCHEMA', 'ZIP 成员响应超过请求的字节上限');
  const bytes = Buffer.from(wire.data, 'hex');
  invariant(bytes.length === expected, 'ENGINE_SCHEMA', 'ZIP 成员解码字节数与响应不符');
  let text: string;
  let utf8Replaced = false;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
    utf8Replaced = true;
  }
  return {
    ...wire,
    text,
    utf8Replaced,
    bytesRead: bytes.length,
    maxBytes,
    reachedLimit: bytes.length === maxBytes,
  };
}

export function readStructuredResult(
  request: StructuredPreviewRequest,
  raw: unknown,
  source: NativeSource,
  displayPath: string,
): StructuredPreviewResult {
  const { operation } = request;
  const member = operation === 'files.zipMember';
  const sourceRef = sourceRefSchema.parse({
    basis: 'logical-only',
    evidenceId: source.evidenceId,
    nodeId: source.nodeId,
    displayPath,
    partitionId: /^part:([0-9]+)$/.exec(source.view?.partition?.volumeKey ?? '')?.[1],
    memberPath: member ? request.memberPath : undefined,
    limitation: member
      ? '节点指向 ZIP 归档；成员路径位于该归档内。内容为解压后的有界字节，无宿主物理偏移。'
      : '定位至原生文件节点；报告中的偏移或地址属于文件格式，不是宿主物理偏移。',
  });
  const origin = { source, sourceRef };
  switch (operation) {
    case 'files.binary':
      return { ...origin, operation, data: checked(binaryPreviewSchema, raw) };
    case 'files.gguf':
      return { ...origin, operation, data: checked(ggufPreviewSchema, raw) };
    case 'files.zip':
      return { ...origin, operation, data: checked(zipPreviewSchema, raw) };
    case 'files.vimSwap':
      return { ...origin, operation, data: checked(vimSwapPreviewSchema, raw) };
    case 'files.zipMember':
      return { ...origin, operation, data: decodeMember(raw, request.maxBytes) };
  }
}
