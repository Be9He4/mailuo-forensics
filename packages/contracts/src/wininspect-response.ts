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
    includeWarnings: z.literal(true).optional(),
  }),
  z.strictObject({
    operation: z.literal('response.blockedIps'),
    sessionId: z.uuid(),
  }),
  z.strictObject({
    operation: z.literal('response.quarantineList'),
    sessionId: z.uuid(),
  }),
  z.strictObject({
    operation: z.literal('response.pickFile'),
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
export const wiResponseTargetSchema = z.strictObject({
  targetRef: z.uuid(),
  label: text,
  actions: z.array(wiResponseConfirmedActionSchema).min(1).max(15),
});
export const wiResponseTargetsSchema = z.array(wiResponseTargetSchema).max(4096);
export type WiResponseTarget = z.infer<typeof wiResponseTargetsSchema>[number];
export const wiResponseInventoryWarningsSchema = z.array(text).max(128);
export type WiResponseTargetInventory = { targets: WiResponseTarget[]; warnings: string[] };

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

const ip = z.ipv4().or(z.ipv6());
const pathText = z.string().min(1).max(32766);
export const wiResponseBlockedIpsSchema = z.strictObject({
  rules: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        displayName: z.string(),
        owner: z.string(),
        direction: z.enum(['Inbound', 'Outbound']),
        normalizedIp: ip.nullable(),
        remoteAddresses: z.array(z.string()),
        enabled: z.boolean(),
        profile: z.string(),
        store: z.enum(['ActiveStore', 'PersistentStore']),
        storeSource: z.string(),
        storeType: z.string(),
      }),
    )
    .max(8192),
  cache: z.strictObject({ status: z.enum(['missing', 'unreadable', 'indexed']), ips: z.array(ip) }),
  mismatch: z.strictObject({
    cacheOnly: z.array(ip),
    systemOnly: z.array(ip),
    comparable: z.boolean(),
  }),
});
export const wiResponseQuarantineCopyNameSchema = z.string().regex(/^\d{17}_[a-f\d]{12}\.lwiq$/);
export const wiResponseQuarantineListSchema = z.strictObject({
  status: z.enum(['missing', 'indexed', 'inconsistent']),
  records: z.array(
    z.strictObject({
      id: z.string().regex(/^\d{17}_[a-f\d]{12}$/),
      original: pathText,
      sha256: wiWorkerSha256Schema,
      sizeBytes: sourceU64,
      attributes: sourceU64,
      indexedAt: z.iso.datetime({ offset: true }),
      contentVerified: z.literal(false),
    }),
  ),
  orphans: z.array(z.string().min(1).max(255)),
  missingCopies: z.array(wiResponseQuarantineCopyNameSchema),
});

export type WiResponseBlockedIps = z.infer<typeof wiResponseBlockedIpsSchema>;
export type WiResponseQuarantineList = z.infer<typeof wiResponseQuarantineListSchema>;
