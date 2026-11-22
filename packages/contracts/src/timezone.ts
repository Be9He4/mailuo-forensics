import { z } from 'zod';

const zoneName = z.string().min(1);
export const timezoneInputSchema = zoneName
  .max(255)
  .refine((zone) => !/[\s\p{Cc}\p{Cf}]/u.test(zone), '时区不能包含空白或控制字符');
export const timezoneScopeSchema = z.enum(['session', 'image', 'case']);

export const timezoneSelectionSchema = z
  .object({
    zone: zoneName,
    source: z.string().min(1),
    configuration: z.string().optional(),
    volumeKey: z.string().optional(),
    warnings: z.array(z.string()),
  })
  .passthrough();
export const timezoneCandidateSchema = timezoneSelectionSchema;
// The native response identifies unresolved volumes by key; diagnostics live in warnings.
export const timezoneUnresolvedVolumeSchema = z.string().min(1);
export const timezoneStateSchema = z
  .object({
    effective: timezoneSelectionSchema,
    candidates: z.array(timezoneCandidateSchema),
    unresolvedVolumes: z.array(timezoneUnresolvedVolumeSchema),
    sessionDefault: zoneName.nullable(),
    policy: zoneName,
    warnings: z.array(z.string()).optional(),
  })
  .passthrough();
export const timezoneSavedSchema = z
  .object({
    zone: zoneName,
    scope: timezoneScopeSchema,
    saved: z.literal(true),
  })
  .passthrough();

export const timestampDisplaySchema = z
  .object({
    timeZones: z.array(timezoneSelectionSchema).min(1),
    unconvertedReason: z.string(),
  })
  .passthrough();
export const fileTimestampDisplaySchema = z
  .object({
    timeZone: timezoneSelectionSchema,
    unconvertedFields: z.array(z.string()),
    unconvertedReason: z.string().nullable(),
  })
  .passthrough();
export const fileTimestampsSchema = z
  .object({
    modified: z.string().nullable().optional(),
    accessed: z.string().nullable().optional(),
    created: z.string().nullable().optional(),
    mftChanged: z.string().nullable().optional(),
    birth: z.string().nullable().optional(),
    modifiedSource: z.string().nullable().optional(),
  })
  .passthrough();

export type TimezoneSelection = z.infer<typeof timezoneSelectionSchema>;
export type TimezoneCandidate = z.infer<typeof timezoneCandidateSchema>;
export type TimezoneUnresolvedVolume = z.infer<typeof timezoneUnresolvedVolumeSchema>;
export type TimezoneState = z.infer<typeof timezoneStateSchema>;
export type TimezoneScope = z.infer<typeof timezoneScopeSchema>;
export type TimezoneSaved = z.infer<typeof timezoneSavedSchema>;
export type TimestampDisplay = z.infer<typeof timestampDisplaySchema>;
export type FileTimestampDisplay = z.infer<typeof fileTimestampDisplaySchema>;
export type FileTimestamps = z.infer<typeof fileTimestampsSchema>;
