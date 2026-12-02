import { AssistantService } from '@modules/assistant/src/service';
import { LocalAssistant } from '@adapters/assistant-local';
import { OpenAIAssistant } from '@adapters/assistant-openai';
import { WorkspaceAssistantStore } from '@adapters/assistant-store';
import { MemoryService } from '@modules/memory/src/service';
import { OfflineMemoryAdapter } from '@adapters/memory-analysis';
import { memoryVmkAdapter } from '@adapters/memory-vmk';
import { WorkspaceMemoryStore } from '@adapters/memory-store';
import { memoryPathOverlap } from '@adapters/memory-probe';
import { WechatCopyAdapter } from '@adapters/wechat-copy';
import { WorkflowStore } from '@adapters/workflow-store';
import { executeWorkflow, interruptWorkflow } from '@modules/workflows/src/engine';
import { wechatUseCases } from './wechat-use-cases';
import { workflowSteps } from './workflow-templates';
import { SynthesisService } from '@modules/timeline/src/service';
import { projectTime } from '@modules/timeline/src/projection';
import { synthesisInput } from './synthesis-input';
import { savedWiTimelines } from '@adapters/saved-wi-timeline';
import { WorkspaceInvestigationStore } from '@adapters/investigation-store';
import { ReportOutputAdapter } from '@adapters/report-output';
import { InvestigationService } from '@modules/investigation/src/service';
import { InvestigationReportService, reportSectionsFor } from '@modules/reports/src/service';
import { investigationSources } from './investigation-sources';
import { WinInspectLiveAdapter } from '@adapters/wininspect-live-inspect';
import { WorkspaceCaseMarks } from '@adapters/wininspect-marks-file';
import {
  acquisitionModeRejection,
  LiveInspectService,
  type LiveInspectPort,
} from '@modules/acquisition/src/live-inspect';
import { ReportMarksService } from '@modules/acquisition/src/marks';
import { NativeSqliteError } from '@adapters/native-sqlite-error';
import { raidCryptoSourceIds } from '@adapters/native-raid-crypto';
import { queryEngineModules } from '@adapters/native-inspect-tools';
import { pluginSessionEnv } from '@adapters/native-plugins-analysis';
import { csvOutputCheck } from '@adapters/csv-output-check';
import { checkedStreamTarget, verifiedStreamOutput } from '@adapters/stream-output';
import { mkdir, readFile, access, lstat, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { DeliveryService } from '@modules/delivery/src/service';
import { DeliveryOutputAdapter } from '@adapters/delivery-output';
import { RichPreviewAdapter } from '@adapters/rich-preview';
import { RichPreviewService } from '@modules/rich-preview/src/service';
import { constants } from 'node:fs';
import {
  workflowLabels,
  type WorkflowRun,
  caseFactsWrites,
  nativeCaseSystemWrites,
  mactimeSummary,
  imageMultiDigest,
  requestSchema,
  protocolVersion,
  pluginCaseWrites,
  nativeCsvResult,
  nativeRawResult,
  type AppResponse,
  type Capability,
  type EngineStatus,
  type TaskRecord,
  type RecoveryScan,
  type RecoveryExport,
  type Workspace,
  type InvestigationCapture,
  type InvestigationLanding,
  type SynthesisEvent,
  type SynthesisLink,
} from '@contracts';
import { AppError, errorMessage, invariant } from '@domain/errors';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { LocalDirectoryAdapter } from '@adapters/local-directory';
import { ReportFileAdapter } from '@adapters/report-file';
import { WinInspectOfflineAdapter } from '@adapters/wininspect-offline';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { WindowsMountService } from './windows-mounts';
import type { NativeEvidencePort, BatchOutputPort, ReportOfflinePort } from '@domain/ports';
import { BatchOutputAdapter } from '@adapters/batch-output';
import { SourceHashAdapter } from '@adapters/source-hash';
import { SourceDiskAdapter } from '@adapters/source-disk';
import { checkedOutputDirectory, checkedOutputPath } from '@adapters/output-path';
import { exportBookmarkList } from '@adapters/bookmark-output';
import { EvidenceHashService } from '@modules/evidence/src/evidence-hash';
import { DirectoryOutputAdapter } from '@adapters/directory-output';
import { DirectoryExportService } from '@modules/evidence/src/directory-export';
import { BatchFileService } from '@modules/evidence/src/batch-files';
import { CaseService } from '@modules/cases/src/service';
import { BookmarkService } from '@modules/cases/src/bookmarks';
import { CaseLifecycleService } from '@modules/cases/src/lifecycle';
import { EvidenceService } from '@modules/evidence/src/service';
import { BundleImportService } from '@modules/acquisition/src/bundle';
import { NativeBundleAdapter } from '@adapters/native-bundle';
import { CollectionService } from '@modules/acquisition/src/collection';
import { createWindowsCollection } from '@adapters/wininspect-collection';
import { AcquisitionService } from '@modules/acquisition/src/service';
import { OfflineReportService } from '@modules/acquisition/src/offline';
import { ResponseWorkbench, type ResponseBackend } from '@modules/response/src/workbench';
import { ResponseAuditStore, type ResponseAuditFile } from '@modules/response/src/audit-store';
import { WorkspaceResponseAuditFile } from '@adapters/response-audit-file';
import { WinInspectResponseAdapter } from '@adapters/wininspect-response';
import { readWinInspectArtifact } from '@adapters/wininspect-installation';
import { TaskService } from '@modules/tasks/src/service';
import { SequentialReads } from '@modules/tasks/src/sequential-reads';
import { FileOperationService } from '@modules/evidence/src/file-operations';
import { BitlockerService } from '@modules/evidence/src/bitlocker';
import { IosUnlockService } from '@modules/evidence/src/ios-unlock';
import { SearchService } from '@modules/search/src/service';

const savedReads = new Set([
  'bookmarks.list',
  'assistant.get',
  'assistant.cancel',
  'investigation.get',
  'memory.engines',
  'memory.list',
  'memory.page',
  'memory.cancel',
  'workflow.list',
  'workflow.start',
  'workspace.get',
  'cases.create',
  'cases.runtime',
  'cases.open',
  'cases.close',
  'cases.archive',
  'cases.restore',
  'engines.probe',
  'engines.modules',
  'tasks.get',
  'tasks.cancel',
  'delivery.page',
  'files.richRelease',
  'files.nativeMediaRelease',
  'evidence.operations',
  'files.operations',
  'searches.history',
  'searches.historyPage',
  'acquisition.collection',
  'acquisition.collections',
  'acquisition.collectionLogs',
  'acquisition.bundles',
  'acquisition.bundle',
  'acquisition.attachments',
  'acquisition.summary',
  'acquisition.page',
  'acquisition.row',
  'acquisition.raw',
  'acquisition.get',
]);
const exclusiveCaseOperations = new Set([
  'synthesis.capture',
  'wechat.scan',
  'wechat.prepare',
  'wechat.attachment',
  'cases.nativeOpen',
  'cases.nativeLock',
  'timezones.set',
  ...pluginCaseWrites,
  ...caseFactsWrites,
  ...nativeCaseSystemWrites,
  'searches.export',
  'searches.delete',
  'recovery.delete',
  'evidence.exportRaw',
  'files.mactimeExport',
  'evidence.multiHash',
  'indexes.delete',
  'evidence.driveLetters',
  'ios.audit',
  'encryptedVolumes.unlock',
  'filevault.inspect',
  'shadowCopies.list',
  'shadowCopies.open',
  'bitlocker.scanVmks',
  'bitlocker.unlockVmk',
  'bitlocker.exportDecrypted',
  'raid.detect',
  'raid.assemble',
  'evidence.selectDerivedView',
  'evidence.dockerBuild',
]);
const batchBlockedOperations = new Set([
  'files.hash',
  'files.multiHash',
  'files.export',
  'searches.start',
  'ios.unlock',
  'ios.view',
  'bitlocker.unlock',
  'bitlocker.select',
]);

export async function createApplication(options: {
  dataRoot: string;
  repoRoot: string;
  cliPath?: string;
  volatilityCommand?: string;
  nativePort?: NativeEvidencePort;
  batchOutputPort?: BatchOutputPort;
  sequentialReadLimit?: number;
  desktopReveal?: boolean;
  desktopProfileRoot?: string;
  desktopProgramRoot?: string;
  reportOfflinePort?: ReportOfflinePort;
  liveInspectPort?: LiveInspectPort;
  responseBackend?: ResponseBackend;
  responseAuditFile?: ResponseAuditFile;
  responsePickFile?: () => Promise<string | undefined>;
}) {
  const readLimit =
    options.sequentialReadLimit ?? Number(process.env.MAILUO_SEQUENTIAL_READ_LIMIT ?? 1);
  if (!Number.isSafeInteger(readLimit) || readLimit < 1)
    throw new AppError('INVALID_CONFIGURATION', 'MAILUO_SEQUENTIAL_READ_LIMIT 需要正整数');
  const dataRoot = resolve(options.dataRoot);
  await mkdir(dataRoot, { recursive: true });
  const repository = new SqliteWorkspaceRepository(dataRoot);
  let responseBackend = options.responseBackend;
  let responseArtifactError: (() => Promise<never>) | undefined;
  if (!responseBackend && process.platform === 'win32' && process.arch === 'x64') {
    try {
      const artifact = await readWinInspectArtifact(options.repoRoot, 'responseArtifact');
      const port = new WinInspectResponseAdapter(
        artifact,
        () => [
          dataRoot,
          resolve(options.repoRoot),
          ...(options.desktopProfileRoot ? [options.desktopProfileRoot] : []),
          ...(options.desktopProgramRoot ? [options.desktopProgramRoot] : []),
          ...repository.listEvidence().map(({ sourcePath }) => sourcePath),
        ],
        undefined,
        join(dataRoot, 'response-state'),
      );
      responseBackend = { port, sha256: artifact.sha256 };
    } catch (error) {
      // An unavailable response pin must not prevent ordinary offline case work.
      responseArtifactError = async () => {
        throw error;
      };
    }
  }
  const response = new ResponseWorkbench(
    new ResponseAuditStore(options.responseAuditFile ?? new WorkspaceResponseAuditFile(dataRoot)),
    responseBackend,
    randomUUID,
    () => new Date(),
    responseArtifactError,
    options.responsePickFile,
  );
  const now = () => new Date().toISOString();
  const cases = new CaseService(repository, randomUUID, now);
  const packagedNative = process.platform === 'win32' && basename(options.repoRoot) === 'app.asar'
    ? join(options.repoRoot + '.unpacked', 'dist/native/win32-x64') : undefined;
  const cliPath =
    options.cliPath ??
    process.env.MAILUO_LC_CLI ??
    (packagedNative ? join(packagedNative, 'lovelycarve-cli.exe') : undefined) ??
    join(
      options.repoRoot,
      'third-party/LovelyCarve/src-tauri/target/debug',
      process.platform === 'win32' ? 'lovelycarve-cli.exe' : 'lovelycarve-cli',
    );
  const native =
    options.nativePort ??
    new NativeEvidenceAdapter(
      dataRoot,
      cliPath,
      undefined,
      options.repoRoot,
      options.desktopReveal,
    );
  const evidence = new EvidenceService(
    repository,
    new LocalDirectoryAdapter(dataRoot),
    randomUUID,
    now,
    native,
  );
  const wechatCopies = new WechatCopyAdapter(
    dataRoot,
    process.env.MAILUO_WECHAT_COPY ?? (packagedNative ? join(packagedNative, 'wechat-copy.exe') : undefined) ?? join(options.repoRoot, 'dist/native',
      process.platform === 'win32' ? 'mailuo-wechat-copy.exe' : 'mailuo-wechat-copy'),
    () => repository.listEvidence(), randomUUID, now,
  );
  const wechat = wechatUseCases(evidence, native, wechatCopies, randomUUID);
  const workflowStore = new WorkflowStore(dataRoot, now, () => repository.listEvidence(), interruptWorkflow);
  const windowsMounts = new WindowsMountService(
    native,
    [
      dataRoot,
      resolve(options.repoRoot),
      ...(options.desktopProfileRoot ? [options.desktopProfileRoot] : []),
    ],
    () => repository.listEvidence(),
  );
  const acquisition = new AcquisitionService(repository, new ReportFileAdapter(), randomUUID, now);
  let caseEpoch = 0;
  const scope = () => ({ mode: response.mode, epoch: response.epoch + caseEpoch });
  const marks = new ReportMarksService(
    acquisition.reader,
    new WorkspaceCaseMarks(dataRoot),
    now,
    scope,
  );
  const liveInspect = new LiveInspectService(
    options.liveInspectPort ??
      new WinInspectLiveAdapter(options.repoRoot, () =>
        [
          dataRoot,
          resolve(options.repoRoot),
          options.desktopProfileRoot,
          options.desktopProgramRoot,
          ...repository.listEvidence().map(({ sourcePath }) => sourcePath),
          ...repository.listCases().flatMap(({ id }) =>
            repository.listBundles(id).map(({ sourcePath }) => sourcePath),
          ),
          ...repository.listAcquisitions().map(({ sourcePath }) => sourcePath),
        ].filter((value): value is string => Boolean(value)),
      ),
    scope,
  );
  const offlineReports = new OfflineReportService(
    repository,
    options.reportOfflinePort ??
      new WinInspectOfflineAdapter(
        options.repoRoot,
        dataRoot,
        () => [
          ...repository.listEvidence().map(({ sourcePath }) => sourcePath),
          ...repository
            .listCases()
            .flatMap(({ id }) => repository.listBundles(id).map(({ sourcePath }) => sourcePath)),
        ],
        options.desktopProfileRoot,
      ),
  );
  const maxSettled = 200;
  const recovered = new Map<string, TaskRecord>();
  for (const run of repository.taskJournal.listInterrupted(maxSettled)) {
    recovered.set(run.id, {
      id: run.id,
      title: run.title,
      journalKind: run.kind,
      state: 'interrupted',
      cancellable: false,
      caseId: run.caseId,
      evidenceId: run.evidenceId,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      progress: run.progress,
      total: run.total,
      stage: run.stage,
      error: run.error,
      errorCode: run.errorCode,
    });
  }
  for (const record of repository.listInterruptedEvidenceHashes()) {
    recovered.set(record.id, {
      id: record.id,
      title: record.scope === 'source-file' ? '源文件 SHA-256' : '逻辑磁盘 SHA-256',
      state: 'interrupted',
      cancellable: false,
      evidenceHash: true,
      caseId: record.caseId,
      evidenceId: record.evidenceId,
      startedAt: record.startedAt,
      finishedAt: record.finishedAt,
      progress: record.result.bytes ?? '—',
      error: record.result.error,
      errorCode: record.result.errorCode,
      evidenceOperation: record,
    });
  }
  const tasks = new TaskService(
    randomUUID,
    now,
    [...recovered.values()].sort(
      (a, b) =>
        (a.finishedAt ?? a.startedAt).localeCompare(b.finishedAt ?? b.startedAt) ||
        a.id.localeCompare(b.id),
    ),
    maxSettled,
    { port: repository.taskJournal, ownerPid: process.pid },
  );
  const bundles = new BundleImportService(
    repository,
    new NativeBundleAdapter(dataRoot, native, () => repository.listEvidence()),
    acquisition,
    randomUUID,
    now,
  );
  const baseline = JSON.parse(
    await readFile(join(options.repoRoot, 'baseline.lock.json'), 'utf8'),
  ) as Record<string, unknown>;
  const collector = createWindowsCollection({
    dataRoot,
    repoRoot: options.repoRoot,
    baseline,
    sources: () => repository.listEvidence(),
  });
  const collections = new CollectionService(
    repository,
    collector.port,
    acquisition,
    bundles,
    randomUUID,
    now,
  );
  const ios = new IosUnlockService(evidence, native, tasks);
  const bitlocker = new BitlockerService(evidence, native, tasks);
  const capabilities = JSON.parse(
    await readFile(join(options.repoRoot, 'docs/generated/capabilities.json'), 'utf8'),
  ) as Capability[];
  const fileOperations = new FileOperationService(evidence, repository, native, now, baseline);
  const appPackage = JSON.parse(await readFile(join(options.repoRoot, 'package.json'), 'utf8'));
  const richPreview = new RichPreviewService(
    new RichPreviewAdapter(options.dataRoot, native, () => repository.listEvidence()),
    tasks,
    (id) => evidence.require(id),
    randomUUID,
  );
  const delivery = new DeliveryService(
    repository,
    new DeliveryOutputAdapter(() => repository.listEvidence()),
    tasks,
    randomUUID,
    now,
    (text) => createHash('sha256').update(text).digest('hex'),
    {
      application: '脉络智证',
      version: appPackage.version,
      baseline,
      baselineSha256: createHash('sha256')
        .update(await readFile(join(options.repoRoot, 'baseline.lock.json')))
        .digest('hex'),
    },
  );
  const lifecycle = new CaseLifecycleService(
    (id) => cases.require(id),
    () => repository.listEvidence(),
    native,
    tasks,
    (id) => richPreview.closeCase(id),
    (id) => {
      delivery.invalidateCase(id);
      synthesis.clear(id);
      assistant.clear(id);
      wechat.clear(repository.listEvidence().filter((e) => e.caseId === id).map((e) => e.id));
    },
  );
  const archiving = new Set<string>();
  function requireActiveCase(id: string) {
    if (archiving.has(id)) throw new AppError('CASE_BUSY', '案件正在归档');
    if (cases.require(id).archivedAt) throw new AppError('CASE_ARCHIVED', '请先恢复已归档案件');
  }
  const batches = new BatchFileService(
    evidence,
    fileOperations,
    native,
    repository,
    options.batchOutputPort ?? new BatchOutputAdapter(),
    tasks,
    randomUUID,
    now,
  );
  const evidenceHashes = new EvidenceHashService(
    evidence,
    new SourceHashAdapter(),
    repository,
    tasks,
    now,
    baseline,
    native,
  );
  const directoryExports = new DirectoryExportService(
    evidence,
    fileOperations,
    native,
    repository,
    new DirectoryOutputAdapter(),
    tasks,
    randomUUID,
    now,
    baseline,
  );
  const searches = new SearchService(
    repository,
    evidence,
    native,
    tasks,
    randomUUID,
    now,
    baseline,
  );
  const bookmarks = new BookmarkService(repository, evidence, searches, native, randomUUID, now);
  let closed = false;
  const disk = new SourceDiskAdapter();
  const sequentialReads = new SequentialReads((path) => disk.identify(path), readLimit);
  const memoryRoots = () => [
    dataRoot,
    ...(options.desktopProfileRoot ? [options.desktopProfileRoot] : []),
    ...(options.desktopProgramRoot ? [options.desktopProgramRoot] : []),
  ];
  const acquireMemory = async (paths: string[], signal: AbortSignal) => {
    signal.throwIfAborted();
    const release = await sequentialReads.acquireSources(paths);
    if (signal.aborted || closed) {
      release();
      signal.throwIfAborted();
      throw new AppError('WORKSPACE_CLOSED', '工作区已关闭');
    }
    return release;
  };
  const vmk = memoryVmkAdapter(
    () => new LovelyCarveSession(cliPath, {
      requireV3: true, timeoutMs: 20_000, repoRoot: options.repoRoot, cwd: dataRoot,
      env: pluginSessionEnv(dataRoot), privateTempRoot: dataRoot,
    }),
    (caseId, id) => {
      const disk = evidence.requireRaidCryptoSource(caseId, id);
      tasks.assertEvidenceIdle(id);
      return disk;
    },
    memoryRoots,
    acquireMemory,
  );
  const memoryStore = new WorkspaceMemoryStore(dataRoot);
  const memory = new MemoryService(
    repository, new OfflineMemoryAdapter(dataRoot, memoryRoots, options.volatilityCommand, vmk, acquireMemory),
    memoryStore, tasks,
    async (_caseId, destination, id, artifact) => {
      const parent = await checkedOutputDirectory(destination, repository.listEvidence());
      const images = (await Promise.all(repository.listCases().map(({ id }) => memoryStore.read(id))))
        .flatMap(({ images }) => images);
      const paths = images.map(({ path }) => path);
      const current = await Promise.all(paths.map(async (path) => await realpath(path).catch(() => path)));
      invariant(![...paths, ...current].some((path) => memoryPathOverlap(path, parent)),
        'EVIDENCE_WRITE', '请选择不包含已登记内存镜像的独立目录');
      return new ReportOutputAdapter(() => repository.listEvidence(),
        () => [...memoryRoots(), ...paths]).writeMemory(parent, id, artifact);
    },
    randomUUID, now, (value) => createHash('sha256').update(value).digest('hex'),
  );
  const resolveOriginalInvestigation = investigationSources(
    repository, evidence, native, searches, bookmarks, acquisition.reader,
  );
  const resolveInvestigation: typeof resolveOriginalInvestigation = (caseId, target, preview) =>
    target.kind === 'wechat-record' ? wechat.resolve(caseId, target)
      : target.kind === 'memory-artifact' ? memory.resolve(caseId, target)
      : resolveOriginalInvestigation(caseId, target, preview);
  const investigation = new InvestigationService(
    repository,
    new WorkspaceInvestigationStore(dataRoot),
    resolveInvestigation,
    randomUUID,
    now,
  );
  const assistant = new AssistantService({
    read: (id) => investigation.get(id),
    note: async (id, input) => { await investigation.addReviewedNote(id, input); },
    store: new WorkspaceAssistantStore(dataRoot),
    provider: (config, key) => config.provider === 'offline-deterministic'
      ? new LocalAssistant() : new OpenAIAssistant(config, key),
    now, id: randomUUID, digest: (value) => createHash('sha256').update(value).digest('hex'),
  });
  const reportOutput = new ReportOutputAdapter(
    () => repository.listEvidence(),
    () => [
      dataRoot,
      resolve(options.repoRoot),
      ...(options.desktopProfileRoot ? [options.desktopProfileRoot] : []),
      ...(options.desktopProgramRoot ? [options.desktopProgramRoot] : []),
      ...repository.listAcquisitions().flatMap(({ sourcePath }) =>
        sourcePath ? [dirname(sourcePath)] : [],
      ),
    ],
  );
  const readSynthesis = async (caseId: string, signal?: AbortSignal) =>
    synthesisInput(
      await investigation.get(caseId), repository, acquisition.reader, native, searches, dataRoot,
      (id) => tasks.assertEvidenceIdle(id),
      (owner, reportId) => marks.run(owner, reportId, { kind: 'list' }),
      signal,
      memory.synthesisResults(caseId, signal),
    );
  const synthesis = new SynthesisService({
    read: readSynthesis,
    write: (destination, id, artifact) => reportOutput.writeSynthesis(destination, id, artifact),
    id: randomUUID,
    now,
  });
  const workflowOutput = new ReportOutputAdapter(
    () => repository.listEvidence(), () => [],
  );
  const reports = new InvestigationReportService(
    reportOutput,
    async (request) => {
      const { caseId } = request;
      const selected = reportSectionsFor(request);
      const workspace = await investigation.get(caseId);
      const record = cases.require(caseId);
      const evidence = repository.listEvidence().filter((e) => e.caseId === caseId);
      const savedReports = repository.listAcquisitions().filter((e) => e.caseId === caseId);
      return {
        record,
        evidence,
        workspace,
        wi: selected.includes('wi')
          ? await Promise.all(
              savedReports.map(async (record) => ({
                record,
                marks: (await marks.run(caseId, record.id, { kind: 'list' })).marks,
              })),
            )
          : undefined,
        delivery: selected.includes('delivery') ? delivery.reportSummary(caseId) : undefined,
      };
    },
    (receipt, items) => investigation.recordExport(receipt, items),
    randomUUID,
    now,
  );
  async function lockSource(evidenceId: string) {
    const record = evidence.require(evidenceId);
    if (record.kind !== 'native') return () => {};
    const release = await sequentialReads.acquire(record.sourcePath);
    if (closed) {
      release();
      throw new AppError('WORKSPACE_CLOSED', '工作区已关闭');
    }
    return release;
  }
  async function startSequentialRead(evidenceId: string, start: () => TaskRecord) {
    const release = await lockSource(evidenceId);
    try {
      const task = start();
      void tasks.completion(task.id).then(release, release);
      return task;
    } catch (error) {
      release();
      throw error;
    }
  }
  let engines: EngineStatus[] = [
    {
      id: 'logical-directory',
      name: 'Node.js 逻辑检材',
      state: 'available',
      detail: '只读目录浏览、范围预览、SHA-256；独立能力，不代表镜像引擎已接入',
    },
    {
      id: 'lovelycarve',
      name: 'LovelyCarve CLI',
      state: 'unavailable',
      detail: '尚未探测原生二进制；源码和插件已固定',
    },
    collector.initial,
  ];
  async function probe(): Promise<EngineStatus[]> {
    engines[2] = await collector.probe();
    try {
      await access(cliPath, constants.X_OK);
      const session = new LovelyCarveSession(cliPath, {
        timeoutMs: 15_000,
        requireV3: true,
        repoRoot: options.repoRoot,
        env: pluginSessionEnv(dataRoot),
        cwd: dataRoot,
      });
      try {
        const descriptor = await session.request('system get');
        engines[1] = {
          id: 'lovelycarve',
          name: 'LovelyCarve CLI',
          state: 'available',
          detail: '握手通过；已提供打开、目录分页与范围读取入口，格式支持与其他能力仍需逐项验收',
          descriptor,
        };
      } finally {
        await session.close();
      }
    } catch (error) {
      engines[1] = {
        id: 'lovelycarve',
        name: 'LovelyCarve CLI',
        state: 'unavailable',
        detail: errorMessage(error),
      };
    }
    return engines.map((item) => ({ ...item }));
  }
  async function locateSynthesisLink(caseId: string, link: SynthesisLink, fixedTime?: SynthesisEvent): Promise<InvestigationLanding> {
    if (link.nativeLocator && link.evidenceId) {
      const record = evidence.require(link.evidenceId);
      invariant(record.caseId === caseId && !record.detachedAt, 'CASE_EVIDENCE', '此检材已移除登记或不在本案');
      tasks.assertEvidenceIdle(record.id);
      invariant(native.locateSynthesisEvent, 'TIMELINE_UNSUPPORTED', '此引擎无法回跳统一时间线');
      const { eventId, epochSeconds, kind, stamp } = link.nativeLocator;
      const event = await native.locateSynthesisEvent(record, eventId, epochSeconds, kind, stamp);
      const time = projectTime(event.originalTime, event.epochSeconds);
      invariant(
        (event.content || event.action || event.sourceId) === link.original &&
          event.sourceId === link.ref.link && event.source === link.ref.origin &&
          (!fixedTime || (time.sortEpochNs === fixedTime.sortEpochNs && time.rawTimestamp === fixedTime.rawTimestamp)),
        'INVESTIGATION_SOURCE_CHANGED', '原时间线事件与快照不一致',
      );
      return { kind: 'synthesis-native', evidenceId: record.id, event };
    }
    if (link.target) {
      if ('evidenceId' in link.target) tasks.assertEvidenceIdle(link.target.evidenceId);
      if (link.reportId)
        invariant(repository.getAcquisitionRecord(caseId, link.reportId)?.sha256 === link.reportSha256,
          'INVESTIGATION_SOURCE_CHANGED', '原报告与快照不一致');
      const resolved = await resolveInvestigation(caseId, link.target, true);
      if (link.target.kind === 'memory-artifact')
        invariant(resolved.capture.sourceDigest === link.artifactSha256,
          'INVESTIGATION_SOURCE_CHANGED', '离线内存分析记录与快照不一致');
      return resolved.landing;
    }
    if (link.noteId) {
      invariant((await investigation.get(caseId)).notes.some((n) => n.id === link.noteId),
        'INVESTIGATION_NOTE_NOT_FOUND', '人工记录已移除');
      return { kind: 'note', noteId: link.noteId };
    }
    if (link.reportId && link.reportSha256 && link.artifactSha256) {
      invariant(repository.getAcquisitionRecord(caseId, link.reportId)?.sha256 === link.reportSha256,
        'INVESTIGATION_SOURCE_CHANGED', '原报告与快照不一致');
      const { runs } = await savedWiTimelines(dataRoot, caseId, repository.listAcquisitions(), link.ref.link);
      const index = Number(link.ref.rowIndex);
      const row = runs.find((r) => r.reportId === link.reportId && r.sha256 === link.artifactSha256)?.analysis.timeline[index];
      invariant(row, 'INVESTIGATION_SOURCE_CHANGED', '找不到快照所引用的 W3 派生事件');
      return { kind: 'wi-derived', reportId: link.reportId, event: row, sha256: link.artifactSha256, index };
    }
    throw new AppError('SYNTHESIS_LOCATION', '原记录结构异常；请使用来源行号查看原始报告');
  }
  async function invoke(raw: unknown): Promise<AppResponse> {
    let leave: (() => void) | undefined;
    let sqliteRead = false;
    try {
      if (closed) throw new AppError('WORKSPACE_CLOSED', '工作区已关闭');
      const denied = response.rejection(raw) ?? acquisitionModeRejection(raw, response.mode);
      if (denied) return denied;
      if (response.handles(raw)) return { ok: true, data: await response.invoke(raw) };
      const parsed = requestSchema.safeParse(raw);
      if (!parsed.success)
        throw new AppError(
          'INVALID_REQUEST',
          parsed.error.issues
            .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
            .join('; '),
        );
      const request = parsed.data;
      sqliteRead = request.operation.startsWith('files.sqlite');
      if (!savedReads.has(request.operation)) {
        const owner =
          'caseId' in request
            ? request.caseId
            : 'evidenceId' in request
              ? evidence.require(request.evidenceId).caseId
              : 'searchId' in request
                ? repository.getSearch(request.searchId)?.caseId
                : undefined;
        if (
          owner &&
          !(request.operation === 'delivery.prepare' && cases.require(owner).archivedAt)
        ) {
          requireActiveCase(owner);
          const evidenceId =
            'evidenceId' in request
              ? request.evidenceId
              : 'searchId' in request
                ? repository.getSearch(request.searchId)?.evidenceId
                : undefined;
          const bookmarkSource =
            request.operation === 'bookmarks.save' || request.operation === 'bookmarks.locate';
          if (bookmarkSource && evidence.require(request.evidenceId).caseId !== owner)
            throw new AppError('CASE_EVIDENCE', '书签检材不属于此案件');
          if (
            evidenceId &&
            request.operation !== 'evidence.detach' &&
            evidence.require(evidenceId).detachedAt
          )
            throw new AppError('EVIDENCE_DETACHED', '检材已移除登记，请先恢复原登记');
          const detach = request.operation === 'evidence.detach';
          leave = lifecycle.enter(
            owner,
            detach ? undefined : evidenceId,
            detach || bookmarkSource || exclusiveCaseOperations.has(request.operation),
          );
        }
      }
      if (
        'evidenceId' in request &&
        request.evidenceId &&
        batchBlockedOperations.has(request.operation)
      )
        tasks.assertNoBatch(request.evidenceId);
      let data: unknown;
      switch (request.operation) {
        case 'disks.list':
          data = await windowsMounts.disks();
          break;
        case 'mounts.create':
        case 'mounts.delete':
        case 'mounts.list':
        case 'mounts.share':
        case 'mounts.unshare':
        case 'mounts.pointsGet':
        case 'mounts.pointsList':
        case 'mounts.pointsCreate':
          data = await windowsMounts.run(evidence.require(request.evidenceId), request);
          break;
        case 'recovery.history':
        case 'recovery.pause':
        case 'recovery.resume':
        case 'recovery.delete':
        case 'recovery.options':
        case 'recovery.scan':
        case 'recovery.page':
        case 'recovery.preview':
        case 'recovery.export': {
          const record = evidence.require(request.evidenceId);
          const recovery = native.recovery?.bind(native);
          if (record.kind !== 'native' || !recovery)
            throw new AppError('RECOVERY_UNSUPPORTED', '此检材不能使用文件恢复');
          if (
            !['recovery.history', 'recovery.pause', 'recovery.resume'].includes(request.operation)
          )
            tasks.assertEvidenceIdle(record.id);
          if (request.operation === 'recovery.scan' || request.operation === 'recovery.export') {
            const action =
              request.operation === 'recovery.export'
                ? {
                    ...request,
                    destination: await checkedOutputDirectory(
                      request.destination,
                      repository.listEvidence(),
                    ),
                  }
                : request;
            data = await startSequentialRead(record.id, () => {
              tasks.assertEvidenceIdle(record.id);
              return tasks.start(
                action.operation === 'recovery.export'
                  ? '导出恢复候选'
                  : action.mode === 'ntfs'
                    ? '扫描 NTFS 删除文件'
                    : '按签名雕刻文件',
                async (signal, progress) =>
                  JSON.stringify(await recovery(record, action, signal, progress)),
                record.caseId,
                action.operation === 'recovery.export',
                record.id,
                {
                  journalKind:
                    action.operation === 'recovery.scan' ? 'recovery-scan' : 'recovery-export',
                  cancellable: action.operation === 'recovery.scan',
                  outcome: (result) => {
                    const observed = JSON.parse(result) as RecoveryScan | RecoveryExport;
                    if ('recovered' in observed && !observed.recovered) return 'failed';
                    return observed.warnings.length ? 'partial' : 'succeeded';
                  },
                },
              );
            });
          } else if (request.operation === 'recovery.preview') {
            const unlock = await lockSource(record.id);
            try {
              tasks.assertEvidenceIdle(record.id);
              data = await recovery(record, request);
            } finally {
              unlock();
            }
          } else {
            data = await recovery(record, request);
          }
          break;
        }
        case 'timeline.status':
        case 'timeline.build':
        case 'timeline.page':
        case 'timeline.types':
        case 'timeline.buckets':
        case 'timeline.range':
        case 'timeline.export':
        case 'timeline.locate':
        case 'timeline.usn': {
          const record = evidence.require(request.evidenceId);
          if (record.kind !== 'native' || !native.timeline)
            throw new AppError('TIMELINE_UNSUPPORTED', '此检材不能使用 NTFS 时间线');
          if (request.operation === 'timeline.build' || request.operation === 'timeline.export') {
            tasks.assertEvidenceIdle(record.id);
            const action =
              request.operation === 'timeline.export'
                ? {
                    ...request,
                    destination: await checkedOutputPath(
                      request.destination,
                      repository.listEvidence(),
                    ),
                  }
                : request;
            data = tasks.start(
              request.operation === 'timeline.build' ? '建立 NTFS 时间线' : '导出 NTFS 时间线',
              async (signal) => JSON.stringify(await native.timeline!(record, action, signal)),
              record.caseId,
              true,
              record.id,
              { cancellable: false },
            );
          } else {
            tasks.assertEvidenceIdle(record.id);
            data = await native.timeline(record, request);
          }
          break;
        }
        case 'bcp.catalog':
          data = await evidence.bcp(request.evidenceId, { kind: 'catalog' });
          break;
        case 'bcp.rows':
          data = await evidence.bcp(request.evidenceId, {
            kind: 'rows',
            snapshotId: request.snapshotId,
            code: request.code,
            cursor: request.cursor,
          });
          break;
        case 'synthesis.capture':
          invariant(response.mode === 'read-only-case', 'SYNTHESIS_MODE', '请在只读案件模式使用综合研判');
          data = await synthesis.capture(request.caseId);
          break;
        case 'synthesis.timeline':
          data = synthesis.timeline(request);
          break;
        case 'synthesis.export':
          data = await synthesis.export(request);
          break;
        case 'synthesis.correlate':
          data = synthesis.correlate(request);
          break;
        case 'synthesis.results':
          data = synthesis.results(request);
          break;
        case 'synthesis.save':
          data = await synthesis.save(request);
          break;
        case 'synthesis.add': {
          const item = synthesis.item(request);
          const { event } = item;
          // Persistent derived citation; never substitute a live analysis for a fixed result.
          const citation = {
            title: item.title,
            basis: item.basis,
            flags: item.flags,
            sources: item.sources.map((source) => {
              const { ref, label, original, evidenceId, reportId, reportSha256, artifactSha256,
                noteId, human, observations, nativeLocator, target } = source;
              return { ref, label, original, evidenceId, reportId, reportSha256, artifactSha256,
                noteId, human, observations, nativeLocator, target };
            }),
          };
          const raw = event?.rawTimestamp;
          const original = raw == null ? null
            : (typeof raw === 'object' ? JSON.stringify(raw) : String(raw)).slice(0, 8192);
          const capture: InvestigationCapture = {
            evidenceId: null,
            evidenceLabel: '综合研判 · ' + (event ? '统一时间线' : '跨检材关联'),
            volumeId: null,
            volumeLabel: null,
            size: null,
            ref: {
              basis: 'logical-only',
              origin: request.snapshotId,
              link: item.entry,
              limitation: '综合研判快照；各原始来源见快照引用',
            },
            sourceDigest: createHash('sha256').update(JSON.stringify([citation, event])).digest('hex'),
            title: item.title.slice(0, 4096),
            summary: [item.basis, ...item.flags, `${item.sources.length} 条来源`].join(' · '),
            synthesis: citation,
            times: event ? [{
              role: event.timeRole,
              original,
              display: event.sortEpochNs !== null ? event.sortEpochNs + ' ns (Unix UTC)' : null,
              basis: event.timezoneBasis + ' · ' + event.precision,
              unit: event.timezoneBasis === 'native-unix' ? 'unix-seconds' : 'source-text',
            }] : [],
          };
          await investigation.addSynthesis(
            request.caseId, { kind: 'synthesis', snapshotId: request.snapshotId, entry: item.entry },
            capture,
          );
          data = { added: true };
          break;
        }
        case 'synthesis.locate': {
          const item = synthesis.item(request);
          const link = item.sources[request.refIndex];
          invariant(link, 'SYNTHESIS_ITEM', '快照中没有该来源');
          data = await locateSynthesisLink(request.caseId, link, item.event);
          break;
        }
        case 'synthesis.locateCitation': {
          const saved = await investigation.locate(request.caseId, request.itemId);
          invariant(saved.kind === 'synthesis', 'SYNTHESIS_ITEM', '该条目不是综合研判快照');
          const link = saved.citation.sources[request.refIndex];
          invariant(link, 'SYNTHESIS_ITEM', '快照中没有该来源');
          data = await locateSynthesisLink(request.caseId, link);
          break;
        }
        case 'wechat.scan':
          tasks.assertEvidenceIdle(request.evidenceId);
          data = await wechat.scan(request.evidenceId, new AbortController().signal);
          break;
        case 'wechat.prepare':
          tasks.assertEvidenceIdle(request.evidenceId);
          data = await wechat.prepare(request.evidenceId, request.scanId, request.nodeId, request.key, new AbortController().signal);
          break;
        case 'wechat.runs':
          data = await wechatCopies.runs(wechat.owns(request.evidenceId).id);
          break;
        case 'wechat.page':
          data = await wechatCopies.page(wechat.owns(request.evidenceId).id, request.runId, request.table, request.filter, request.page);
          break;
        case 'wechat.attachment':
          tasks.assertEvidenceIdle(request.evidenceId);
          data = await wechat.attachment(request.evidenceId, request.runId, request.sourceTable, request.rowId);
          break;
        case 'wechat.export':
          data = await wechatCopies.export(wechat.owns(request.evidenceId).id, request.runId, request.table, request.filter, request.format);
          break;
        case 'wechat.add':
          data = await investigation.addRecords(request.caseId, request.targets);
          break;
        case 'workflow.list':
          cases.require(request.caseId);
          data = await workflowStore.list(request.caseId);
          break;
        case 'workflow.start': {
          const { input, caseId } = request;
          invariant(response.mode === 'read-only-case', 'WORKFLOW_MODE', '请在只读案件模式启动工作流');
          requireActiveCase(caseId);
          const evidenceId = 'evidenceId' in input ? wechat.owns(input.evidenceId, caseId).id : undefined;
          if (evidenceId) tasks.assertEvidenceIdle(evidenceId);
          const release = lifecycle.enter(caseId, evidenceId, true);
          let task: TaskRecord;
          let state: TaskRecord['state'] = 'failed';
          const id = randomUUID();
          workflowStore.mark(id, true);
          try {
            task = tasks.start('工作流 · ' + workflowLabels[input.template], async (signal, progress) => {
              await Promise.resolve();
              const run: WorkflowRun = {
                id, taskId: task.id, caseId, template: input.template,
                target: 'reportId' in input ? { reportId: input.reportId } : { evidenceId: input.evidenceId },
                state: 'running', createdAt: task.startedAt, steps: [],
              };
              const directory = await workflowStore.artifacts(caseId, id);
              const steps = workflowSteps(caseId, input, {
                evidence, native, wechat, copies: wechatCopies, investigation, reader: acquisition.reader, offlineReports,
                synthesis: (signal) => new SynthesisService({
                  read: (id) => readSynthesis(id, signal),
                  write: (destination, artifactId, artifact) => workflowOutput.writeSynthesis(destination, artifactId, artifact),
                  id: randomUUID, now,
                }),
              });
              const result = await executeWorkflow(run, steps, { directory }, signal, async (snapshot) => {
                await workflowStore.save(snapshot);
                progress(String(snapshot.steps.filter((step) => step.finishedAt).length), String(snapshot.steps.length));
              }, now);
              state = result.state;
              return result.id;
            }, caseId, true, evidenceId, { outcome: () => state });
          } catch (error) {
            workflowStore.mark(id, false);
            release();
            throw error;
          }
          void tasks.completion(task.id).finally(() => {
            workflowStore.mark(id, false);
            release();
          });
          data = { runId: id, task };
          break;
        }
        case 'memory.engines':
          data = await memory.engines();
          break;
        case 'memory.list':
          data = await memory.list(request.caseId);
          break;
        case 'memory.register':
        case 'memory.start':
        case 'memory.export':
          invariant(response.mode === 'read-only-case', 'MEMORY_MODE_FORBIDDEN', '请在只读案件模式下使用离线内存分析');
          data = request.operation === 'memory.register'
            ? await memory.register(request.caseId, request.path, request.raw)
            : request.operation === 'memory.start'
              ? await memory.start(request.caseId, request.imageId, request.input)
              : await memory.export(request.caseId, request.runId, request.destination, request.format);
          break;
        case 'memory.cancel':
          data = await memory.cancel(request.caseId, request.runId);
          break;
        case 'memory.page':
          data = await memory.page(request.caseId, request.runId, request.page, request.pageSize);
          break;
        case 'assistant.settings':
        case 'assistant.configure':
        case 'assistant.get':
        case 'assistant.preview':
        case 'assistant.confirm':
        case 'assistant.generate':
        case 'assistant.cancel':
        case 'assistant.review':
          data = await assistant.invoke(request);
          break;
        case 'investigation.get':
          data = await investigation.get(request.caseId);
          break;
        case 'investigation.change':
          if (request.change.kind === 'add' && 'evidenceId' in request.change.target)
            tasks.assertNoBatch(request.change.target.evidenceId);
          data = await investigation.change(request.caseId, request.change);
          break;
        case 'investigation.locate':
          data = await investigation.locate(request.caseId, request.itemId);
          break;
        case 'reports.export':
          invariant(response.mode === 'read-only-case', 'REPORT_MODE_FORBIDDEN', '请在只读案件模式下生成报告');
          data = await reports.export(request);
          break;
        case 'bookmarks.list':
          data = bookmarks.list(request.caseId);
          break;
        case 'bookmarks.export':
          data = await exportBookmarkList(
            bookmarks.exportSelection(request.caseId, request.bookmarkIds),
            request.destination,
            repository.listEvidence(),
          );
          break;
        case 'bookmarks.save':
          tasks.assertEvidenceIdle(request.evidenceId);
          data = await bookmarks.save(request);
          break;
        case 'bookmarks.note':
          data = bookmarks.note(request.caseId, request.bookmarkId, request.note);
          break;
        case 'bookmarks.remove':
          data = bookmarks.remove(request.caseId, request.bookmarkId);
          break;
        case 'bookmarks.locate':
          tasks.assertEvidenceIdle(request.evidenceId);
          data = await bookmarks.locate(request.caseId, request.evidenceId, request.bookmarkId);
          break;
        case 'cases.runtime':
          data = await lifecycle.runtime(request.caseId);
          break;
        case 'cases.open':
          requireActiveCase(request.caseId);
          data = lifecycle.open(request.caseId);
          caseEpoch++;
          break;
        case 'cases.close':
          requireActiveCase(request.caseId);
          response.leave();
          data = lifecycle.close(request.caseId);
          break;
        case 'cases.archive': {
          const id = request.caseId;
          const record = cases.require(id);
          if (record.archivedAt) {
            data = record;
            break;
          }
          requireActiveCase(id);
          response.leave();
          archiving.add(id);
          try {
            await tasks.completion(lifecycle.close(id).id);
            const state = await lifecycle.runtime(id);
            if (state.state !== 'closed')
              throw new AppError(
                'CASE_CLOSE_FAILED',
                state.resources
                  .filter((r) => !r.released)
                  .map((r) => `${r.resource}：${r.error ?? '未释放'}`)
                  .join('；'),
              );
            data = cases.setArchived(id, true);
          } finally {
            archiving.delete(id);
          }
          break;
        }
        case 'cases.restore': {
          const id = request.caseId;
          if (archiving.has(id)) throw new AppError('CASE_BUSY', '案件正在归档');
          const record = cases.require(id);
          if (!record.archivedAt) {
            data = record;
            break;
          }
          data = cases.setArchived(id, false);
          lifecycle.open(id);
          delivery.invalidateCase(id);
          break;
        }
        case 'cases.nativeOpen':
          data = await lifecycle.nativeOpen(request.caseId, request.evidenceId);
          break;
        case 'cases.nativeLock':
          data = await lifecycle.nativeLock(request.caseId, request.evidenceId, request.locked);
          break;
        case 'cases.nativeList':
        case 'system.pathsGet':
        case 'system.pathsReveal':
          if (!native.nativeSystem)
            throw new AppError('UNSUPPORTED_OPERATION', '原生系统接口不可用');
          data = await native.nativeSystem(request);
          break;
        case 'evidence.nativeImages':
        case 'cases.nativeEvidenceList':
        case 'cases.nativeEvidenceRemove':
        case 'cases.nativeRemove':
        case 'cases.nativeRename': {
          const record = evidence.require(request.evidenceId);
          if (!native.nativeCaseSystem || record.kind !== 'native')
            throw new AppError('UNSUPPORTED_OPERATION', '本检材无法访问原生案件台账');
          if (nativeCaseSystemWrites.some((operation) => operation === request.operation))
            tasks.assertEvidenceIdle(record.id);
          const sources =
            request.operation === 'cases.nativeEvidenceList'
              ? repository
                  .listEvidence()
                  .filter((entry) => entry.caseId === record.caseId && entry.kind === 'native')
                  .map((entry) => entry.sourcePath)
              : [];
          data = await native.nativeCaseSystem(record, request, sources);
          if (
            request.operation === 'cases.nativeRemove' ||
            request.operation === 'cases.nativeEvidenceRemove'
          )
            await lifecycle.nativeRegistryChanged(record.caseId);
          break;
        }
        case 'delivery.prepare':
          data = delivery.prepare(request.caseId);
          break;
        case 'delivery.page':
          data = delivery.page(
            request.caseId,
            request.snapshotId,
            request.section,
            request.page,
            request.pageSize,
          );
          break;
        case 'delivery.export':
          data = delivery.export(request.caseId, request.snapshotId, request.destination);
          break;
        case 'bitlocker.status':
          data = await bitlocker.status(request.evidenceId);
          break;
        case 'bitlocker.select':
          data = await bitlocker.select(request.evidenceId, request.partitionId);
          break;
        case 'bitlocker.unlock':
          data = await bitlocker.start(
            request.evidenceId,
            request.partitionId,
            request.recoveryPassword,
          );
          break;
        case 'ios.status':
          data = await ios.status(request.evidenceId);
          break;
        case 'ios.view':
          data = await ios.view(request.evidenceId, request.view);
          break;
        case 'ios.unlock':
          data = await ios.start(request.evidenceId, request.password);
          break;
        case 'searches.start': {
          const start = () => {
            tasks.assertNoBatch(request.evidenceId);
            return searches.start(
              request.evidenceId,
              request.mode,
              request.query,
              request.encoding,
              request.volumeKey,
            );
          };
          data =
            request.mode === 'content'
              ? await startSequentialRead(request.evidenceId, start)
              : start();
          break;
        }
        case 'searches.nativeHistory':
        case 'evidence.badRegions':
          data = await evidence.nativeExport(request);
          break;
        case 'searches.delete':
          tasks.assertEvidenceIdle(request.evidenceId);
          data = await evidence.nativeExport(request);
          break;
        case 'searches.export':
        case 'evidence.exportRaw': {
          const record = evidence.require(request.evidenceId);
          if (record.kind !== 'native') throw new AppError('NOT_NATIVE', '此操作需要原生检材');
          tasks.assertEvidenceIdle(record.id);
          const raw = request.operation === 'evidence.exportRaw';
          const getView = () => native.sessionToken(record.id, { bindView: true });
          const token = await getView();
          const target = await checkedStreamTarget(
            request.destination,
            dataRoot,
            repository.listEvidence(),
          );
          const task = await startSequentialRead(record.id, () => {
            tasks.assertEvidenceIdle(record.id);
            return tasks.start(
              raw ? '导出 RAW 镜像' : '导出搜索 CSV',
              async (signal, progress) => {
                let csv: ReturnType<typeof nativeCsvResult.parse> | undefined;
                let image: ReturnType<typeof nativeRawResult.parse> | undefined;
                const receipt = await verifiedStreamOutput(
                  target,
                  async (destination) => {
                    signal.throwIfAborted();
                    if (raw) {
                      let writing = true;
                      // JSONL doesn't emit progress for a blocking export; observe staged bytes.
                      const timer = setInterval(() => {
                        void lstat(destination, { bigint: true }).then(
                          (info) => {
                            if (writing && info.isFile()) progress(info.size.toString(), '');
                          },
                          () => {},
                        );
                      }, 300);
                      try {
                        image = nativeRawResult.parse(
                          await evidence.nativeExport({ ...request, destination }, signal),
                        );
                        progress(image.bytesWritten, image.bytesWritten);
                        return image.bytesWritten;
                      } finally {
                        writing = false;
                        clearInterval(timer);
                      }
                    }
                    const result = await evidence.nativeExport({ ...request, destination }, signal);
                    csv = nativeCsvResult.parse(result);
                    return undefined;
                  },
                  async () => {
                    if ((await getView()) !== token)
                      throw new AppError('NATIVE_VIEW_CHANGED', '导出所属检材视图已切换');
                    const current = await checkedStreamTarget(
                      target,
                      dataRoot,
                      repository.listEvidence(),
                    );
                    if (current !== target) throw new AppError('UNSAFE_PATH', '导出目录已切换');
                    signal.throwIfAborted();
                  },
                  now,
                  raw ? undefined : csvOutputCheck(() => csv!.recordCount),
                  signal,
                );
                if (image) {
                  return JSON.stringify({
                    ...image,
                    ...receipt,
                    mode: (raw ? request.mode : undefined) ?? 'source',
                    readFaultPolicy:
                      (raw ? request.readFaultPolicy : undefined) ?? 'zeroFillAndReport',
                  });
                }
                const { outputPath: _, ...report } = csv!;
                return JSON.stringify({ ...report, ...receipt });
              },
              record.caseId,
              true,
              record.id,
              {
                journalKind: raw ? 'image-export' : 'search-export',
                cancellable: raw,
                outcome: (result) =>
                  JSON.parse(result).readFaultsDetected ? 'partial' : 'succeeded',
              },
            );
          });
          const release = leave;
          leave = undefined;
          void tasks.completion(task.id).then(release, release);
          data = task;
          break;
        }
        case 'searches.history':
          data = searches.history(request.evidenceId);
          break;
        case 'searches.historyPage':
          data = searches.historyPage(request.evidenceId, request.page, request.pageSize);
          break;
        case 'searches.page':
          data = await searches.page(request.searchId, request.cursor, request.pageSize);
          break;
        case 'searches.locate':
          data = await searches.locate(request.searchId, request.hit);
          break;
        case 'workspace.get': {
          const includeStatic = request.includeStatic !== false;
          data = {
            protocolVersion,
            caseStates: lifecycle.summaries(),
            cases: repository.listCases(),
            evidence: repository.listEvidence(),
            acquisitions: repository.listAcquisitions(),
            tasks: tasks.list(request.taskDetails),
            capabilities: includeStatic ? capabilities : [],
            engines,
            environment: { platform: process.platform, node: process.versions.node, dataRoot },
            baseline: includeStatic ? baseline : {},
          } satisfies Workspace;
          break;
        }
        case 'cases.create':
          data = cases.create(request.name);
          break;
        case 'cases.rename':
          data = cases.rename(request.caseId, request.name);
          break;
        case 'evidence.addDirectory':
          cases.require(request.caseId);
          data = await evidence.addDirectory(request.caseId, request.path);
          break;
        case 'evidence.detach': {
          const record = evidence.require(request.evidenceId);
          if (record.caseId !== request.caseId)
            throw new AppError('CASE_EVIDENCE', '检材不属于此案件');
          tasks.assertEvidenceIdle(record.id);
          await richPreview.closeEvidence(record.caseId, record.id);
          data = await evidence.detach(record.caseId, record.id);
          delivery.invalidateCase(record.caseId);
          break;
        }
        case 'evidence.addNative':
          cases.require(request.caseId);
          data = await evidence.addNative(request.caseId, request.path);
          break;
        case 'evidence.closeNative': {
          const stoppingBatch = tasks.stopBatch(request.evidenceId);
          if (stoppingBatch) await stoppingBatch;
          const record = evidence.require(request.evidenceId);
          try {
            await richPreview.closeEvidence(record.caseId, record.id);
          } finally {
            data = await evidence.closeNative(request.evidenceId);
          }
          break;
        }
        case 'timezones.get':
          data = await evidence.timezonesGet(request.evidenceId);
          break;
        case 'timezones.set':
          tasks.assertEvidenceIdle(request.evidenceId);
          data = await evidence.timezonesSet(request.evidenceId, request.zone, request.scope);
          break;
        case 'files.get':
          data = await evidence.fileMetadata(request.evidenceId, request.path);
          break;
        case 'files.list':
          data = await evidence.list(
            request.evidenceId,
            request.path,
            request.page,
            request.pageSize,
            request.cursor,
          );
          break;
        case 'files.richPrepare':
          data = richPreview.prepare(request.evidenceId, request.path);
          break;
        case 'files.richRelease':
          await richPreview.release(request.caseId, request.previewId);
          data = null;
          break;
        case 'files.preview':
          data = await evidence.preview(
            request.evidenceId,
            request.path,
            request.offset,
            request.length,
          );
          break;
        case 'files.binary':
        case 'files.gguf':
        case 'files.zip':
        case 'files.zipMember':
        case 'files.vimSwap':
          data = await evidence.structuredPreview(request.evidenceId, request.path, request);
          break;
        case 'evidence.detectOs':
        case 'evidence.detectPlatform':
        case 'plugins.list':
        case 'plugins.install':
        case 'plugins.uninstall':
        case 'plugins.restart':
        case 'plugins.functions':
        case 'plugins.systems':
        case 'plugins.tasksList':
        case 'plugins.taskGet':
        case 'plugins.taskCreate':
        case 'plugins.taskStart':
        case 'plugins.taskCancel':
        case 'plugins.taskRestart':
        case 'plugins.taskDelete':
        case 'plugins.setPostActions':
        case 'analysis.tree':
        case 'analysis.records':
        case 'analysis.recordDetail':
        case 'analysis.runAudit':
          data = await evidence.pluginAnalysis(request);
          break;
        case 'files.flatList':
        case 'files.extCounts':
        case 'files.emptyDirs':
        case 'files.childCounts':
        case 'files.ancestors':
        case 'files.lookup':
        case 'files.identify':
        case 'files.strings':
          data = await evidence.browseTools(request);
          break;
        case 'engines.modules': {
          const { descriptor, modules } = await queryEngineModules(cliPath, options.repoRoot, {
            cwd: dataRoot,
            env: pluginSessionEnv(dataRoot),
          });
          engines[1] = {
            id: 'lovelycarve',
            name: 'LovelyCarve CLI',
            state: 'available',
            detail: '固定协议握手及模块清单查询通过',
            descriptor,
          };
          data = modules;
          break;
        }
        case 'evidence.derivedViews':
          data = await evidence.raidCrypto(request);
          break;
        case 'evidence.selectDerivedView':
          tasks.assertEvidenceIdle(request.evidenceId);
          data = await evidence.raidCrypto(request);
          break;
        case 'filevault.inspect':
        case 'encryptedVolumes.unlock':
        case 'shadowCopies.list':
        case 'shadowCopies.open':
        case 'bitlocker.scanVmks':
        case 'bitlocker.unlockVmk':
        case 'raid.detect':
        case 'raid.assemble': {
          const primary = evidence.require(request.evidenceId);
          const sourceIds = raidCryptoSourceIds(request);
          const members = [...new Set(sourceIds)].map((id) =>
            evidence.requireRaidCryptoSource(primary.caseId, id),
          );
          const locks: (() => void)[] = [];
          try {
            tasks.assertEvidenceIdle(primary.id);
            for (const member of members) {
              if (member.id !== primary.id)
                locks.push(lifecycle.enter(primary.caseId, member.id, true));
              tasks.assertEvidenceIdle(member.id);
            }
            const reader = await sequentialReads.acquireSources(
              [primary, ...members].map((record) => record.sourcePath),
            );
            locks.push(reader);
            if (closed) throw new AppError('WORKSPACE_CLOSED', '工作区已关闭');
            data = await evidence.raidCrypto(request, sourceIds);
          } finally {
            locks.reverse().forEach((release) => release());
          }
          break;
        }
        case 'bitlocker.exportDecrypted': {
          const record = evidence.require(request.evidenceId);
          tasks.assertEvidenceIdle(record.id);
          await evidence.raidCrypto(request);
          const getView = () => native.sessionToken(record.id, { bindView: true });
          const token = await getView();
          const target = await checkedStreamTarget(
            request.destination,
            dataRoot,
            repository.listEvidence(),
          );
          const task = await startSequentialRead(record.id, () => {
            tasks.assertEvidenceIdle(record.id);
            return tasks.start(
              '导出 BitLocker 明文镜像',
              async (signal, progress) => {
                const receipt = await verifiedStreamOutput(
                  target,
                  async (destination) => {
                    signal.throwIfAborted();
                    let writing = true;
                    const timer = setInterval(() => {
                      void lstat(destination, { bigint: true }).then(
                        (info) => {
                          if (writing && info.isFile()) progress(info.size.toString(), '');
                        },
                        () => {},
                      );
                    }, 300);
                    try {
                      const bytes = await evidence.raidCrypto(
                        { ...request, destination },
                        [],
                        signal,
                      );
                      if (typeof bytes !== 'string')
                        throw new AppError('ENGINE_SCHEMA', '原生未返回导出字节数');
                      progress(bytes, bytes);
                      return bytes;
                    } finally {
                      writing = false;
                      clearInterval(timer);
                    }
                  },
                  async () => {
                    if ((await getView()) !== token)
                      throw new AppError('NATIVE_VIEW_CHANGED', '导出所属检材视图已切换');
                    if (
                      (await checkedStreamTarget(target, dataRoot, repository.listEvidence())) !==
                      target
                    )
                      throw new AppError('UNSAFE_PATH', '导出目录已切换');
                    signal.throwIfAborted();
                  },
                  now,
                  undefined,
                  signal,
                );
                return JSON.stringify({ ...receipt, partitionId: request.partitionId });
              },
              record.caseId,
              true,
              record.id,
              { journalKind: 'bitlocker-export', cancellable: true },
            );
          });
          const release = leave;
          leave = undefined;
          void tasks.completion(task.id).then(release, release);
          data = task;
          break;
        }
        case 'evidence.multiHash': {
          const record = evidence.require(request.evidenceId);
          if (record.kind !== 'native') throw new AppError('NOT_NATIVE', '整盘哈希需要原生镜像');
          tasks.assertEvidenceIdle(record.id);
          const token = await native.sessionToken(record.id, { bindView: true });
          const task = await startSequentialRead(record.id, () => {
            tasks.assertEvidenceIdle(record.id);
            return tasks.start(
              '整盘多算法哈希',
              async () => {
                if ((await native.sessionToken(record.id, { bindView: true })) !== token)
                  throw new AppError('NATIVE_VIEW_CHANGED', '哈希所属检材视图已切换');
                const result = imageMultiDigest.parse(await evidence.inspectTools(request));
                return JSON.stringify({ ...result, readFaultPolicy: request.readFaultPolicy });
              },
              record.caseId,
              true,
              record.id,
              {
                journalKind: 'image-multi-hash',
                cancellable: false,
                outcome: (result) =>
                  imageMultiDigest.parse(JSON.parse(result)).readFaultsDetected
                    ? 'partial'
                    : 'succeeded',
              },
            );
          });
          const release = leave;
          leave = undefined;
          void tasks.completion(task.id).then(release, release);
          data = task;
          break;
        }
        case 'indexes.delete':
        case 'evidence.dockerBuild':
          tasks.assertEvidenceIdle(request.evidenceId);
          data = await evidence.inspectTools(request);
          break;
        case 'ios.audit': {
          tasks.assertEvidenceIdle(request.evidenceId);
          const unlock = await lockSource(request.evidenceId);
          try {
            tasks.assertEvidenceIdle(request.evidenceId);
            data = await evidence.inspectTools(request);
          } finally {
            unlock();
          }
          break;
        }
        case 'evidence.driveLetters':
          tasks.assertEvidenceIdle(request.evidenceId);
          data = await evidence.inspectTools(request);
          break;
        case 'evidence.info':
        case 'files.textPreview':
        case 'files.contentStat':
        case 'files.nativeMediaCreate':
        case 'files.nativeMediaRelease':
        case 'files.recognitionBuild':
        case 'files.qrScan':
        case 'files.ocrScan':
        case 'files.tree':
        case 'indexes.lookupMeta':
        case 'evidence.dockerStatus':
          data = await evidence.inspectTools(request);
          break;
        case 'evidence.digestsSave':
        case 'evidence.fileTypesSave':
        case 'evidence.tagsEdit':
        case 'evidence.tagsReplace':
        case 'cases.nativeOptionsSave':
          tasks.assertEvidenceIdle(request.evidenceId);
          data = await evidence.caseFacts(request);
          break;
        case 'files.multiHash':
        case 'evidence.digestsList':
        case 'evidence.digestsGet':
        case 'evidence.fileTypesList':
        case 'evidence.fileTypesGet':
        case 'evidence.tagsList':
        case 'evidence.tagsGet':
        case 'cases.nativeOptionsList':
          data = await evidence.caseFacts(request);
          break;
        case 'files.mactimeExport': {
          const record = evidence.requireBrowseTools(request.evidenceId);
          tasks.assertEvidenceIdle(record.id);
          const getView = () => native.sessionToken(record.id, { bindView: true });
          const token = await getView();
          const checkTarget = (path: string) =>
            checkedStreamTarget(path, dataRoot, repository.listEvidence());
          const target = await checkTarget(request.destination);
          const assertView = async () => {
            if ((await getView()) !== token)
              throw new AppError('NATIVE_VIEW_CHANGED', 'mactime 导出所属检材视图已切换');
          };
          const task = await startSequentialRead(record.id, () => {
            tasks.assertEvidenceIdle(record.id);
            return tasks.start(
              '导出 mactime bodyfile',
              async (_, progress) => {
                let summary: ReturnType<typeof mactimeSummary.parse> | undefined;
                const receipt = await verifiedStreamOutput(
                  target,
                  async (destination) => {
                    await assertView();
                    summary = mactimeSummary.parse(
                      await evidence.browseTools({ ...request, destination }),
                    );
                    if (summary.cancelled)
                      throw new AppError('TASK_CANCELLED', '原生 mactime 导出已取消');
                    progress(summary.bytesWritten, summary.bytesWritten);
                    return summary.bytesWritten;
                  },
                  async () => {
                    if ((await checkTarget(target)) !== target)
                      throw new AppError('UNSAFE_PATH', '导出目录已切换');
                    await assertView();
                  },
                  now,
                );
                return JSON.stringify({ ...summary!, ...receipt });
              },
              record.caseId,
              true,
              record.id,
              { journalKind: 'mactime-export', cancellable: false },
            );
          });
          const release = leave;
          leave = undefined;
          void tasks.completion(task.id).then(release, release);
          data = task;
          break;
        }
        case 'files.streams':
        case 'files.streamPreview':
        case 'files.dirStats':
        case 'files.ext4Journal':
        case 'files.ext4JournalBlocks':
          data = await evidence.filesystemForensics(request);
          break;
        case 'files.streamExport': {
          const record = evidence.requireFilesystemForensics(request.evidenceId);
          tasks.assertEvidenceIdle(record.id);
          const token = await native.sessionToken(record.id, { bindView: true });
          const target = await checkedStreamTarget(
            request.destination,
            dataRoot,
            repository.listEvidence(),
          );
          const assertView = async () => {
            if ((await native.sessionToken(record.id, { bindView: true })) !== token)
              throw new AppError('NATIVE_VIEW_CHANGED', '命名数据流所属视图已切换');
          };
          tasks.assertEvidenceIdle(record.id);
          data = tasks.start(
            `导出命名数据流 · ${request.streamName}`,
            async () =>
              JSON.stringify(
                await verifiedStreamOutput(
                  target,
                  async (destination) => {
                    await assertView();
                    return evidence.filesystemForensics({ ...request, destination });
                  },
                  async () => {
                    await assertView();
                    const current = await checkedStreamTarget(
                      target,
                      dataRoot,
                      repository.listEvidence(),
                    );
                    if (current !== target) throw new AppError('UNSAFE_PATH', '导出目录已切换');
                  },
                  now,
                ),
              ),
            record.caseId,
            true,
            record.id,
            { journalKind: 'stream-export', cancellable: false },
          );
          break;
        }
        case 'files.csv':
          data = await evidence.csv(request.evidenceId, request.path, request.delimiter);
          break;
        case 'files.realmSchema':
          data = await evidence.realm(request.evidenceId, request.path, { kind: 'schema' });
          break;
        case 'files.realmRows':
          data = await evidence.realm(request.evidenceId, request.path, {
            ...request,
            kind: 'rows',
          });
          break;
        case 'files.sqliteSchema':
          data = await evidence.sqlite(request.evidenceId, request.path, {
            kind: 'schema',
            key: request.key,
            formatHint: request.formatHint,
          });
          break;
        case 'files.sqliteRows':
          data = await evidence.sqlite(request.evidenceId, request.path, {
            ...request,
            kind: 'rows',
          });
          break;
        case 'files.sqliteRecovery': {
          const release = await lockSource(request.evidenceId);
          try {
            data = await evidence.sqlite(request.evidenceId, request.path, {
              kind: 'recovery',
              key: request.key,
              formatHint: request.formatHint,
            });
          } finally {
            release();
          }
          break;
        }
        case 'files.hash': {
          const record = evidence.require(request.evidenceId);
          if (record.kind === 'native') {
            const context = await native.context(record, request.path);
            data = tasks.startFile(
              `SHA-256 · ${context.displayPath ?? context.node.name}`,
              record.caseId,
              request.evidenceId,
              (id, startedAt, signal, progress) =>
                fileOperations.run(
                  id,
                  startedAt,
                  request.evidenceId,
                  request.path,
                  undefined,
                  signal,
                  progress,
                ),
              'file-hash',
            );
          } else
            data = tasks.start(
              `SHA-256 · ${request.path}`,
              (signal, progress) =>
                evidence.hash(request.evidenceId, request.path, signal, progress),
              record.caseId,
              false,
              record.id,
              { journalKind: 'file-hash' },
            );
          break;
        }
        case 'files.export': {
          const record = evidence.require(request.evidenceId);
          if (record.kind !== 'native')
            throw new AppError('NOT_NATIVE', '此增量的文件导出仅接入原生检材');
          const context = await native.context(record, request.path);
          data = tasks.startFile(
            `导出 · ${context.displayPath ?? context.node.name}`,
            record.caseId,
            record.id,
            (id, startedAt, signal, progress) =>
              fileOperations.run(
                id,
                startedAt,
                record.id,
                request.path,
                request.destination,
                signal,
                progress,
              ),
            'file-export',
          );
          break;
        }
        case 'evidence.hash':
          tasks.assertEvidenceIdle(request.evidenceId);
          data = await startSequentialRead(request.evidenceId, () =>
            evidenceHashes.start(request.evidenceId, request.scope),
          );
          break;
        case 'files.exportDirectory':
          data = directoryExports.start(request.evidenceId, request.path, request.destinationRoot);
          break;
        case 'evidence.operations':
          evidence.require(request.evidenceId);
          data = repository.listEvidenceOperations(
            request.evidenceId,
            request.page,
            request.pageSize,
          );
          break;
        case 'files.batchHash':
          data = batches.start(request.evidenceId, request.paths);
          break;
        case 'files.batchExport':
          data = batches.start(request.evidenceId, request.paths, request.destinationRoot);
          break;
        case 'files.operations':
          cases.require(request.caseId);
          if (request.evidenceId && evidence.require(request.evidenceId).caseId !== request.caseId)
            throw new AppError('EVIDENCE_NOT_FOUND', '检材不属于当前案件');
          data = repository.listFileOperations(
            request.caseId,
            request.evidenceId,
            request.page,
            request.pageSize,
          );
          break;
        case 'tasks.get':
          data = tasks.get(request.taskId);
          break;
        case 'tasks.cancel':
          data = tasks.cancel(request.taskId);
          break;
        case 'acquisition.collect': {
          if (response.mode === 'live-response')
            throw new AppError('WI_RESPONSE_MODE_FORBIDDEN', '请退出现场处置后再启动采集。');
          const job = collections.create(
            request.caseId,
            request.days,
            request.attachments,
            request.evtx,
          );
          data = tasks.startCollection(job, (signal, publish) =>
            collections.run(job, signal, publish),
          );
          break;
        }
        case 'acquisition.collection':
          data = collections.get(request.caseId, request.runId);
          break;
        case 'acquisition.collections':
          data = repository.listCollectionJobs(request.caseId, request.page, request.pageSize);
          break;
        case 'acquisition.collectionLogs':
          data = await collections.logs(
            request.caseId,
            request.runId,
            request.stream,
            request.offset,
            request.length,
          );
          break;
        case 'acquisition.importBundle': {
          const record = bundles.create(request.caseId, request.path);
          data = tasks.startBundle(record.id, record.caseId, (signal, publish) =>
            bundles.run(record, signal, publish),
          );
          break;
        }
        case 'acquisition.bundles':
          data = repository.listBundles(request.caseId, request.reportId);
          break;
        case 'acquisition.bundle':
          data = bundles.get(request.caseId, request.bundleId);
          break;
        case 'acquisition.attachments':
          bundles.get(request.caseId, request.bundleId);
          data = repository.listAttachments(
            request.caseId,
            request.bundleId,
            request.page,
            request.pageSize,
            request.status,
          );
          break;
        case 'acquisition.import':
          data = await acquisition.import(request.caseId, request.path);
          break;
        case 'acquisition.analyzeOffline':
          data = await offlineReports.run(request.caseId, request.reportId, {
            kind: 'analyze',
            referenceTime: request.referenceTime,
          });
          break;
        case 'acquisition.liveInspect':
          data = await liveInspect.run(request.request);
          break;
        case 'acquisition.marks':
          data = await marks.run(request.caseId, request.reportId, request.action);
          break;
        case 'acquisition.exportSnapshot': {
          const { epoch } = scope();
          const caseMarks = request.includeCaseMarks
            ? await marks.run(request.caseId, request.reportId, { kind: 'list' })
            : undefined;
          data = await offlineReports.run(request.caseId, request.reportId, {
            kind: 'export',
            format: request.format,
            destination: request.destination,
            ...(caseMarks ? { caseMarks } : {}),
          });
          if (caseMarks && scope().epoch !== epoch)
            throw new AppError(
              'WI_MARKS_STALE',
              '模式或案件已切换；导出结果未回显，请核对选定目录。',
            );
          break;
        }
        case 'acquisition.summary':
          data = acquisition.reader.summary(request.caseId, request.reportId);
          break;
        case 'acquisition.page':
          data = acquisition.reader.page(
            request.caseId,
            request.reportId,
            request.section,
            request.page,
            request.pageSize,
            request.query,
            request.severity,
            request.status,
          );
          break;
        case 'acquisition.row':
          data = acquisition.reader.row(
            request.caseId,
            request.reportId,
            request.section,
            request.index,
          );
          break;
        case 'acquisition.raw':
          data = acquisition.reader.raw(request.caseId, request.reportId);
          break;
        case 'acquisition.get':
          data = acquisition.get(request.caseId, request.reportId);
          break;
        case 'engines.probe':
          data = await probe();
          break;
      }
      return { ok: true, data };
    } catch (error) {
      return {
        ok: false,
        error: {
          code: error instanceof AppError ? error.code : 'IO_ERROR',
          message: errorMessage(error),
          ...(sqliteRead && {
            sqliteFailure: error instanceof NativeSqliteError ? error.sqliteFailure : 'read-failed',
          }),
        },
      };
    } finally {
      leave?.();
    }
  }
  return {
    invoke,
    responseBoundary: (raw: unknown) => response.rejection(raw),
    acquisitionBoundary: (raw: unknown) => acquisitionModeRejection(raw, response.mode),
    richAsset: (id: string, range: string | null, method: string) =>
      richPreview.asset(id, range, method),
    async close() {
      if (closed) return;
      closed = true;
      try {
        await assistant.close();
        await response.close();
        await memory.close();
        await tasks.close();
        await richPreview.close();
      } finally {
        try {
          await native.close();
        } finally {
          repository.close();
        }
      }
    },
  };
}
export type Application = Awaited<ReturnType<typeof createApplication>>;
