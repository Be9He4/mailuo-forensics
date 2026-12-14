import { assistantRequests } from './assistant';
export * from './assistant';
import { memoryRequests } from './memory';
export * from './collector-bundle';
import { caseSystemRequests } from './native-case-system';
import { nativeMountDiskRequests } from './native-mount-disks';
export * from './native-mount-disks';
export * from './native-case-system';
import { raidCryptoRequests } from './raid-crypto';
export * from './raid-crypto';
import { z } from 'zod';
import { sqliteFailureSchema, sqliteFormatHintSchema, sqliteKeySchema } from './sqlite-preview';
import { csvDelimiterSchema } from './csv-preview';
import { wiLiveRequest } from './wininspect-live-inspect';
import { wiMarksAction } from './wininspect-marks';
export * from './wininspect-live-inspect';
export * from './wininspect-marks';
import { wiOfflineFormat, wiReferenceTime } from './wininspect-offline';
export * from './csv-preview';
import { structuredPreviewRequests } from './structured-preview';
export * from './structured-preview';
export * from './sqlite-preview';
export * from './realm-preview';
export * from './rich-preview';
export * from './case-runtime';
export * from './bcp';
import { deliverySections } from './delivery';
export * from './delivery';
import { browseToolsRequests } from './browse-tools';
export * from './browse-tools';
import { caseFactsRequests } from './case-facts';
import { evidenceInspectRequests } from './evidence-inspect';
export * from './evidence-inspect';
export * from './native-media';
export * from './case-facts';
export * from './native-unsigned';
import { timelineRequests } from './timeline';
export * from './timeline';
import { recoveryRequests } from './recovery';
export * from './recovery';
import { nativeExportRequests } from './native-exports';
export * from './native-exports';
import {
  timezoneInputSchema,
  timezoneScopeSchema,
  type FileTimestampDisplay,
  type FileTimestamps,
  type TimestampDisplay,
} from './timezone';
export * from './timezone';
import { filesystemForensicsRequests } from './filesystem-forensics';
export * from './filesystem-forensics';
import {
  pluginAnalysisRequests,
  type PluginAnalysisInput,
  type PluginAnalysisRequest,
} from './plugins-analysis';
export * from './plugins-analysis';

import { reportSections, type ReportSection } from './report-sections';
export * from './report-sections';
import { investigationRequests } from './investigation';
import { synthesisRequests } from './synthesis';
export * from './synthesis';
import { reportExportRequest } from './reports';
export * from './investigation';
export * from './reports';

