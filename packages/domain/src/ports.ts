import type { NativeOperationResult } from '@domain/native-result';
import type {
  BatchResult,
  DirectoryExportRecord,
  ExportSection,
  ExportRow,
  ExportItem,
  EvidenceOperationRecord,
  EvidenceHashRecord,
  PersistedTaskRun,
  EvidenceOperationPage,
  AcquisitionRecord,
  BundleRecord,
  AttachmentRecord,
  AttachmentPage,
  CollectionRunRecord,
  CollectionJob,
  CaseRecord,
  EvidenceRecord,
  FilePage,
  Preview,
  SourceFingerprint,
  FileOperationRecord,
  FileOperationPage,
  FileProgress,
  NativeFileResult,
  SearchRun,
  SearchHistoryPage,
  SearchPage,
  SearchLocation,
  IosUnlockState,
  BitlockerState,
  WiOfflineAction,
  WiOfflineResult,
} from '@contracts';

export interface TaskJournalPort {
  begin(run: PersistedTaskRun): void;
  update?(run: PersistedTaskRun): void;
  finish(run: PersistedTaskRun): void;
  listInterrupted(limit?: number): PersistedTaskRun[];
}

export interface CaseLookup {
  getCase(id: string): CaseRecord | undefined;
}
/** Original text is always used for the record digest; projection only feeds summary fields. */
export type DeliverySourceRow = import('@contracts').DeliveryRows['records'][number] & {
  projectedText?: string;
  /** SHA-256 of the same stored UTF-8 text, when available without transcoding. */
  recordSha256?: string;
};
export interface DeliveryRepository {
  visitDeliveryRows(caseId: string, visit: (row: DeliverySourceRow) => void): number;
}
export interface DeliveryOutputPort {
  export(
    snapshot: import('@contracts').DeliverySnapshot,
    destination: string,
    signal: AbortSignal,
    progress: (done: string, total: string) => void,
  ): Promise<string>;
}
export interface CaseRepository extends CaseLookup {
  listCases(): CaseRecord[];
  insertCase(record: CaseRecord): void;
  renameCase(id: string, name: string): void;
  setCaseArchivedAt(id: string, time: string | null): void;
}
export interface EvidenceRepository {
  listEvidence(): EvidenceRecord[];
  getEvidence(id: string): EvidenceRecord | undefined;
  insertEvidence(record: EvidenceRecord): void;
  initializeEvidenceFingerprint(id: string, fingerprint: SourceFingerprint): void;
  setEvidenceDetachedAt(id: string, time: string | null): void;
}
export interface AcquisitionRepository {
  saveBundle(record: BundleRecord): void;
  getBundle(caseId: string, id: string): BundleRecord | undefined;
  listBundles(caseId: string, reportId?: string): BundleRecord[];
  saveAttachment(record: AttachmentRecord): void;
  listAttachments(
    caseId: string,
    bundleId: string,
    page: number,
    pageSize: number,
    status: string,
  ): AttachmentPage;
  saveCollectionRun(record: CollectionRunRecord): void;
  getCollectionRun(caseId: string, id: string): CollectionRunRecord | undefined;

