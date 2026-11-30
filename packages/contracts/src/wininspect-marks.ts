import { z } from 'zod';

export const wiMarksErrors = z.enum([
  'WI_MARKS_MODE_FORBIDDEN',
  'WI_MARKS_CORRUPT',
  'WI_MARKS_PATH',
  'WI_MARKS_SIZE',
  'WI_MARKS_STALE',
  'WI_MARKS_IO',
  'WI_MARKS_UNAVAILABLE',
]);
export const wiMarkTags = ['Malicious', 'Suspicious', 'FalsePositive', 'Handled'] as const;
const tag = z.enum(wiMarkTags).nullable();
const note = z.string().max(2000);
const key = z
  .string()
  .max(96)
  .regex(/^case:[a-z_]+:(0|[1-9][0-9]*)$/);
export const wiMark = z
  .strictObject({
    key,
    category: z.string().min(1).max(64),
    object: z.string().min(1).max(512),
    tag,
    note,
    time: z.iso.datetime({ offset: true }).max(40),
  })
  .refine((mark) => mark.tag !== null || mark.note.trim() !== '');
export const wiMarksDocument = z
  .strictObject({
    version: z.literal('1.0.0'),
    sourceReportSha256: z.string().regex(/^[a-f0-9]{64}$/),
    marks: z.array(wiMark).max(500),
  })
  .refine(({ marks }) => new Set(marks.map((mark) => mark.key)).size === marks.length);
export const wiMarksMaxBytes = 4 * 1024 * 1024;
export const wiMarksAction = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('list') }),
  z
    .strictObject({
      kind: z.literal('save'),
      section: z.string().max(64),
      index: z.number().int().min(0).max(0xffffffff),
      tag,
      note,
    })
    .refine((mark) => mark.tag !== null || mark.note.trim() !== ''),
  z.strictObject({ kind: z.literal('delete'), key }),
]);
export type WiMark = z.infer<typeof wiMark>;
export type WiMarksDocument = z.infer<typeof wiMarksDocument>;
export type WiMarksAction = z.infer<typeof wiMarksAction>;