export const protocolVersion = '1.0.0';
export const idSchema = z.string().uuid();
export const relativePathSchema = z.string().max(4096).default('');
import { wechatWorkflowRequests } from './wechat-workflow';
export * from './wechat-workflow';
const historyPage = {
  evidenceId: idSchema,
  page: z.number().int().min(0).default(0),
  pageSize: z.number().int().min(1).max(100).default(10),
};
const historyDetail = { evidenceId: idSchema, id: idSchema };
export const requestSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('workspace.bootstrap') }),
  z.object({ operation: z.literal('workspace.cases') }),
  z.object({ operation: z.literal('workspace.caseData'), caseId: idSchema }),
  z.object({ operation: z.literal('tasks.list') }),
  z.object({ operation: z.literal('files.operationSummaries'), ...historyPage }),
  z.object({ operation: z.literal('evidence.operationSummaries'), ...historyPage }),
  z.object({ operation: z.literal('files.operationDetail'), ...historyDetail }),
  z.object({ operation: z.literal('evidence.operationDetail'), ...historyDetail }),
  z.object({
    operation: z.literal('exports.items'),
    ...historyPage,
    id: idSchema,
    section: z.enum(['items', 'directories', 'issues']).default('items'),
  }),
  ...wechatWorkflowRequests,
  ...investigationRequests,
  ...synthesisRequests,
  reportExportRequest,
  ...nativeMountDiskRequests,
  ...caseSystemRequests,
  z.object({ operation: z.literal('bookmarks.list'), caseId: idSchema }),
  z.object({
    operation: z.literal('bookmarks.export'),
    caseId: idSchema,
    bookmarkIds: z.array(idSchema).min(1),
    destination: z.string().min(1).max(4096),
  }),
  z.object({
    operation: z.literal('bookmarks.save'),
    caseId: idSchema,
    evidenceId: idSchema,
    note: z.string().trim().max(500),
    target: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('file'), nodeId: z.string().min(1).max(4096) }),
      z.object({
        kind: z.literal('searchHit'),
        searchId: idSchema,
        hit: z.string().min(1).max(4096),
      }),
    ]),
  }),
  z.object({
    operation: z.literal('bookmarks.note'),
    caseId: idSchema,
    bookmarkId: idSchema,
    note: z.string().trim().max(500),
  }),
  z.object({ operation: z.literal('bookmarks.remove'), caseId: idSchema, bookmarkId: idSchema }),
  z.object({
    operation: z.literal('bookmarks.locate'),
    caseId: idSchema,
    evidenceId: idSchema,
    bookmarkId: idSchema,
  }),
  ...timelineRequests,
  ...browseToolsRequests,
  ...caseFactsRequests,
  ...evidenceInspectRequests,
  ...raidCryptoRequests,
  ...assistantRequests,
  ...memoryRequests,
  ...recoveryRequests,
  ...nativeExportRequests,
  ...structuredPreviewRequests,
  ...filesystemForensicsRequests,
  ...pluginAnalysisRequests,
  z.object({ operation: z.literal('timezones.get'), evidenceId: idSchema }),
  z.object({
    operation: z.literal('timezones.set'),
    evidenceId: idSchema,
    zone: timezoneInputSchema,
    scope: timezoneScopeSchema.optional(),
  }),
  z.object({
    operation: z.literal('files.get'),
    evidenceId: idSchema,
    path: z.string().min(1).max(4096),
  }),
  z.object({
    operation: z.literal('files.csv'),
    evidenceId: idSchema,
    path: z.string().min(1).max(4096),
    delimiter: csvDelimiterSchema.default('auto'),
  }),
  z.object({ operation: z.literal('bcp.catalog'), evidenceId: idSchema }),
  z.object({
    operation: z.literal('bcp.rows'),
    evidenceId: idSchema,
    snapshotId: idSchema,
    code: z.string().min(1).max(256),
    cursor: idSchema.nullable().optional(),
  }),
  z.object({ operation: z.literal('cases.runtime'), caseId: idSchema }),
  z.object({ operation: z.literal('cases.open'), caseId: idSchema }),
  z.object({ operation: z.literal('cases.close'), caseId: idSchema }),
  z.object({ operation: z.literal('cases.archive'), caseId: idSchema }),
  z.object({ operation: z.literal('cases.restore'), caseId: idSchema }),
  z.object({ operation: z.literal('evidence.detach'), caseId: idSchema, evidenceId: idSchema }),
  z.object({ operation: z.literal('cases.nativeOpen'), caseId: idSchema, evidenceId: idSchema }),
  z.object({
    operation: z.literal('cases.nativeLock'),
    caseId: idSchema,
    evidenceId: idSchema,
    locked: z.boolean(),
  }),
  z.object({ operation: z.literal('delivery.prepare'), caseId: idSchema }),
  z.object({
    operation: z.literal('delivery.page'),
    caseId: idSchema,
    snapshotId: idSchema,
    section: z.enum(deliverySections),
    page: z.number().int().min(0).max(10000000).default(0),
    pageSize: z.number().int().min(1).max(100).default(50),
  }),
  z.object({
    operation: z.literal('delivery.export'),
    caseId: idSchema,
    snapshotId: idSchema,
    destination: z.string().min(1).max(4096),
  }),
  z.object({
    operation: z.literal('workspace.get'),
    includeStatic: z.boolean().optional(),
    taskDetails: z.boolean().optional(),
  }),
  z.object({
    operation: z.literal('evidence.hash'),
    evidenceId: idSchema,
    scope: z.enum(['source-file', 'logical-disk']),
  }),
  z.object({ operation: z.literal('cases.create'), name: z.string().trim().min(1).max(120) }),
  z.object({
    operation: z.literal('cases.rename'),
    caseId: idSchema,
    name: z.string().trim().min(1).max(120),
  }),
  z.object({
    operation: z.literal('evidence.addDirectory'),
    caseId: idSchema,
    path: z.string().min(1).max(4096),
  }),
  z.object({
    operation: z.literal('evidence.addNative'),
    caseId: idSchema,
    path: z.string().min(1).max(4096),
  }),
  z.object({ operation: z.literal('evidence.closeNative'), evidenceId: idSchema }),
  z.object({ operation: z.literal('bitlocker.status'), evidenceId: idSchema }),
  z.object({
    operation: z.literal('bitlocker.select'),
    evidenceId: idSchema,
    partitionId: z.number().int().min(0).max(255),
  }),
  z.object({
    operation: z.literal('bitlocker.unlock'),
    evidenceId: idSchema,
    partitionId: z.number().int().min(0).max(255),
    recoveryPassword: z.string().regex(/^(?:\d{6}-){7}\d{6}$/),
  }),
  z.object({ operation: z.literal('ios.status'), evidenceId: idSchema }),
  z.object({
    operation: z.literal('ios.unlock'),
    evidenceId: idSchema,
    password: z.string().max(4096),
  }),
  z.object({
    operation: z.literal('ios.view'),
    evidenceId: idSchema,
    view: z.enum(['original', 'ios-unlocked']),
  }),
  z.object({
    operation: z.literal('files.list'),
    evidenceId: idSchema,
    path: relativePathSchema,
    page: z.number().int().min(0).default(0),
    pageSize: z.number().int().min(1).max(500).default(100),
    cursor: z.string().max(16384).nullable().optional(),
  }),
  z.object({
    operation: z.literal('files.preview'),
    evidenceId: idSchema,
    path: z.string().min(1).max(4096),
    offset: z.string().regex(/^\d+$/).default('0'),
    length: z.number().int().min(1).max(65536).default(16384),
  }),
  z.object({
    operation: z.literal('files.richPrepare'),
    evidenceId: idSchema,
    path: z.string().min(1).max(4096),
  }),
  z.object({ operation: z.literal('files.richRelease'), caseId: idSchema, previewId: idSchema }),
  z.object({
    operation: z.literal('files.realmSchema'),
    evidenceId: idSchema,
    path: z.string().min(1).max(4096),
  }),
  z.object({
    operation: z.literal('files.realmRows'),
    evidenceId: idSchema,
    path: z.string().min(1).max(4096),
    tableNumber: z
      .string()
      .regex(/^\d+$/)
      .refine((v) => BigInt(v) <= 18446744073709551615n),
    offset: z
      .string()
      .regex(/^\d+$/)
      .refine((v) => BigInt(v) <= 18446744073709551615n)
      .default('0'),
    pageSize: z.number().int().min(1).max(500).default(50),
  }),
  z.object({
    operation: z.literal('files.sqliteSchema'),
    evidenceId: idSchema,
    path: z.string().min(1).max(4096),
    key: sqliteKeySchema.optional(),
    formatHint: sqliteFormatHintSchema.optional(),
  }),
  z.object({
    operation: z.literal('files.sqliteRecovery'),
    evidenceId: idSchema,
    path: z.string().min(1).max(4096),
    key: sqliteKeySchema.optional(),
    formatHint: sqliteFormatHintSchema.optional(),
  }),
  z.object({
    operation: z.literal('files.sqliteRows'),
    evidenceId: idSchema,
    path: z.string().min(1).max(4096),
    table: z.string().min(1).max(4096),
    offset: z
      .string()
      .regex(/^\d+$/)
      .refine((v) => BigInt(v) <= 9223372036854775807n)
      .default('0'),
    pageSize: z.number().int().min(1).max(1000).default(50),
    orderBy: z.string().max(4096).optional(),
    descending: z.boolean().default(false),
    key: sqliteKeySchema.optional(),
    formatHint: sqliteFormatHintSchema.optional(),
  }),
  z.object({
    operation: z.literal('files.hash'),
    evidenceId: idSchema,
    path: z.string().min(1).max(4096),
  }),
  z.object({
    operation: z.literal('files.batchHash'),
    evidenceId: idSchema,
    paths: z.array(z.string().min(1).max(4096)).min(1),
  }),
  z.object({
    operation: z.literal('files.batchExport'),
    legacyManifest: z.boolean().optional(),
    evidenceId: idSchema,
    paths: z.array(z.string().min(1).max(4096)).min(1),
    destinationRoot: z.string().min(1).max(4096),
  }),
  z.object({
    operation: z.literal('files.exportDirectory'),
    legacyManifest: z.boolean().optional(),
    evidenceId: idSchema,
    path: relativePathSchema,
    destinationRoot: z.string().min(1).max(4096),
  }),
  z.object({
    operation: z.literal('evidence.operations'),
    evidenceId: idSchema,
    page: z.number().int().min(0).default(0),
    pageSize: z.number().int().min(1).max(100).default(20),
  }),
  z.object({ operation: z.literal('tasks.get'), taskId: idSchema }),
  z.object({ operation: z.literal('tasks.cancel'), taskId: idSchema }),
  z.object({
    operation: z.literal('searches.start'),
    volumeKey: z
      .string()
      .regex(/^part:\d+$/)
      .optional(),
    evidenceId: idSchema,
    mode: z.enum(['name', 'content']),
    query: z.string().trim().min(1).max(256),
    encoding: z.enum(['UTF-8', 'UTF-16LE']).default('UTF-8'),
  }),
  z.object({ operation: z.literal('searches.history'), evidenceId: idSchema }),
  z.object({
    operation: z.literal('searches.historyPage'),
    evidenceId: idSchema,
    page: z
      .number()
      .int()
      .min(0)
      .max(Math.floor(Number.MAX_SAFE_INTEGER / 100)),
    pageSize: z.number().int().min(1).max(100),
  }),
  z.object({
    operation: z.literal('searches.page'),
    searchId: idSchema,
    cursor: z.string().max(4096).nullable().default(null),
    pageSize: z.number().int().min(1).max(100).default(50),
  }),
  z.object({
    operation: z.literal('searches.locate'),
    searchId: idSchema,
    hit: z.string().min(1).max(4096),
  }),
  z.object({
    operation: z.literal('files.export'),
    evidenceId: idSchema,
    path: z.string().min(1).max(4096),
    destination: z.string().min(1).max(4096),
  }),
  z.object({
    operation: z.literal('files.operations'),
    caseId: idSchema,
    evidenceId: idSchema.optional(),
    page: z.number().int().min(0).default(0),
    pageSize: z.number().int().min(1).max(100).default(20),
  }),
  z
    .object({
      operation: z.literal('acquisition.collect'),
      caseId: idSchema,
      days: z.number().int().min(1).max(4294967295).default(1),
      attachments: z.boolean().default(false),
      evtx: z.boolean().default(false),
    })
    .refine((v) => !v.evtx || v.attachments, 'EVTX 需要附件包'),
  z.object({ operation: z.literal('acquisition.collection'), caseId: idSchema, runId: idSchema }),
  z.object({
    operation: z.literal('acquisition.collections'),
    caseId: idSchema,
    page: z.number().int().min(0).default(0),
    pageSize: z.number().int().min(1).max(100).default(50),
  }),
  z.object({
    operation: z.literal('acquisition.collectionLogs'),
    caseId: idSchema,
    runId: idSchema,
    stream: z.enum(['stdout', 'stderr']),
    offset: z.string().regex(/^\d+$/).default('0'),
    length: z.number().int().min(1).max(65536).default(65536),
  }),
  z.object({
    operation: z.literal('acquisition.importBundle'),
    caseId: idSchema,
    path: z.string().min(1),
  }),
  z.object({
    operation: z.literal('acquisition.bundles'),
    caseId: idSchema,
    reportId: idSchema.optional(),
  }),
  z.object({ operation: z.literal('acquisition.bundle'), caseId: idSchema, bundleId: idSchema }),
  z.object({
    operation: z.literal('acquisition.attachments'),
    caseId: idSchema,
    bundleId: idSchema,
    page: z.number().int().min(0).default(0),
    pageSize: z.number().int().min(1).max(100).default(50),
    status: z.string().default(''),
  }),
  z.object({
    operation: z.literal('acquisition.import'),
    caseId: idSchema,
    path: z.string().min(1).max(4096),
  }),
  z
    .object({
      operation: z.literal('acquisition.analyzeOffline'),
      caseId: idSchema,
      reportId: idSchema,
      referenceTime: wiReferenceTime.optional(),
    })
    .strict(),
  z.strictObject({
    operation: z.literal('acquisition.liveInspect'),
    request: wiLiveRequest,
  }),
  z.strictObject({
    operation: z.literal('acquisition.marks'),
    caseId: idSchema,
    reportId: idSchema,
    action: wiMarksAction,
  }),
  z
    .object({
      operation: z.literal('acquisition.exportSnapshot'),
      caseId: idSchema,
      reportId: idSchema,
      destination: z.string().min(1).max(4096),
      format: wiOfflineFormat,
      includeCaseMarks: z.boolean().optional(),
    })
    .strict(),
  z.object({ operation: z.literal('acquisition.get'), caseId: idSchema, reportId: idSchema }),
  z.object({ operation: z.literal('acquisition.summary'), caseId: idSchema, reportId: idSchema }),
  z.object({ operation: z.literal('acquisition.raw'), caseId: idSchema, reportId: idSchema }),
  z.object({
    operation: z.literal('acquisition.page'),
    caseId: idSchema,
    reportId: idSchema,
    section: z.enum(reportSections),
    page: z.number().int().min(0).default(0),
    pageSize: z.number().int().min(1).max(100).default(50),
    query: z.string().max(256).default(''),
    severity: z.string().max(64).default(''),
    status: z.string().max(64).default(''),
  }),
  z.object({
    operation: z.literal('acquisition.row'),
    caseId: idSchema,
    reportId: idSchema,
    section: z.enum(reportSections),
    index: z.number().int().min(0),
  }),
  z.object({ operation: z.literal('engines.probe') }),
]);
export type AppRequest =
  | Exclude<z.output<typeof requestSchema>, { operation: PluginAnalysisRequest['operation'] }>
  | PluginAnalysisInput
  | import('./wininspect-response').WiModeRequest
  | import('./wininspect-response').WiResponseRequest;