  getAcquisitionRecord(caseId: string, id: string): AcquisitionRecord | undefined;
  listAcquisitions(caseId?: string): AcquisitionRecord[];
  insertAcquisition(record: AcquisitionRecord, raw: string): void;
  getAcquisition(
    caseId: string,
    id: string,
  ): { record: AcquisitionRecord; raw: string } | undefined;
}
export interface ExportStorePort {
  begin(id: string, evidenceId: string, baseline: unknown): void;
  append(id: string, section: ExportSection, start: number, rows: ExportRow[]): void;
  items(id: string, legacy?: boolean): Iterable<ExportItem>;
  rows(id: string, section: ExportSection): Iterable<ExportRow>;
  finish(id: string, result: BatchResult, directory?: DirectoryExportRecord): void;
}
export interface WorkspaceRepository
  extends CaseRepository,
    EvidenceRepository,
    AcquisitionRepository {
  readonly exports: ExportStorePort;
  listBookmarks(caseId: string): import('@contracts').CaseBookmark[];
  getBookmark(caseId: string, id: string): import('@contracts').CaseBookmark | undefined;
  insertBookmark(record: import('@contracts').CaseBookmark): import('@contracts').CaseBookmark;
  updateBookmark(record: import('@contracts').CaseBookmark): void;
  removeBookmark(caseId: string, id: string): void;
  beginEvidenceHash(record: EvidenceHashRecord): void;
  clearPendingEvidenceHash(id: string): void;
  insertEvidenceOperation(record: EvidenceOperationRecord): void;
  listEvidenceOperations(evidenceId: string, page: number, pageSize: number): EvidenceOperationPage;
  insertFileOperation(record: FileOperationRecord): void;
  listFileOperations(
    caseId: string,
    evidenceId: string | undefined,
    page: number,
    pageSize: number,
  ): FileOperationPage;
  close(): void;
  saveSearch(record: SearchRun): void;
  getSearch(id: string): SearchRun | undefined;
  listSearches(evidenceId: string): SearchRun[];
  pageSearches(evidenceId: string, page: number, pageSize: number): SearchHistoryPage;
}
export interface BatchOutputPort {
  prepare(parent: string, batchId: string, sources: EvidenceRecord[]): Promise<string>;
  destination(root: string, index: number, name: string): string;
  manifest(
    root: string,
    value: unknown,
    sources: EvidenceRecord[],
    sections?: Partial<Record<ExportSection, Iterable<unknown>>>,
  ): Promise<string>;
}
export type RichPreviewAsset = {
  status: number;
  headers: Record<string, string>;
  body: ReadableStream<Uint8Array> | Uint8Array | null;
};
export interface RichPreviewPort {
  close(): Promise<void>;
  open(
    id: string,
    evidence: EvidenceRecord,
    nodeId: string,
    signal: AbortSignal,
    progress: FileProgress,
  ): Promise<import('@contracts').RichPreviewInfo>;
  release(id: string): Promise<void>;
  asset(id: string, range: string | null, method: string): Promise<RichPreviewAsset>;
}
export interface DirectoryPort {
  register(
    path: string,
  ): Promise<{ root: string; name: string; sourceFingerprint?: SourceFingerprint }>;
  reference?(
    root: string,
    path: string,
  ): Promise<{ node: import('@contracts').FileRecord; identity: string }>;
  list(root: string, path: string, page: number, pageSize: number): Promise<FilePage>;
  preview(root: string, path: string, offset: string, length: number): Promise<Preview>;
  hash(
    root: string,
    path: string,
    signal: AbortSignal,
    progress: (bytes: string, total: string) => void,
  ): Promise<string>;
}
export type ReportContent = { raw: string; name: string; sha256: string; sourcePath?: string };
export interface ReportPort {
  read(path: string): Promise<ReportContent>;
}
export interface ReportOfflinePort {
  run(
    raw: string,
    sha256: string,
    action: WiOfflineAction,
    owner?: import('@contracts').WiOfflineOwner,
    signal?: AbortSignal,
  ): Promise<WiOfflineResult>;
}
export interface NativeSearchPort {
  search(
    evidence: EvidenceRecord,
    run: SearchRun,
    signal: AbortSignal,
    progress: FileProgress,
    publish?: (run: SearchRun) => void,
  ): Promise<SearchRun>;
  searchPage(
    evidence: EvidenceRecord,
    run: SearchRun,
    cursor: string | null,
    pageSize: number,
  ): Promise<SearchPage>;
  locateInvestigationSearch?(
    evidence: EvidenceRecord,
    run: SearchRun,
    hit: string,
  ): Promise<SearchLocation>;
  locateSearch(evidence: EvidenceRecord, run: SearchRun, hit: string): Promise<SearchLocation>;
}
export interface NativeUnlockPort {
  iosStatus(evidence: EvidenceRecord): Promise<IosUnlockState>;
  iosView(evidence: EvidenceRecord, view: 'original' | 'ios-unlocked'): Promise<IosUnlockState>;
  unlockIos(
    evidence: EvidenceRecord,
    password: string,
    taskId: string,
    signal: AbortSignal,
    stage: (stage: string) => void,
  ): Promise<IosUnlockState>;
}
export interface NativeBitlockerPort {
  bitlockerStatus(evidence: EvidenceRecord): Promise<BitlockerState>;
  bitlockerSelect(evidence: EvidenceRecord, partitionId: number): Promise<BitlockerState>;
  unlockBitlocker(
    evidence: EvidenceRecord,
    partitionId: number,
    recoveryPassword: string,
    taskId: string,
    signal: AbortSignal,
    stage: (value: string) => void,
  ): Promise<BitlockerState>;
}
export interface NativeEvidencePort
  extends NativeSearchPort,
    NativeUnlockPort,
    NativeBitlockerPort {
  pluginAnalysis?<R extends import('@contracts').PluginAnalysisRequest>(
    evidence: EvidenceRecord,
    action: R,
  ): Promise<NativeOperationResult<R['operation']>>;
  filesystemForensics?<R extends import('@contracts').FilesystemForensicsRequest>(
    evidence: EvidenceRecord,
    request: R,
  ): Promise<NativeOperationResult<R['operation']>>;
  timezonesGet?(evidence: EvidenceRecord): Promise<import('@contracts').TimezoneState>;
  timezonesSet?(
    evidence: EvidenceRecord,
    zone: string,
    scope?: import('@contracts').TimezoneScope,
  ): Promise<import('@contracts').TimezoneSaved>;
  investigationFile?(
    evidence: EvidenceRecord,
    nodeId: string,
  ): Promise<{
    node: import('@contracts').FileRecord;
    identity: string;
    displayPath: string;
    volumeLabel?: string;
  }>;
  fileMetadata?(evidence: EvidenceRecord, nodeId: string): Promise<import('@contracts').FileRecord>;
  bookmarkFile?(
    evidence: EvidenceRecord,
    nodeId: string,
    expected?: import('@contracts').BookmarkFileIdentity,
  ): Promise<{
    file: import('@contracts').BookmarkFileIdentity;
    node: import('@contracts').FileRecord;
    preview: Preview;
  }>;
  nativeExport?<R extends import('@contracts').NativeExportRequest>(
    evidence: EvidenceRecord,
    request: R,
    signal?: AbortSignal,
  ): Promise<NativeOperationResult<R['operation']>>;
  recovery?<R extends import('@contracts').RecoveryRequest>(
    evidence: EvidenceRecord,
    request: R,
    signal?: AbortSignal,
    progress?: (done: string, total: string, scan?: import('@contracts').RecoveryProgress) => void,
  ): Promise<NativeOperationResult<R['operation']>>;
  raidCrypto?<R extends import('@contracts').RaidCryptoRequest>(
    evidence: EvidenceRecord,
    request: R,
    records: EvidenceRecord[],
    signal?: AbortSignal,
  ): Promise<NativeOperationResult<R['operation']>>;
  inspectTools?<R extends import('@contracts').EvidenceInspectRequest>(
    evidence: EvidenceRecord,
    request: R,
  ): Promise<NativeOperationResult<R['operation']>>;
  caseFacts?<R extends import('@contracts').CaseFactsRequest>(
    evidence: EvidenceRecord,
    request: R,
  ): Promise<NativeOperationResult<R['operation']>>;
  browseTools?<R extends import('@contracts').BrowseToolsRequest>(
    evidence: EvidenceRecord,
    request: R,
  ): Promise<NativeOperationResult<R['operation']>>;
  synthesisTimeline?(
    evidence: EvidenceRecord,
    maxRows: number,
    signal?: AbortSignal,
  ): Promise<import('@contracts').SynthesisNativeTimeline>;
  locateSynthesisEvent?(
    evidence: EvidenceRecord,
    eventId: string,
    epochSeconds: number,
    kind: import('@contracts').SynthesisNativeEvent['kind'],
    expectedStamp: string,
  ): Promise<import('@contracts').SynthesisNativeEvent>;
  timeline?<R extends import('@contracts').TimelineRequest>(
    evidence: EvidenceRecord,
    request: R,
    signal?: AbortSignal,
  ): Promise<NativeOperationResult<R['operation']>>;
  structuredPreview?(
    evidence: EvidenceRecord,
    nodeId: string,
    request: import('@contracts').StructuredPreviewRequest,
  ): Promise<import('@contracts').StructuredPreviewResult>;
  csv?(
    evidence: EvidenceRecord,
    nodeId: string,
    delimiter: string,
  ): Promise<import('@contracts').CsvReadResult>;
  realm?<O extends import('@contracts').RealmReadOptions>(
    evidence: EvidenceRecord,
    nodeId: string,
    options: O,
  ): Promise<Extract<import('@contracts').RealmReadResult, { kind: O['kind'] }>>;
  sqlite?<O extends import('@contracts').SqliteReadOptions>(
    evidence: EvidenceRecord,
    nodeId: string,
    options: O,
  ): Promise<Extract<import('@contracts').SqliteReadResult, { kind: O['kind'] }>>;
  context(
    evidence: EvidenceRecord,
    nodeId: string,
  ): Promise<Pick<NativeFileResult, 'node' | 'source' | 'engine' | 'displayPath'>>;
  register(
    path: string,
  ): Promise<{ root: string; name: string; sourceFingerprint: SourceFingerprint }>;
  open(evidence: EvidenceRecord): Promise<void>;
  bcp?<R extends import('@contracts').BcpReadRequest>(
    evidence: EvidenceRecord,
    request: R,
  ): Promise<import('@contracts').BcpReadResult<R>>;
  nativeCaseSystem?<R extends import('@contracts').NativeScopedCaseRequest>(
    evidence: EvidenceRecord,
    request: R,
    registeredSources: readonly string[],
  ): Promise<NativeOperationResult<R['operation']>>;
  nativeSystem?<R extends import('@contracts').NativeSystemRequest>(
    request: R,
  ): Promise<NativeOperationResult<R['operation']>>;
  physicalDisks?(): Promise<import('@contracts').NativeMountDiskResult<'disks.list'>>;
  mounts?(
    evidence: EvidenceRecord,
    request: import('@contracts').NativeMountRequest,
    paths: MountPathPolicy,
  ): Promise<
    import('@contracts').NativeMountDiskResult<import('@contracts').NativeMountRequest['operation']>
  >;
  caseRuntime?(evidence: EvidenceRecord): Promise<import('@contracts').NativeCaseRuntime>;
  openCase?(evidence: EvidenceRecord): Promise<import('@contracts').NativeCaseRuntime>;
  lockCase?(
    evidence: EvidenceRecord,
    locked: boolean,
  ): Promise<import('@contracts').NativeCaseRuntime>;
  closeCase?(evidence: EvidenceRecord): Promise<void>;
  list(
    evidence: EvidenceRecord,
    nodeId: string,
    page: number,
    pageSize: number,
    cursor?: string | null,
  ): Promise<FilePage>;
  preview(
    evidence: EvidenceRecord,
    nodeId: string,
    offset: string,
    length: number,
  ): Promise<Preview>;
  hashLogical(
    evidence: EvidenceRecord,
    signal: AbortSignal,
    progress: FileProgress,
  ): Promise<{
    sha256: string;
    bytes: string;
    total: string;
    readFaults: unknown;
    engine: unknown;
  }>;
  sessionToken(evidenceId: string, options?: { bindView?: boolean }): Promise<string>;
  release(evidenceId: string): Promise<void>;
  hash(
    evidence: EvidenceRecord,
    nodeId: string,
    signal: AbortSignal,
    progress: FileProgress,
  ): Promise<NativeFileResult>;
  export(
    evidence: EvidenceRecord,
    nodeId: string,
    destination: string,
    sources: EvidenceRecord[],
    signal: AbortSignal,
    progress: FileProgress,
  ): Promise<NativeFileResult>;
  close(): Promise<void>;
}

