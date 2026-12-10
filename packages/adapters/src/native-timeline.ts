import type { NativeReply as Reply } from '@domain/native-result';
import {
  nativeUnsigned,
  timelineTypes,
  timelineBuckets,
  timelineRange,
  type TimelineRequest,
} from '@contracts';
import { invariant } from '@domain/errors';
import { checkedNativeReply } from './native-reply';
import { z } from 'zod';
import type {
  SynthesisNativeEvent,
  TimelineEvent,
  TimelineFilter,
  TimelinePage,
  TimelineStatus,
  UsnPage,
} from '@contracts';
import { parseLosslessJson } from '@domain/json';

const row = z.object({
  id: nativeUnsigned,
  oid: z.string(),
  dataType: z.union([z.literal(1), z.literal(3)]),
  tlTime: z.number().int(),
  fromApp: z.string(),
  tlFlag: z.string(),
  content: z.string(),
  extra: z.string(),
  deleted: z.boolean(),
});
const usn = z.object({
  usn: nativeUnsigned,
  fileRecord: nativeUnsigned,
  parentRecord: nativeUnsigned,
  timestamp: z.string().nullable(),
  reasons: z.array(z.string()),
  name: z.string(),
  fileAttributes: z.number().int().nonnegative(),
});
export const nativeTimelineStatus = z.object({
  status: z.enum(['buildRequired', 'running', 'stale', 'ready']),
  recordCount: nativeUnsigned,
  meta: z.object({ status: z.string(), error: z.string().nullish() }).nullish(),
});
export const nativeTimelineBuild = z
  .object({ status: z.enum(['success', 'cancelled']) })
  .passthrough();
export const nativeTimelineExport = z.object({
  outputPath: z.string(),
  recordCount: nativeUnsigned,
});
const sourceExtra = z.object({
  timestamp: z.string().nullish(),
  modifiedSource: z.enum(['ntfs-directory-index', 'ntfs-mft-file-name']).nullish(),
});
export function toTimelineStatus(raw: unknown, volumes: string[]): TimelineStatus {
  const { status, recordCount, meta } = nativeTimelineStatus.parse(raw);
  return {
    state: status,
    count: recordCount,
    volumes,
    detail:
      meta?.error ?? (meta?.status === 'cancelled' ? '上次构建已取消，结果不完整' : undefined),
  };
}
export function timelineQuery(filter: TimelineFilter, volumes: string[]) {
  return {
    start: filter.start ?? null,
    end: filter.end ?? null,
    time_zone_hours: 0,
    time_unit: 'second',
    from_apps: [],
    data_types: [],
    pairs: volumes.flatMap((volume) => [
      ...(filter.kind === 'usn' ? [] : [{ from_app: volume, data_type: 1 }]),
      ...(filter.kind === 'file' ? [] : [{ from_app: 'NTFS USN · ' + volume, data_type: 3 }]),
    ]),
    text: null,
    show_delete: true,
  };
}
function fileOrUsn(r: z.infer<typeof row>, evidenceId: string): TimelineEvent {
  const details = sourceExtra.parse(r.extra ? parseLosslessJson(r.extra) : {});
  const isFile = r.dataType === 1;
  return {
    id: r.id,
    sourceId: r.oid,
    evidenceId,
    kind: isFile ? 'file' : 'usn',
    epochSeconds: r.tlTime,
    originalTime: details.timestamp ?? undefined,
    modifiedAtSource: details.modifiedSource ?? undefined,
    source: r.fromApp,
    action: r.tlFlag,
    content: r.content,
    deleted: r.deleted,
    ...(isFile && /^ntfs:part:\d+:\d+$/.test(r.oid) ? { nodeId: r.oid } : {}),
  };
}
export function toTimelinePage(raw: unknown, evidenceId: string): TimelinePage {
  const page = z.object({ items: z.array(row), total: nativeUnsigned }).parse(raw);
  return { total: page.total, items: page.items.map((r) => fileOrUsn(r, evidenceId)) };
}
const synthesisRow = row.extend({
  dataType: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  tid: z.string().optional(),
});
const pluginExtra = z.object({
  recordId: nativeUnsigned.optional(),
  recordType: z.string().optional(),
  field: z.string().optional(),
});
export function toSynthesisNativePage(raw: unknown, evidenceId: string) {
  const { items, total } = z
    .object({ items: z.array(synthesisRow), total: nativeUnsigned })
    .parse(raw);
  return {
    total,
    items: items.map((event): SynthesisNativeEvent => {
      if (event.dataType !== 2)
        return fileOrUsn({ ...event, dataType: event.dataType }, evidenceId);
      const details = pluginExtra.parse(event.extra ? parseLosslessJson(event.extra) : {});
      return {
        ...details,
        kind: 'plugin',
        evidenceId,
        id: event.id,
        sourceId: event.oid,
        runId: event.tid || undefined,
        epochSeconds: event.tlTime,
        source: event.fromApp,
        action: event.tlFlag,
        content: event.content,
        deleted: event.deleted,
      };
    }),
  };
}
const snapshotMeta = z.object({
  startedMs: z.number().int(),
  finishedMs: z.number().int().nullish(),
  sourceFileWatermark: z.string(),
  sourceEventWatermark: z.string(),
});
export function synthesisNativeStatus(raw: unknown) {
  const status = toTimelineStatus(raw, []);
  const core = z.object({ meta: z.unknown().optional() }).parse(raw);
  const stamp =
    status.state === 'ready' ? JSON.stringify(snapshotMeta.parse(core.meta)) : undefined;
  return { status, stamp };
}

export function toUsnPage(raw: unknown): UsnPage {
  const result = z
    .object({
      items: z.array(usn),
      total: nativeUnsigned.nullish(),
      nextCursor: z.string().nullable(),
      truncated: z.boolean(),
      journalPresent: z.boolean().optional(),
    })
    .parse(raw);
  return { ...result, total: result.total ?? null, journalPresent: result.journalPresent ?? null };
}

export async function readTimelineStatistics(
  query: (command: string, args?: Record<string, unknown>) => Promise<unknown>,
  request: Extract<
    TimelineRequest,
    { operation: 'timeline.types' | 'timeline.buckets' | 'timeline.range' }
  >,
  volumes: string[],
) {
  const status = toTimelineStatus(await query('timeline get'), volumes);
  invariant(
    status.state === 'ready',
    'TIMELINE_NOT_READY',
    status.detail ?? '请建立或更新此检材的时间线',
  );
  switch (request.operation) {
    case 'timeline.types':
      return checkedNativeReply(timelineTypes, await query('timeline types list')) satisfies Reply<
        typeof request.operation
      >;
    case 'timeline.range':
      return checkedNativeReply(timelineRange, await query('timeline range get')) satisfies Reply<
        typeof request.operation
      >;
    case 'timeline.buckets':
      return checkedNativeReply(
        timelineBuckets,
        await query('timeline buckets list', {
          query: { ...timelineQuery(request.filter, volumes), time_unit: request.unit },
          limit: request.limit,
          offset: request.offset,
        }),
      ) satisfies Reply<typeof request.operation>;
  }
}
