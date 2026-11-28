import { z } from 'zod';
import { wiWorkerSha256Schema } from './wininspect-worker';
import { sourceU64 } from './source-ref';

export const wiModeSchema = z.enum(['read-only-case', 'live-collection', 'live-response']);
export type WiMode = z.infer<typeof wiModeSchema>;

// Explorer launches a local process; Regedit additionally writes HKCU LastKey.
export const wiResponseConfirmedActionSchema = z.enum([
  'kill_process',
  'clear_hidden',
  'disable_run_key',
  'disable_service',
  'stop_service',
  'enable_service',
  'disable_task',
  'enable_task',
  'delete_task',
  'block_ip',
  'unblock_ip',
  'quarantine_file',
  'restore_quarantine',
  'reveal_in_explorer',
  'open_regedit',
]);

export const wiResponseStatusSchema = z.enum([
  'no_change',
  'requested',
  'succeeded',
  'partial',
  'failed',
  'unconfirmed',
]);

// References are minted by the live-response backend. A UUID-shaped string alone
// authorizes nothing; the session must resolve it to a freshly verified target.
export const wiResponseRequestSchema = z.discriminatedUnion('operation', [
  z.strictObject({
    operation: z.literal('response.preflight'),
    sessionId: z.uuid(),
    targetRef: z.uuid(),
    action: wiResponseConfirmedActionSchema,
  }),
  z.strictObject({
    operation: z.literal('response.execute'),
    sessionId: z.uuid(),
    snapshotId: z.uuid(),
    fingerprint: wiWorkerSha256Schema,
  }),
  z.strictObject({
    operation: z.literal('response.readAudit'),
    runId: z.uuid().optional(),
  }),
  z.strictObject({
    operation: z.literal('response.targets'),
    sessionId: z.uuid(),
  }),
]);

export function wiResponseOperation(raw: unknown): string | undefined {
  if (typeof raw !== 'object' || raw === null || !Object.hasOwn(raw, 'operation')) return;
  const { operation } = raw as { operation: unknown };
  return typeof operation === 'string' && operation.startsWith('response.') ? operation : undefined;
}

const text = z.string().min(1).max(4096);
const instant = z.iso.datetime({ offset: true });
export const wiResponseHostSchema = z.strictObject({
  machineId: text,
  hostname: text,
  userSid: z
    .string()
    .regex(/^S-[0-9]+(?:-[0-9]+)+$/)
    .max(184),
  integrityRid: sourceU64,
  elevated: z.boolean(),
  executableSha256: wiWorkerSha256Schema,
});

const snapshotFields = {
  runId: z.uuid(),
  snapshotId: z.uuid(),
  fingerprint: wiWorkerSha256Schema,
  host: wiResponseHostSchema,
  action: wiResponseConfirmedActionSchema,
  targetRef: z.uuid(),
};
// Named facts transmit native identifiers, sizes, FILETIME and errors as text.
// The native backend owns the typed action-specific bindings used to recheck identity.
const facts = z.array(z.strictObject({ name: text, value: z.string().max(262144) })).max(128);
const backup = z.strictObject({ path: text, sha256: wiWorkerSha256Schema });
export const wiResponsePreflightSchema = z.strictObject({
  ...snapshotFields,
  observedAt: instant,
  expiresAt: instant,
  sourceTime: instant.nullable(),
  before: facts,
  impact: text,
  permissions: z.array(text).max(64),
  reversibility: text,
  plannedBackups: z.array(text).max(64),
});
export const wiResponseActionReceiptSchema = z.strictObject({
  ...snapshotFields,
  executedAt: instant,
  status: wiResponseStatusSchema,
  after: facts,
  backups: z.array(backup).max(64),
  residuals: z.array(text).max(128),
  detail: text,
  win32Error: sourceU64.optional(),
});
export type WiResponseHost = z.infer<typeof wiResponseHostSchema>;
export type WiResponsePreflight = z.infer<typeof wiResponsePreflightSchema>;
export type WiResponseActionReceipt = z.infer<typeof wiResponseActionReceiptSchema>;
export type WiResponseRequest = z.infer<typeof wiResponseRequestSchema>;

export const wiModeRequestSchema = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('wiMode.get') }),
  z.strictObject({ operation: z.literal('wiMode.inspect') }),
  z.strictObject({
    operation: z.literal('wiMode.select'),
    mode: z.enum(['read-only-case', 'live-collection']),
  }),
  z.strictObject({ operation: z.literal('wiMode.enter'), confirmed: wiResponseHostSchema }),
]);
export type WiModeRequest = z.infer<typeof wiModeRequestSchema>;
export const wiResponseTargetsSchema = z
  .array(
    z.strictObject({
      targetRef: z.uuid(),
      label: text,
      actions: z.array(wiResponseConfirmedActionSchema).min(1),
    }),
  )
  .max(4096);
export type WiResponseTarget = z.infer<typeof wiResponseTargetsSchema>[number];

export const wiResponseAuditEntrySchema = z
  .strictObject({
    runId: z.uuid(),
    mode: z.literal('live-response'),
    snapshot: wiResponsePreflightSchema,
    receipt: wiResponseActionReceiptSchema,
  })
  .refine(
    ({ runId, snapshot, receipt }) =>
      runId === snapshot.runId &&
      runId === receipt.runId &&
      snapshot.snapshotId === receipt.snapshotId &&
      snapshot.fingerprint === receipt.fingerprint &&
      snapshot.targetRef === receipt.targetRef &&
      snapshot.action === receipt.action &&
      JSON.stringify(snapshot.host) === JSON.stringify(receipt.host),
    '审计回执与预检快照不一致',
  );
export type WiResponseAuditEntry = z.infer<typeof wiResponseAuditEntrySchema>;
export type WiResponseAuditRead = {
  source: string;
  integrity: 'missing' | 'structurally-verified';
  entries: WiResponseAuditEntry[];
};
export type WiResponseExecution = {
  receipt: WiResponseActionReceipt;
} & ({ auditPersisted: true } | { auditPersisted: false; auditError: string });
