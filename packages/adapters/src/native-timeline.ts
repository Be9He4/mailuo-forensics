import { z } from 'zod';
import type {
  TimelineEvent,
  TimelineFilter,
  TimelinePage,
  TimelineStatus,
  UsnPage,
} from '@contracts';
import { parseLosslessJson } from '@domain/json';

const unsigned = z
  .union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)])
  .transform(String);
const row = z.object({
  id: unsigned,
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
  usn: unsigned,
  fileRecord: unsigned,
  parentRecord: unsigned,
  timestamp: z.string().nullable(),
  reasons: z.array(z.string()),
  name: z.string(),
  fileAttributes: z.number().int().nonnegative(),
});
export const nativeTimelineStatus = z.object({
  status: z.enum(['buildRequired', 'running', 'stale', 'ready']),
  recordCount: unsigned,
  meta: z.object({ status: z.string(), error: z.string().nullish() }).nullish(),
});
export const nativeTimelineBuild = z
  .object({ status: z.enum(['success', 'cancelled']) })
  .passthrough();
export const nativeTimelineExport = z.object({ outputPath: z.string(), recordCount: unsigned });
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
export function toTimelinePage(raw: unknown, evidenceId: string): TimelinePage {
  const page = z.object({ items: z.array(row), total: unsigned }).parse(raw);
  return {
    total: page.total,
    items: page.items.map((r): TimelineEvent => {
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
    }),
  };
}
export function toUsnPage(raw: unknown): UsnPage {
  const result = z
    .object({
      items: z.array(usn),
      total: unsigned.nullish(),
      nextCursor: z.string().nullable(),
      truncated: z.boolean(),
      journalPresent: z.boolean().optional(),
    })
    .parse(raw);
  return { ...result, total: result.total ?? null, journalPresent: result.journalPresent ?? null };
}
