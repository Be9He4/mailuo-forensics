import { runCorrelation } from '@adapters/correlation-runner';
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
import { interruptWorkflow } from '@modules/workflows/src/engine';
import { wechatUseCases } from './wechat-use-cases';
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
import { LiveInspectService, type LiveInspectPort } from '@modules/acquisition/src/live-inspect';
import { ReportMarksService } from '@modules/acquisition/src/marks';
import { pluginSessionEnv } from '@adapters/native-plugins-analysis';
import { mkdir, readFile, access, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { DeliveryService } from '@modules/delivery/src/service';
import { DeliveryOutputAdapter } from '@adapters/delivery-output';
import { RichPreviewAdapter } from '@adapters/rich-preview';
import { RichPreviewService } from '@modules/rich-preview/src/service';
import { constants } from 'node:fs';
import {
  requestSchema,
  type Capability,
  type EngineStatus,
  type TaskRecord,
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
import { checkedOutputDirectory } from '@adapters/output-path';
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
export interface ApplicationOptions {
  onEvent?: (kind: import('@contracts').DesktopEvent) => void;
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
}

export async function composeApplication(options: ApplicationOptions) {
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
  const packagedNative =
    process.platform === 'win32' && basename(options.repoRoot) === 'app.asar'
      ? join(options.repoRoot + '.unpacked', 'dist/native/win32-x64')
      : undefined;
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
    process.env.MAILUO_WECHAT_COPY ??
      (packagedNative ? join(packagedNative, 'wechat-copy.exe') : undefined) ??
      join(
        options.repoRoot,
        'dist/native',
        process.platform === 'win32' ? 'mailuo-wechat-copy.exe' : 'mailuo-wechat-copy',
      ),
    () => repository.listEvidence(),
    randomUUID,
    now,
  );
  const wechat = wechatUseCases(evidence, native, wechatCopies, randomUUID);
  const workflowStore = new WorkflowStore(
    dataRoot,
    now,
    () => repository.listEvidence(),
    interruptWorkflow,
  );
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
          ...repository
            .listCases()
            .flatMap(({ id }) => repository.listBundles(id).map(({ sourcePath }) => sourcePath)),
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
    () => options.onEvent?.('task.updated'),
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
      acquisition.reader.clear(id);
      synthesis.clear(id);
      assistant.clear(id);
      wechat.clear(
        repository
          .listEvidence()
          .filter((e) => e.caseId === id)
          .map((e) => e.id),
      );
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
    if (closed) throw new AppError('WORKSPACE_CLOSED', '工作区已关闭');
    signal.throwIfAborted();
    const release = await tasks.diskForSignal(
      signal,
      (s) => sequentialReads.acquireSources(paths, s),
      () => sequentialReads.tryAcquireSources(paths),
    );
    if (signal.aborted || closed) {
      release();
      signal.throwIfAborted();
      throw new AppError('WORKSPACE_CLOSED', '工作区已关闭');
    }
    return release;
  };
  const vmk = memoryVmkAdapter(
    () =>
      new LovelyCarveSession(cliPath, {
        requireV3: true,
        timeoutMs: 20_000,
        repoRoot: options.repoRoot,
        cwd: dataRoot,
        env: pluginSessionEnv(dataRoot),
        privateTempRoot: dataRoot,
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
    repository,
    new OfflineMemoryAdapter(dataRoot, memoryRoots, options.volatilityCommand, vmk, acquireMemory),
    memoryStore,
    tasks,
    async (_caseId, destination, id, artifact) => {
      const parent = await checkedOutputDirectory(destination, repository.listEvidence());
      const images = (
        await Promise.all(repository.listCases().map(({ id }) => memoryStore.read(id)))
      ).flatMap(({ images }) => images);
      const paths = images.map(({ path }) => path);
      const current = await Promise.all(
        paths.map(async (path) => await realpath(path).catch(() => path)),
      );
      invariant(
        ![...paths, ...current].some((path) => memoryPathOverlap(path, parent)),
        'EVIDENCE_WRITE',
        '请选择不包含已登记内存镜像的独立目录',
      );
      return new ReportOutputAdapter(
        () => repository.listEvidence(),
        () => [...memoryRoots(), ...paths],
      ).writeMemory(parent, id, artifact);
    },
    randomUUID,
    now,
    (value) => createHash('sha256').update(value).digest('hex'),
  );
  const resolveOriginalInvestigation = investigationSources(
    repository,
    evidence,
    native,
    searches,
    bookmarks,
    acquisition.reader,
  );
  const resolveInvestigation: typeof resolveOriginalInvestigation = (caseId, target, preview) =>
    target.kind === 'wechat-record'
      ? wechat.resolve(caseId, target)
      : target.kind === 'memory-artifact'
        ? memory.resolve(caseId, target)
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
    note: async (id, input) => {
      await investigation.addReviewedNote(id, input);
    },
    store: new WorkspaceAssistantStore(dataRoot),
    provider: (config, key) =>
      config.provider === 'offline-deterministic'
        ? new LocalAssistant()
        : new OpenAIAssistant(config, key),
    now,
    id: randomUUID,
    digest: (value) => createHash('sha256').update(value).digest('hex'),
  });
  const reportOutput = new ReportOutputAdapter(
    () => repository.listEvidence(),
    () => [
      dataRoot,
      resolve(options.repoRoot),
      ...(options.desktopProfileRoot ? [options.desktopProfileRoot] : []),
      ...(options.desktopProgramRoot ? [options.desktopProgramRoot] : []),
      ...repository
        .listAcquisitions()
        .flatMap(({ sourcePath }) => (sourcePath ? [dirname(sourcePath)] : [])),
    ],
  );
  const readSynthesis = async (caseId: string, signal?: AbortSignal) =>
    synthesisInput(
      await investigation.get(caseId),
      repository,
      acquisition.reader,
      native,
      searches,
      dataRoot,
      (id) => tasks.assertEvidenceIdle(id),
      (owner, reportId) => marks.run(owner, reportId, { kind: 'list' }),
      signal,
      memory.synthesisResults(caseId, signal),
    );
  const synthesis = new SynthesisService({
    correlate: runCorrelation,
    read: readSynthesis,
    write: (destination, id, artifact) => reportOutput.writeSynthesis(destination, id, artifact),
    id: randomUUID,
    now,
  });
  const workflowOutput = new ReportOutputAdapter(
    () => repository.listEvidence(),
    () => [],
  );
  const reports = new InvestigationReportService(
    reportOutput,
    async (request) => {
      const { caseId } = request;
      const selected = reportSectionsFor(request);
      const workspace = await investigation.get(caseId);
      const record = cases.require(caseId);
      const evidence = repository.listEvidence().filter((e) => e.caseId === caseId);
      const savedReports = repository.listAcquisitions(caseId);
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
    const release = await sequentialReads.tryAcquireSources([record.sourcePath]);
    if (closed) {
      release();
      throw new AppError('WORKSPACE_CLOSED', '工作区已关闭');
    }
    return release;
  }
  function diskAdmission(evidenceId: string) {
    const record = evidence.require(evidenceId);
    if (closed) throw new AppError('WORKSPACE_CLOSED', '工作区已关闭');
    // A request may have been preparing a destination while its case was closing.
    if (lifecycle.summaries()[record.caseId]?.state === 'closing')
      throw new AppError('CASE_CLOSED', '案件正在关闭');
    return record.kind === 'native'
      ? (signal: AbortSignal) => sequentialReads.acquire(record.sourcePath, signal)
      : undefined;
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
  async function locateSynthesisLink(
    caseId: string,
    link: SynthesisLink,
    fixedTime?: SynthesisEvent,
  ): Promise<InvestigationLanding> {
    if (link.nativeLocator && link.evidenceId) {
      const record = evidence.require(link.evidenceId);
      invariant(
        record.caseId === caseId && !record.detachedAt,
        'CASE_EVIDENCE',
        '此检材已移除登记或不在本案',
      );
      tasks.assertEvidenceIdle(record.id);
      invariant(native.locateSynthesisEvent, 'TIMELINE_UNSUPPORTED', '此引擎无法回跳统一时间线');
      const { eventId, epochSeconds, kind, stamp } = link.nativeLocator;
      const event = await native.locateSynthesisEvent(record, eventId, epochSeconds, kind, stamp);
      const time = projectTime(event.originalTime, event.epochSeconds);
      invariant(
        (event.content || event.action || event.sourceId) === link.original &&
          event.sourceId === link.ref.link &&
          event.source === link.ref.origin &&
          (!fixedTime ||
            (time.sortEpochNs === fixedTime.sortEpochNs &&
              time.rawTimestamp === fixedTime.rawTimestamp)),
        'INVESTIGATION_SOURCE_CHANGED',
        '原时间线事件与快照不一致',
      );
      return { kind: 'synthesis-native', evidenceId: record.id, event };
    }
    if (link.target) {
      if ('evidenceId' in link.target) tasks.assertEvidenceIdle(link.target.evidenceId);
      if (link.reportId)
        invariant(
          repository.getAcquisitionRecord(caseId, link.reportId)?.sha256 === link.reportSha256,
          'INVESTIGATION_SOURCE_CHANGED',
          '原报告与快照不一致',
        );
      const resolved = await resolveInvestigation(caseId, link.target, true);
      if (link.target.kind === 'memory-artifact')
        invariant(
          resolved.capture.sourceDigest === link.artifactSha256,
          'INVESTIGATION_SOURCE_CHANGED',
          '离线内存分析记录与快照不一致',
        );
      return resolved.landing;
    }
    if (link.noteId) {
      invariant(
        (await investigation.get(caseId)).notes.some((n) => n.id === link.noteId),
        'INVESTIGATION_NOTE_NOT_FOUND',
        '人工记录已移除',
      );
      return { kind: 'note', noteId: link.noteId };
    }
    if (link.reportId && link.reportSha256 && link.artifactSha256) {
      invariant(
        repository.getAcquisitionRecord(caseId, link.reportId)?.sha256 === link.reportSha256,
        'INVESTIGATION_SOURCE_CHANGED',
        '原报告与快照不一致',
      );
      const { runs } = await savedWiTimelines(
        dataRoot,
        caseId,
        repository.listAcquisitions(),
        link.ref.link,
      );
      const index = Number(link.ref.rowIndex);
      const row = runs.find((r) => r.reportId === link.reportId && r.sha256 === link.artifactSha256)
        ?.analysis.timeline[index];
      invariant(row, 'INVESTIGATION_SOURCE_CHANGED', '找不到快照所引用的 W3 派生事件');
      return {
        kind: 'wi-derived',
        reportId: link.reportId,
        event: row,
        sha256: link.artifactSha256,
        index,
      };
    }
    throw new AppError('SYNTHESIS_LOCATION', '原记录结构异常；请使用来源行号查看原始报告');
  }
  return {
    acquisition,
    archiving,
    assistant,
    baseline,
    batches,
    bitlocker,
    bookmarks,
    bundles,
    capabilities,
    cases,
    cliPath,
    collections,
    dataRoot,
    delivery,
    directoryExports,
    engines,
    evidence,
    evidenceHashes,
    fileOperations,
    investigation,
    ios,
    lifecycle,
    liveInspect,
    locateSynthesisLink,
    lockSource,
    marks,
    memory,
    native,
    now,
    offlineReports,
    options,
    probe,
    readSynthesis,
    reports,
    repository,
    requireActiveCase,
    response,
    richPreview,
    scope,
    searches,
    sequentialReads,
    diskAdmission,
    synthesis,
    tasks,
    wechat,
    wechatCopies,
    windowsMounts,
    workflowOutput,
    workflowStore,
    advanceCaseEpoch: () => {
      caseEpoch++;
    },
    isClosed: () => closed,
    markClosed: () => {
      closed = true;
      tasks.cancelQueued();
    },
  };
}
export type OperationContext = Awaited<ReturnType<typeof composeApplication>>;
export type ParsedRequest = ReturnType<typeof requestSchema.parse>;