export type CaseRecord = { id: string; name: string; createdAt: string; archivedAt?: string };
export type EvidenceRecord = {
  id: string;
  caseId: string;
  name: string;
  sourcePath: string;
  kind: 'directory' | 'native';
  createdAt: string;
  sourceFingerprint?: SourceFingerprint | null;
  detachedAt?: string;
};
export type SourceFingerprint = {
  path: string;
  kind: 'file' | 'directory';
  device: string;
  fileId: string;
  size?: string;
  mtimeNs?: string;
  capturedAt: string;
  origin: 'registered' | 'legacy';
};
export type FileModifiedAtSource = 'ntfs-directory-index' | 'ntfs-mft-file-name';
export type FileRecord = {
  name: string;
  path: string;
  kind: 'directory' | 'file' | 'symlink' | 'other';
  size: string;
  modifiedAt: string;
  modifiedAtSource?: FileModifiedAtSource;
  displayModifiedAt?: string;
  timestampsOriginal?: FileTimestamps;
  timestampDisplay?: FileTimestampDisplay;
  timestampTimeZone?: number;
  timestampUnconvertedFields?: string[];
  readable: boolean;
  deleted: boolean;
  native?: NativeSource;
  raw?: unknown;
};
export type SourceView = {
  kind:
    | 'original'
    | 'ios-unlocked'
    | 'bitlocker-unlocked'
    | 'encrypted-unlocked'
    | 'shadow-copy'
    | 'raid';
  label?: string;
  encrypted?: { scheme: string; sourceOffset: string; sourceLength: string; volumeKey?: string };
  shadowCopy?: Omit<
    import('zod').output<typeof import('./raid-crypto').shadowOrigin>,
    'parentImageId'
  >;
  raid?: {
    memberEvidenceIds: (string | null)[];
    memberImageEvidenceIds: Record<string, string>;
  } & (
    | { basis: 'manual'; geometry: import('./raid-crypto').RaidGeometry }
    | { basis: 'metadata' | 'heuristic'; geometry: import('./raid-crypto').RaidArray }
    | { basis: 'lvm'; geometry: import('./raid-crypto').RaidLogicalVolume }
  );
  partition?: {
    volumeKey: string;
    startLba: string;
    lengthLba: string;
    sectorSize: string;
    volumeGuid: string;
  };
  id: string;
  parentImageId: string;
  imageId: string;
};
export type BitlockerState = {
  isBitlocker: boolean;
  supported: boolean;
  sessionOnly?: boolean;
  selectedVolume?: string;
  partitions: {
    id: number;
    volumeKey: string;
    label: string;
    encrypted: boolean;
    locked: boolean;
    startLba: string;
    lengthLba: string;
    metadata?: unknown;
    indexState?: 'pending' | 'ready' | 'failed';
    indexError?: string;
  }[];
};
export type IosUnlockState = {
  isIos: boolean;
  encrypted: boolean;
  locked: boolean;
  childAvailable: boolean;
  view: SourceView;
  metadata?: unknown;
};
export type NativeSource = {
  engine: 'lovelycarve';
  view?: SourceView;
  evidenceId: string;
  imageId: string;
  nodeId: string;
  sourcePath: string;
};
export type FilePage = {
  items: FileRecord[];
  timestampDisplay?: TimestampDisplay;
  total: number | null;
  page: number;
  pageSize: number;
  path: string;
  nextCursor?: string | null;
  truncated?: boolean;
  raw?: unknown;
  engine?: { descriptor: unknown; opened: unknown };
};
export type Preview = {
  path: string;
  size: string;
  offset: string;
  bytesRead: number;
  hex: string;
  text: string;
  binary: boolean;
  truncated: boolean;
  native?: NativeSource;
  raw?: unknown;
};
export type BatchProgress = {
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
  cancelled: number;
  currentPath?: string;
  bytes?: string;
  bytesTotal?: string;
  destination?: string;
  manifest?: string;
};
export type DirectoryExportRecord = {
  id: string;
  caseId: string;
  evidenceId: string;
  mode: 'directory-export';
  startedAt: string;
  finishedAt: string;
  sourcePath: string;
  sourceFingerprint?: SourceFingerprint | null;
  nodeId: string;
  session?: string;
  baseline: unknown;
  result: BatchResult;
};
export type EvidenceHashRecord = {
  historySaved?: boolean;
  id: string;
  caseId: string;
  evidenceId: string;
  mode: 'evidence-hash';
  scope: 'source-file' | 'logical-disk';
  startedAt: string;
  finishedAt: string;
  sourcePath: string;
  sourceFingerprint?: SourceFingerprint | null;
  baseline: unknown;
  result: {
    state: 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
    algorithm: 'SHA-256';
    bytes?: string;
    total?: string;
    sha256?: string;
    error?: string;
    errorCode?: string;
    engine?: unknown;
    readFaults?: unknown;
  };
};
export type EvidenceOperationRecord = DirectoryExportRecord | EvidenceHashRecord;
export type EvidenceOperationPage = {
  items: EvidenceOperationRecord[];
  total: number;
  page: number;
  pageSize: number;
};
export type BatchResult = BatchProgress & {
  directories?: {
    nodeId: string;
    relativePath: string;
    name: string;
    deleted: boolean;
    node?: FileRecord;
  }[];
  issues?: { nodeId: string; error: string }[];
  enumerationComplete?: boolean;
  state: 'succeeded' | 'failed' | 'cancelled';
  error?: string;
  items: {
    index: number;
    nodeId: string;
    state: 'succeeded' | 'failed' | 'cancelled' | 'not-started';
    relativePath?: string;
    selection?: FileOperationRecord['context'];
    operation?: FileOperationRecord;
    historySaved?: boolean;
    error?: string;
  }[];
};
export type ExportSection = 'items' | 'directories' | 'issues';
export type ExportItem = BatchResult['items'][number];
export type ExportRow =
  | ExportItem
  | NonNullable<BatchResult['directories']>[number]
  | NonNullable<BatchResult['issues']>[number];
