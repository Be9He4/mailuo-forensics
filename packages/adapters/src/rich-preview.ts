import { open, unlink } from 'node:fs/promises';
import type { ReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { join, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { EvidenceRecord, NativeFileResult, RichPreviewInfo, FileProgress } from '@contracts';
import type { NativeEvidencePort, RichPreviewPort, RichPreviewAsset } from '@domain/ports';
import { invariant } from '@domain/errors';
import { initializePreviewCache, removePreviewCacheOwner } from './preview-cache';
const GiB = 1024n * 1024n * 1024n;
async function removeCopy(path: string) {
  try {
    await unlink(path);
  } catch (error) {
    if ((error as { code?: string }).code !== 'ENOENT') throw error;
  }
}
type Entry = {
  path: string;
  size: bigint;
  ready: boolean;
  released: boolean;
  streams: Set<ReadStream>;
  work?: Promise<NativeFileResult>;
  identity?: string;
  info?: RichPreviewInfo;
};
export function previewRange(
  range: string | null,
  size: bigint,
): { status: number; start: bigint; end: bigint } | null {
  if (!range) return { status: 200, start: 0n, end: size - 1n };
  const m = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!m || (!m[1] && !m[2]) || size === 0n) return null;
  let start = m[1] ? BigInt(m[1]) : size - BigInt(m[2]);
  if (start < 0n) start = 0n;
  let end = m[1] && m[2] ? BigInt(m[2]) : size - 1n;
  if (end >= size) end = size - 1n;
  if (start >= size || start > end) return null;
  return { status: 206, start, end };
}
const mime: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
};
export class RichPreviewAdapter implements RichPreviewPort {
  private entries = new Map<string, Entry>();
  private directory: string;
  private initializing?: Promise<string>;
  private readonly runId = randomUUID();
  constructor(
    private dataRoot: string,
    private native: NativeEvidencePort,
    private sources: () => EvidenceRecord[],
  ) {
    this.directory = join(dataRoot, 'rich-preview-cache', this.runId);
  }
  async open(
    id: string,
    evidence: EvidenceRecord,
    nodeId: string,
    signal: AbortSignal,
    progress: FileProgress,
  ): Promise<RichPreviewInfo> {
    signal.throwIfAborted();
    const context = await this.native.context(evidence, nodeId);
    signal.throwIfAborted();
    const size = BigInt(context.node.size),
      streamable = /\.(pdf|wav|mp3|mp4|webm|ogg|m4a|flac|mov|mkv|aac|avi|mpeg|mpg)$/i.test(
        context.node.name,
      );
    invariant(
      size <= (streamable ? 4n * GiB : 64n * 1024n * 1024n),
      'RICH_PREVIEW_SIZE',
      '文件超过该原类型预览的读取上限',
    );
    invariant(
      [...this.entries.values()].reduce((n, e) => n + e.size, 0n) + size <= 4n * GiB,
      'RICH_CACHE_LIMIT',
      '原类型预览缓存配额不足，请关闭旧预览',
    );
    invariant(!this.entries.has(id), 'RICH_PREVIEW_ID', '预览标识重复');
    const entry: Entry = {
      path: join(this.directory, `${id}.preview`),
      size,
      ready: false,
      released: false,
      streams: new Set(),
    };
    this.entries.set(id, entry);
    try {
      this.initializing ??= initializePreviewCache(this.dataRoot, this.runId);
      await this.initializing;
      signal.throwIfAborted();
      entry.work = this.native.export(
        evidence,
        nodeId,
        entry.path,
        this.sources(),
        signal,
        progress,
      );
      const result = await entry.work;
      signal.throwIfAborted();
      invariant(!entry.released, 'TASK_CANCELLED', '预览已关闭');
      invariant(
        result.outputVerified &&
          BigInt(result.bytes) === size &&
          /^[a-fA-F0-9]{64}$/.test(result.sha256),
        'RICH_COPY_VERIFY',
        '预览副本大小或哈希未核验通过',
      );
      const f = await open(entry.path, 'r');
      try {
        const s = await f.stat({ bigint: true });
        invariant(s.isFile() && s.size === size, 'RICH_COPY_CHANGED', '预览副本已变化');
        entry.identity = [s.dev, s.ino, s.size, s.mtimeNs].join(':');
      } finally {
        await f.close();
      }
      signal.throwIfAborted();
      entry.info = {
        id,
        caseId: evidence.caseId,
        evidenceId: evidence.id,
        name: result.node.name,
        size: size.toString(),
        source: result.source,
        sourceModifiedAt: result.node.modifiedAt,
        sha256: result.sha256,
        readBasis: 'verified-preview-copy',
      };
      entry.ready = true;
      return entry.info;
    } catch (error) {
      entry.ready = false;
      entry.released = true;
      try {
        await removeCopy(entry.path);
      } catch (cleanup) {
        throw new AggregateError([error, cleanup], '预览失败，临时副本清理失败');
      }
      this.entries.delete(id);
      throw error;
    }
  }
  async release(id: string) {
    const e = this.entries.get(id);
    if (!e) return;
    e.released = true;
    await Promise.all(
      [...e.streams].map((stream) =>
        stream.closed
          ? Promise.resolve()
          : new Promise<void>((done) => {
              stream.once('close', done);
              stream.destroy();
            }),
      ),
    );
    await e.work?.catch(() => {});
    await removeCopy(e.path);
    this.entries.delete(id);
  }
  async close() {
    for (const id of this.entries.keys()) await this.release(id);
    if (this.initializing) {
      await this.initializing;
      await removePreviewCacheOwner(this.directory);
      this.initializing = undefined;
    }
  }
  async asset(id: string, range: string | null, method: string): Promise<RichPreviewAsset> {
    const e = this.entries.get(id);
    const base = {
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'Accept-Ranges,Content-Range,Content-Length',
    };
    if (!e?.ready || e.released) return { status: 404, headers: base, body: null };
    if (method !== 'GET' && method !== 'HEAD') return { status: 405, headers: base, body: null };
    const selection = previewRange(range, e.size);
    if (!selection)
      return {
        status: 416,
        headers: { ...base, 'content-range': `bytes */${e.size}` },
        body: null,
      };
    const { status, start, end } = selection,
      length = e.size === 0n ? 0n : end - start + 1n;
    const headers: Record<string, string> = {
      ...base,
      'accept-ranges': 'bytes',
      'content-length': String(length),
      'content-type': mime[extname(e.info!.name).toLowerCase()] ?? 'application/octet-stream',
    };
    if (status === 206) headers['content-range'] = `bytes ${start}-${end}/${e.size}`;
    const file = await open(e.path, 'r');
    try {
      const s = await file.stat({ bigint: true });
      invariant(
        [s.dev, s.ino, s.size, s.mtimeNs].join(':') === e.identity,
        'RICH_COPY_CHANGED',
        '预览副本已变化，请重新准备',
      );
      if (method === 'HEAD' || length === 0n) {
        await file.close();
        return { status, headers, body: null };
      }
      const stream = file.createReadStream({
        start: Number(start),
        end: Number(end),
        autoClose: true,
      });
      e.streams.add(stream);
      stream.on('close', () => e.streams.delete(stream));
      return { status, headers, body: Readable.toWeb(stream) as ReadableStream<Uint8Array> };
    } catch (error) {
      await file.close().catch(() => {});
      throw error;
    }
  }
}
