import { z } from 'zod';
import {
  fileTimestampDisplaySchema,
  fileTimestampsSchema,
  type FileRecord,
  type FileTimestampDisplay,
  type TimestampDisplay,
} from '@contracts';
import { invariant } from '@domain/errors';

export const nativeNodeTimes = {
  timestamps: fileTimestampsSchema,
  timestampsOriginal: fileTimestampsSchema.optional(),
  timestampDisplay: fileTimestampDisplaySchema.optional(),
  timestampTimeZone: z.number().int().nonnegative().optional(),
  timestampUnconvertedFields: z.array(z.string()).optional(),
};
type NativeNodeTimes = z.infer<z.ZodObject<typeof nativeNodeTimes>>;

export function pageNodeDisplay(
  node: NativeNodeTimes,
  page?: TimestampDisplay,
): FileTimestampDisplay | undefined {
  if (!page) return node.timestampDisplay;
  const index = node.timestampTimeZone ?? (page.timeZones.length === 1 ? 0 : -1);
  const timeZone = page.timeZones[index];
  invariant(timeZone, 'ENGINE_SCHEMA', '原生时间条目的时区索引不属于当前页');
  const unconvertedFields = node.timestampUnconvertedFields ?? [];
  return {
    timeZone,
    unconvertedFields,
    unconvertedReason: unconvertedFields.length ? page.unconvertedReason : null,
  };
}

export function modifiedTime(
  node: NativeNodeTimes,
  display = node.timestampDisplay,
): Pick<
  FileRecord,
  | 'modifiedAt'
  | 'modifiedAtSource'
  | 'displayModifiedAt'
  | 'timestampDisplay'
  | 'timestampsOriginal'
  | 'timestampTimeZone'
  | 'timestampUnconvertedFields'
> {
  const modifiedAt = node.timestampsOriginal?.modified ?? node.timestamps.modified ?? '';
  const modifiedSource = node.timestampsOriginal?.modifiedSource ?? node.timestamps.modifiedSource;
  const unconverted = display?.unconvertedFields ?? node.timestampUnconvertedFields;
  return {
    modifiedAt,
    ...(modifiedAt &&
    (modifiedSource === 'ntfs-directory-index' || modifiedSource === 'ntfs-mft-file-name')
      ? { modifiedAtSource: modifiedSource }
      : {}),
    ...(display && node.timestamps.modified && !unconverted?.includes('modified')
      ? { displayModifiedAt: node.timestamps.modified }
      : {}),
    ...(display ? { timestampDisplay: display } : {}),
    ...(node.timestampsOriginal ? { timestampsOriginal: node.timestampsOriginal } : {}),
    ...(node.timestampTimeZone !== undefined ? { timestampTimeZone: node.timestampTimeZone } : {}),
    ...(unconverted?.length ? { timestampUnconvertedFields: unconverted } : {}),
  };
}