export type ExportHistoryRow =
  | Exclude<ExportRow, ExportItem>
  | (Omit<ExportItem, 'operation'> & {
      operation?:
        | (Omit<FileOperationRecord, 'baseline'> & { baselineRef: string })
        | FileOperationRecord;
    });
export type HistoryPage<T> = { page: number; pageSize: number; total: number; items: T[] };
export type FileSummary = Pick<
  FileOperationRecord,
  | 'id'
  | 'mode'
  | 'displayPath'
  | 'state'
  | 'batch'
  | 'finishedAt'
  | 'verifiedAt'
  | 'destination'
  | 'error'
> & { result?: Pick<NativeFileResult, 'sha256' | 'bytes' | 'node'> };
export type DirectorySummary = Omit<DirectoryExportRecord, 'baseline' | 'result'> & {
  result: Omit<BatchResult, ExportSection>;
};
export type EvidenceSummary = DirectorySummary | Omit<EvidenceHashRecord, 'baseline'>;
export type TaskRecord = {
  journalKind?: PersistedTaskKind;
  cancellable?: boolean;
  bundleId?: string;
  collection?: boolean;
  evidenceHash?: boolean;
  evidenceOperation?: EvidenceHashRecord;
  batch?: BatchProgress;
  id: string;
  title: string;
  state:
    | 'queued'
    | 'running'
    | 'cancelling'
    | 'succeeded'
    | 'partial'
    | 'interrupted'
    | 'unknown'
    | 'failed'
    | 'cancelled';
  sourceState?: string;
  startedAt: string;
  finishedAt?: string;
  progress: string;
  total?: string;
  result?: string;
  error?: string;
  errorCode?: string;
  stage?: string;
  caseId?: string;
  evidenceId?: string;
  fileOperation?: FileOperationRecord;
  /** Display destination when workspace.get requests a task summary. */
  fileDestination?: string;
  searchId?: string;
  unlock?: boolean;
  unlockResult?: IosUnlockState;
  bitlockerResult?: BitlockerState;
  progressUnit?: 'files' | 'entries';
  recoveryProgress?: import('./recovery').RecoveryProgress;
};
export type PersistedTaskKind =
  | 'directory-export'
  | 'batch-hash'
  | 'batch-export'
  | 'file-hash'
  | 'file-export'
  | 'stream-export'
  | 'search-export'
  | 'image-export'
  | 'image-multi-hash'
  | 'mactime-export'
  | 'bitlocker-export'
  | 'recovery-scan'
  | 'recovery-export'
  | 'delivery-export';