export interface DirectoryOutputPort extends BatchOutputPort {
  fromRelative(root: string, relative: string): string;
  child(root: string, name: string, used: Set<string>): string;
  directory(path: string, sources: EvidenceRecord[]): Promise<void>;
}

export interface SourceHashPort {
  hash(
    source: EvidenceRecord,
    signal: AbortSignal,
    progress: FileProgress,
  ): Promise<{ sha256: string; bytes: string; total: string }>;
}

export type BundleFile = { relativePath: string; nodeId: string; size: string; readable: boolean };
export interface BundleSession {
  issues: string[];
  enumerate(signal: AbortSignal): Promise<BundleFile[]>;
  copy(
    file: BundleFile,
    signal: AbortSignal,
    progress: FileProgress,
  ): Promise<{ destination: string; sha256: string; bytes: string }>;
  text(path: string): Promise<string>;
  close(): Promise<void>;
  destination: string;
}
export interface BundlePort {
  open(caseId: string, id: string, path: string): Promise<BundleSession>;
}

export interface CollectionRepository extends CaseLookup {
  saveCollectionJob(record: CollectionJob): void;
  getCollectionJob(caseId: string, id: string): CollectionJob | undefined;
  listCollectionJobs(
    caseId: string,
    page: number,
    pageSize: number,
  ): { items: CollectionJob[]; total: number };
}
export interface CollectorPort {
  execute(
    job: CollectionJob,
    signal: AbortSignal,
    publish: (job: CollectionJob) => void,
  ): Promise<{
    reportPath: string;
    bundlePath?: string;
    /** Exact bytes decoded from the already-authorized file, without a second path lookup. */
    verifiedReport?: ReportContent;
  }>;
  logs(
    job: CollectionJob,
    stream: 'stdout' | 'stderr',
    offset: string,
    length: number,
  ): Promise<{ text: string; nextOffset: string; size: string }>;
}

