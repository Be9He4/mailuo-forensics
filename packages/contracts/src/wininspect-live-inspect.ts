import { z } from 'zod';

export const wiLiveVersion = '1.0.0';
export const wiLiveCapabilities = z.strictObject({
  version: z.literal(wiLiveVersion),
  processModules: z.literal(true),
  fileBrowser: z.literal(true),
});
export const wiLiveErrors = z.enum([
  'WI_LIVE_MODE_FORBIDDEN',
  'WI_LIVE_UNAVAILABLE',
  'WI_LIVE_PATH',
  'WI_LIVE_IDENTITY',
  'WI_LIVE_PROTOCOL',
  'WI_LIVE_WORKER',
  'WI_LIVE_STALE',
  'WI_LIVE_BUSY',
]);
const host = z.string().min(1).max(255);
const time = z.iso.datetime({ offset: true }).max(40);
const path = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => !value.includes('\0'));
const pid = z.number().int().min(5).max(0xffffffff);
const u64 = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,19})$/)
  .refine((v) => v.length < 20 || v <= '18446744073709551615');
const entry = z.strictObject({
  path,
  name: z.string().min(1).max(4096),
  directory: z.boolean(),
  sizeBytes: u64,
  attributes: z.number().int().min(0).max(0xffffffff),
  label: z.string().max(128),
});
const section = z.strictObject({
  name: z.string().max(32),
  virtualBytes: u64,
  rawBytes: u64,
  entropy: z.number().min(0).max(8),
  executable: z.boolean(),
  writable: z.boolean(),
});
const pe = z.strictObject({
  machine: z.string().max(64),
  is64: z.boolean(),
  dll: z.boolean(),
  driver: z.boolean(),
  dotnet: z.boolean(),
  subsystem: z.string().max(64),
  timestamp: time.nullable(),
  entryPoint: u64,
  imageBase: u64,
  overlayBytes: u64,
  hasSignatureBlob: z.boolean(),
  sections: z.array(section).max(96),
  highEntropySections: z.array(section).max(96),
  imports: z
    .array(
      z.strictObject({
        library: z.string().max(256),
        functions: z.array(z.string().max(256)).max(256),
      }),
    )
    .max(128),
  sensitiveImports: z.array(z.string().max(256)).max(128),
  importsTruncated: z.boolean(),
});
export const wiLiveRequest = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('probe') }),
  z.strictObject({ kind: z.literal('process-modules'), host, pid, startTime: time }),
  z.strictObject({ kind: z.literal('fs-roots') }),
  z.strictObject({ kind: z.literal('fs-list'), dir: path, showHidden: z.boolean() }),
  z.strictObject({
    kind: z.literal('fs-search'),
    root: path,
    name: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .refine((s) => !s.includes('\0')),
    showHidden: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('fs-preview'), path }),
]);
const version = z.literal(wiLiveVersion);
const listing = {
  version,
  entries: z.array(entry).max(250),
  limitReached: z.boolean(),
  skipped: z.number().int().min(0).max(10_000),
};
export const wiLiveResult = z.discriminatedUnion('kind', [
  z
    .strictObject({
      kind: z.literal('probe'),
      available: z.boolean(),
      detail: z.string().max(1200),
      host: host.optional(),
    })
    .refine((value) => value.available === (value.host !== undefined)),
  z.strictObject({
    kind: z.literal('process-modules'),
    version,
    host,
    pid,
    startTime: time,
    limitReached: z.boolean(),
    modules: z
      .array(
        z.strictObject({
          path,
          baseAddress: u64,
          imageBytes: u64,
          fileBytes: u64.nullable(),
        }),
      )
      .max(250),
  }),
  z.strictObject({ kind: z.literal('fs-roots'), ...listing }),
  z.strictObject({ kind: z.literal('fs-list'), ...listing }),
  z.strictObject({ kind: z.literal('fs-search'), ...listing }),
  z.strictObject({
    kind: z.literal('fs-preview'),
    version,
    path,
    sizeBytes: u64,
    text: z.string().max(131072).nullable(),
    hex: z
      .string()
      .max(16384)
      .regex(/^(?:[0-9a-f]{2})*$/),
    truncated: z.boolean(),
    pe: pe.nullable(),
    peStatus: z.enum(['parsed', 'not-pe', 'invalid', 'size-limit']),
  }),
]);
export type WiLiveRequest = z.infer<typeof wiLiveRequest>;
export type WiLiveResult = z.infer<typeof wiLiveResult>;

export function wiOperation(raw: unknown, operation: string) {
  return (
    typeof raw === 'object' && raw !== null && 'operation' in raw && raw.operation === operation
  );
}