export type PersistedTaskRun = {
  id: string;
  kind: PersistedTaskKind;
  caseId: string;
  evidenceId?: string;
  title: string;
  ownerPid: number;
  state: TaskRecord['state'];
  startedAt: string;
  finishedAt?: string;
  progress: string;
  total?: string;
  stage?: string;
  resumable: false;
  summary?: string;
  error?: string;
  errorCode?: string;
};
export type SearchRun = {
  volumeKey?: string;
  view?: SourceView;
  id: string;
  caseId: string;
  evidenceId: string;
  mode: 'name' | 'content';
  query: string;
  encoding: 'UTF-8' | 'UTF-16LE';
  state: 'running' | 'succeeded' | 'failed' | 'cancelled';
  startedAt: string;
  finishedAt?: string;
  imageId?: string;
  indexKey?: string;
  sourceFingerprint?: SourceFingerprint | null;
  baseline: unknown;
  summary?: Record<string, unknown>;
  error?: string;
};
export type SearchHistoryPage = { items: SearchRun[]; total: number };
export type SearchHit = {
  volumeKey?: string;
  id: string;
  nodeId: string;
  name: string;
  path: string;
  size: string;
  offset: string;
  length: string;
  encoding: string;
  context: string;
  deleted?: boolean;
  raw: unknown;
};
export type SearchPage = {
  items: SearchHit[];
  nextCursor: string | null;
  total: string | null;
  partial: boolean;
  expired?: boolean;
};
export type SearchLocation = {
  volumeKey?: string;
  encoding?: 'UTF-8' | 'UTF-16LE';
  node: FileRecord;
  displayPath: string;
  preview: Preview;
  matchOffset: string;
  matchLength: string;
};
export type BookmarkFileIdentity = {
  nodeId: string;
  displayPath: string;
  name: string;
  size: string;
  modifiedAt: string;
  deleted: boolean;
  hostFile?: { device: string; fileId: string; size: string; mtimeNs: string };
};
export type CaseBookmark = {
  id: string;
  caseId: string;
  evidenceId: string;
  evidenceName: string;
  detached: boolean;
  file: BookmarkFileIdentity;
  sourceFingerprint: SourceFingerprint;
  note: string;
  createdAt: string;
  updatedAt: string;
};
export type BookmarkExportResult = { path: string; count: number };
export type BookmarkLocation = {
  caseId: string;
  evidenceId: string;
  node: FileRecord;
  preview: Preview;
};
export type FileProgress = (bytes: string, total: string, stage?: string) => void;
export type NativeFileResult = {
  displayPath?: string;
  sha256: string;
  bytes: string;
  outputVerified: boolean;
  destination?: string;
  readFaults: unknown;
  source: NativeSource;
  node: FileRecord;
  engine: unknown;
};
export type FileOperationRecord = {
  batch?: { id: string; index: number; total: number };
  errorCode?: string;
  context?: Pick<NativeFileResult, 'node' | 'source' | 'engine' | 'displayPath'>;
  id: string;
  caseId: string;
  evidenceId: string;
  mode: 'hash' | 'export';
  state: 'succeeded' | 'failed' | 'cancelled';
  startedAt: string;
  finishedAt: string;
  sourcePath: string;
  sourceFingerprint?: SourceFingerprint | null;
  nodeId: string;
  displayPath: string;
  destination?: string;
  result?: NativeFileResult;
  verifiedAt?: string;
  error?: string;
  baseline: unknown;
};
export type FileOperationPage = {
  items: FileOperationRecord[];
  total: number;
  page: number;
  pageSize: number;
};
export type AcquisitionRecord = {
  sourcePath?: string;
  id: string;
  caseId: string;
  hostname: string;
  tool: string;
  importedAt: string;
  sha256: string;
  sourceName: string;
  started: string | null;
  finished: string | null;
  processCount: number;
  findingCount: number;
  errorCount: number;
  logGaps: number;
};
export type EngineStatus = {
  id: string;
  name: string;
  state: 'available' | 'unavailable' | 'unsupported' | 'error';
  detail: string;
  descriptor?: unknown;
};
export type Capability = {
  id: string;
  domain: string;
  symbol: string;
  commands: string[];
  summary: string;
  state: 'inventoried';
  upstream: string;
};
export type Workspace = {
  caseStates?: Record<
    string,
    { state: import('./case-runtime').CaseRuntime['state']; generation: number }
  >;
  protocolVersion: string;
  cases: CaseRecord[];
  evidence: EvidenceRecord[];
  tasks: TaskRecord[];
  acquisitions: AcquisitionRecord[];
  capabilities: Capability[];
  engines: EngineStatus[];
  environment: { platform: string; node: string; dataRoot: string };
  baseline: Record<string, unknown>;
};
export const appErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  sqliteFailure: sqliteFailureSchema.optional(),
});
export type AppResponse<Data = unknown> =
  | { ok: true; data: Data }
  | { ok: false; error: z.infer<typeof appErrorSchema> };