export interface MountPathPolicy {
  reserveRoot(root: string, name: string): Promise<string>;
  acceptFolder(root: string, folder: string): Promise<void>;
  checkFolder(folder: string): Promise<void>;
}

export interface InvestigationStorePort {
  read(caseId: string): Promise<import('@contracts').InvestigationDocument>;
  update(
    caseId: string,
    transform: (
      doc: import('@contracts').InvestigationDocument,
    ) => import('@contracts').InvestigationDocument,
  ): Promise<import('@contracts').InvestigationDocument>;
}

export type ReportArtifact = {
  name: import('@contracts').ReportExportReceipt['files'][number]['name'];
  content: string;
};

export interface ReportOutputPort {
  write(
    destination: string,
    reportId: string,
    files: readonly ReportArtifact[],
  ): Promise<Pick<import('@contracts').ReportExportReceipt, 'directory' | 'files' | 'manifest'>>;
}

export type MemoryRowInput = Omit<import('@contracts').MemoryArtifact, 'target' | 'ref'> & {
  limitation?: string;
};
export interface MemoryAnalysisPort {
  inspect(
    path: string,
    raw: boolean,
    signal: AbortSignal,
  ): Promise<Omit<import('@contracts').MemoryImageSummary, 'id' | 'caseId' | 'registeredAt'>>;
  engines(): Promise<import('@contracts').MemoryEngineDescriptor[]>;
  run(
    image: import('@contracts').MemoryImageSummary,
    input: import('@contracts').MemoryRunInput,
    signal: AbortSignal,
  ): Promise<{
    engineVersion: string;
    pluginName: string;
    pluginVersion: string | null;
    rows: MemoryRowInput[];
    warnings: string[];
    partial: boolean;
  }>;
}
export interface MemoryStorePort {
  read(caseId: string): Promise<import('@contracts').MemoryIndex>;
  update(
    caseId: string,
    change: (doc: import('@contracts').MemoryIndex) => import('@contracts').MemoryIndex,
  ): Promise<import('@contracts').MemoryIndex>;
  writeResult(result: import('@contracts').MemoryResult): Promise<void>;
  readResult(run: import('@contracts').MemoryRunRecord): Promise<import('@contracts').MemoryResult>;
}

export interface AssistantProviderPort {
  readonly destination: string;
  prepare(
    kind: import('@contracts').AssistantKind,
    rows: import('@contracts').AssistantRow[],
  ): string;
  generate(
    body: string,
    signal: AbortSignal,
    consumeConfirmation?: () => boolean,
  ): Promise<{
    result: import('@contracts').AssistantResult;
    model: string;
    providerVersion: string;
  }>;
}
export interface AssistantStorePort {
  read(caseId: string): Promise<import('@contracts').AssistantDocument>;
  update(
    caseId: string,
    change: (
      doc: import('@contracts').AssistantDocument,
    ) => Promise<import('@contracts').AssistantDocument> | import('@contracts').AssistantDocument,
  ): Promise<import('@contracts').AssistantDocument>;
}
