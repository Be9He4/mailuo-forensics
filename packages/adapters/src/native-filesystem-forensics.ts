import {
  dirStatsSchema,
  ext4JournalBlocksSchema,
  ext4JournalSchema,
  sourceRefSchema,
  sourceU64,
  streamMaxBytes,
  streamWireSchema,
  streamsSchema,
  type SourceRef,
} from '@contracts';
import { AppError, invariant } from '@domain/errors';
import type { z } from 'zod';

export const filesystemForensicsCommands = {
  'files.streams': 'files streams list',
  'files.streamPreview': 'files streams get',
  'files.streamExport': 'files streams export',
  'files.dirStats': 'files stats get',
  'files.ext4Journal': 'files ext4-journal get',
  'files.ext4JournalBlocks': 'files ext4-journal blocks list',
} as const;

function checked<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    throw new AppError(
      'ENGINE_SCHEMA',
      `文件系统取证响应不符合固定 CLI 契约：${parsed.error.message}`,
    );
  return parsed.data;
}

export const readStreamExportBytes = (raw: unknown) => checked(sourceU64, integer(raw));
const integer = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;

function fields(raw: unknown, ...keys: string[]) {
  const result = { ...object(raw) };
  for (const key of keys) if (key in result) result[key] = integer(result[key]);
  return result;
}
function object(raw: unknown): Record<string, unknown> {
  invariant(
    raw && typeof raw === 'object' && !Array.isArray(raw),
    'ENGINE_SCHEMA',
    '原生取证响应应为对象',
  );
  return raw as Record<string, unknown>;
}
function map(raw: unknown, fn: (value: unknown) => unknown) {
  invariant(Array.isArray(raw), 'ENGINE_SCHEMA', '原生取证响应应为数组');
  return raw.map(fn);
}
export const readStreams = (raw: unknown) =>
  checked(
    streamsSchema,
    map(raw, (row) => fields(row, 'size')),
  );
export function readDirStats(raw: unknown) {
  const stats = fields(raw, 'fileCount', 'dirCount', 'totalBytes');
  stats.extensions = map(stats.extensions, (row) => fields(row, 'count', 'bytes'));
  stats.largestFiles = map(stats.largestFiles, (row) => {
    const entry = object(row);
    return { ...entry, node: fields(entry.node, 'size', 'inode') };
  });
  return checked(dirStatsSchema, stats);
}
const block = (row: unknown) => fields(row, 'sequence', 'fsBlock', 'journalOffset');
export function readExt4Journal(raw: unknown) {
  const journal = fields(raw, 'blockSize', 'transactions');
  journal.blocks = map(journal.blocks, block);
  journal.revoked = map(journal.revoked, integer);
  return checked(ext4JournalSchema, journal);
}
export function readExt4JournalBlocks(raw: unknown) {
  const page = fields(raw, 'blockSize', 'transactions', 'revokedTotal', 'total');
  page.items = map(page.items, block);
  return checked(ext4JournalBlocksSchema, page);
}
export function readStreamPreview(raw: unknown, maxBytes: number, sourceRef: SourceRef) {
  maxBytes = streamMaxBytes.parse(maxBytes);
  const wire = checked(streamWireSchema, raw);
  invariant(wire.data.length / 2 <= maxBytes, 'ENGINE_SCHEMA', '数据流响应超过请求的字节上限');
  const bytes = Buffer.from(wire.data, 'hex');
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
    bytesRead: String(bytes.length),
    maxBytes,
    reachedLimit: bytes.length === maxBytes,
    sourceRef: sourceRefSchema.parse(sourceRef),
  };
}