export type DesktopEvent = 'task.updated' | 'case.runtimeChanged' | 'workflow.updated';
export interface AppBridge {
  readonly initialTheme?: 'dark' | 'light';
  saveTheme?(value: 'dark' | 'light'): Promise<void>;
  onEvent?(listener: (event: DesktopEvent) => void): () => void;
  invoke<R extends AppRequest>(
    request: R,
  ): Promise<AppResponse<import('./operation-results').OperationResult<R>>>;
  chooseDirectory(): Promise<string | null>;
  chooseReport(): Promise<string | null>;
  chooseEvidenceFile(): Promise<string | null>;
  choosePluginArchive(): Promise<string | null>;
  chooseExportFile(suggestedName: string): Promise<string | null>;
}

export type ReportField = {
  state: 'value' | 'missing' | 'null' | 'invalid';
  kind: import('./scan-report').ScanFieldSpec['kind'];
  value?: string | boolean | string[];
  raw?: unknown;
  issue?: string;
};
export type ReportRow = {
  index: number;
  fields: Record<string, ReportField>;
  issues: { field: string; message: string }[];
};
export type ReportSectionInfo = {
  section: ReportSection;
  label: string;
  state: 'present' | 'missing' | 'unreadable' | 'invalid';
  total: number | null;
  message?: string;
  riskField?: 'risk' | 'severity';
  statusValues?: string[];
};
export type ReportSummary = {
  eventQueryDiagnostics: {
    state: 'unknown' | 'present' | 'empty' | 'invalid';
    count: number | null;
  };
  offlineEventVerification: boolean;
  hostLabels: Record<string, string>;
  record: AcquisitionRecord;
  host: ReportRow;
  sections: ReportSectionInfo[];
  unknownRootFields: string[];
  unknownHostFields: string[];
  reportedErrors: number;
  reportedLogGaps: number;
};
export type ReportPage = ReportSectionInfo & {
  page: number;
  pageSize: number;
  matched: number | null;
  columns: { key: string; label: string }[];
  rows: ReportRow[];
};
export type ReportDetail = {
  section: ReportSection;
  row: ReportRow;
  raw: unknown;
  unknownFields: string[];
  labels: Record<string, string>;
};

