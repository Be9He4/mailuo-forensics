import { z } from 'zod';

const seconds = z.number().int().min(-62135596800).max(253402300799);
export const timelineFilter = z
  .object({
    start: seconds.optional(),
    end: seconds.optional(),
    kind: z.enum(['file', 'usn']).optional(),
  })
  .refine(
    (value) => value.start === undefined || value.end === undefined || value.start <= value.end,
    { message: '起始时间不得晚于结束时间' },
  );
export type TimelineFilter = z.infer<typeof timelineFilter>;
const evidenceId = z.string().uuid();
const volume = z.string().regex(/^part:\d+$/);
export const timelineRequests = [
  z.object({ operation: z.literal('timeline.status'), evidenceId }),
  z.object({ operation: z.literal('timeline.build'), evidenceId }),
  z.object({
    operation: z.literal('timeline.page'),
    evidenceId,
    filter: timelineFilter,
    page: z.number().int().min(0).max(1000000),
    pageSize: z.number().int().min(1).max(100),
  }),
  z.object({
    operation: z.literal('timeline.export'),
    evidenceId,
    filter: timelineFilter,
    destination: z.string().min(1).max(4096),
  }),
  z.object({
    operation: z.literal('timeline.locate'),
    evidenceId,
    nodeId: z
      .string()
      .regex(/^ntfs:part:\d+:\d+$/)
      .max(128),
  }),
  z.object({
    operation: z.literal('timeline.usn'),
    evidenceId,
    volume,
    cursor: z.string().max(4096).optional(),
  }),
] as const;
export type TimelineRequest = z.infer<(typeof timelineRequests)[number]>;
export type TimelineStatus = {
  state: 'buildRequired' | 'running' | 'stale' | 'ready';
  volumes: string[];
  count: string;
  detail?: string;
};
export type TimelineEvent = {
  id: string;
  sourceId: string;
  evidenceId: string;
  kind: 'file' | 'usn';
  epochSeconds: number;
  originalTime?: string;
  modifiedAtSource?: 'ntfs-directory-index' | 'ntfs-mft-file-name';
  source: string;
  action: string;
  content: string;
  deleted: boolean;
  nodeId?: string;
};
export type TimelinePage = { items: TimelineEvent[]; total: string };
export type UsnRecord = {
  usn: string;
  fileRecord: string;
  parentRecord: string;
  timestamp: string | null;
  reasons: string[];
  name: string;
  fileAttributes: number;
};
export type UsnPage = {
  items: UsnRecord[];
  total: string | null;
  nextCursor: string | null;
  truncated: boolean;
  journalPresent: boolean | null;
};