export type BundleRecord = {
  id: string;
  caseId: string;
  reportId?: string;
  sourcePath: string;
  destination?: string;
  startedAt: string;
  finishedAt?: string;
  state: 'running' | 'complete' | 'partial' | 'failed' | 'cancelled' | 'interrupted';
  manifestState: 'verified' | 'failed' | 'missing';
  exportWarnings: string[] | null;
  issues: string[];
  total: number;
  completed: number;
};
export type AttachmentRecord = {
  bundleId: string;
  index: number;
  relativePath: string;
  expectedSize: string | null;
  expectedSha256: string | null;
  actualSize?: string;
  actualSha256?: string;
  destination?: string;
  status: 'verified' | 'mismatch' | 'missing' | 'unlisted' | 'failed' | 'unsafe' | 'control';
  error?: string;
};
export type CollectionRunRecord = {
  id: string;
  caseId: string;
  origin: 'external' | 'local' | 'standalone';
  collectorReceipt?: import('./collector-bundle').StandaloneCollectorReceipt;
  diagnostics?: import('./wininspect-worker').WiWorkerDiagnostics;
  executableSha256?: string;
  args?: string[];
  startedAt?: string;
  finishedAt?: string;
  exitCode?: number | null;
  stdoutPath?: string;
  stderrPath?: string;
};
export type AttachmentPage = {
  items: AttachmentRecord[];
  page: number;
  pageSize: number;
  total: number;
};

export type CollectionJob = {
  id: string;
  caseId: string;
  days: number;
  attachments: boolean;
  evtx: boolean;
  state: 'running' | 'importing' | 'succeeded' | 'partial' | 'failed' | 'cancelled' | 'interrupted';
  startedAt: string;
  finishedAt?: string;
  directory?: string;
  executableSha256?: string;
  args?: string[];
  exitCode?: number | null;
  reportId?: string;
  bundleId?: string;
  issues: string[];
  stage?: string;
  completedStages: string[];
  worker?: {
    protocolVersion: typeof import('./wininspect-worker').wiWorkerProtocolVersion;
    progress?: Exclude<import('./wininspect-worker').WiWorkerEvent, { kind: 'terminal' }>;
    terminal?: import('./wininspect-worker').WiWorkerTerminal;
    diagnostics?: import('./wininspect-worker').WiWorkerDiagnostics;
    failureCode?: string;
  };
};

export * from './source-ref';

export * from './wininspect-worker';
export * from './wininspect-offline';
export * from './wininspect-response';

export * from './memory';

export type { OperationResultMap, OperationResult, OperationReply } from './operation-results';
