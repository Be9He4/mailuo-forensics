import { checkedStreamTarget, verifiedStreamOutput } from '@adapters/stream-output';
import { mkdir, readFile, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { DeliveryService } from '@modules/delivery/src/service';
import { DeliveryOutputAdapter } from '@adapters/delivery-output';
import { RichPreviewAdapter } from '@adapters/rich-preview';
import { RichPreviewService } from '@modules/rich-preview/src/service';
import { constants } from 'node:fs';
import {
  requestSchema,
  protocolVersion,
  pluginCaseWrites,
  type AppResponse,
  type Capability,
  type EngineStatus,
  type TaskRecord,
  type RecoveryScan,
  type RecoveryExport,
  type Workspace,
} from '@contracts';
import { AppError, errorMessage } from '@domain/errors';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { LocalDirectoryAdapter } from '@adapters/local-directory';
import { ReportFileAdapter } from '@adapters/report-file';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import type { NativeEvidencePort, BatchOutputPort } from '@domain/ports';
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
import { WindowsCollector } from '@adapters/collector';
import { probeCollector } from '@adapters/collector-probe';
import { AcquisitionService } from '@modules/acquisition/src/service';
import { TaskService } from '@modules/tasks/src/service';
import { SequentialReads } from '@modules/tasks/src/sequential-reads';
import { FileOperationService } from '@modules/evidence/src/file-operations';
import { BitlockerService } from '@modules/evidence/src/bitlocker';
import { IosUnlockService } from '@modules/evidence/src/ios-unlock';
import { SearchService } from '@modules/search/src/service';

const savedReads = new Set([
  'bookmarks.list',
  'workspace.get',
  'cases.create',
  'cases.runtime',
  'cases.open',
  'cases.close',
  'cases.archive',
  'cases.restore',
  'engines.probe',
  'tasks.get',
  'tasks.cancel',
  'delivery.page',
  'files.richRelease',
  'evidence.operations',
  'files.operations',
  'searches.history',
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
  'cases.nativeOpen',
  'cases.nativeLock',
  'timezones.set',
  ...pluginCaseWrites,
]);
const batchBlockedOperations = new Set([
  'files.hash',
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
  nativePort?: NativeEvidencePort;
  batchOutputPort?: BatchOutputPort;
  sequentialReadLimit?: number;
}) {
  const readLimit =
    options.sequentialReadLimit ?? Number(process.env.MAILUO_SEQUENTIAL_READ_LIMIT ?? 1);
  if (!Number.isSafeInteger(readLimit) || readLimit < 1)
    throw new AppError('INVALID_CONFIGURATION', 'MAILUO_SEQUENTIAL_READ_LIMIT 需要正整数');
  const dataRoot = resolve(options.dataRoot);
  await mkdir(dataRoot, { recursive: true });
  const repository = new SqliteWorkspaceRepository(dataRoot);
  const now = () => new Date().toISOString();
  const cases = new CaseService(repository, randomUUID, now);
  const cliPath =
    options.cliPath ??
    process.env.MAILUO_LC_CLI ??
    join(
      options.repoRoot,
      'third-party/LovelyCarve/src-tauri/target/debug',
      process.platform === 'win32' ? 'lovelycarve-cli.exe' : 'lovelycarve-cli',
    );
  const native = options.nativePort ?? new NativeEvidenceAdapter(dataRoot, cliPath);
  const evidence = new EvidenceService(
    repository,
    new LocalDirectoryAdapter(dataRoot),
    randomUUID,
    now,
    native,
  );
  const acquisition = new AcquisitionService(repository, new ReportFileAdapter(), randomUUID, now);
  const maxSettled = 200;
  const recovered = new Map<string, TaskRecord>();
  for (const run of repository.taskJournal.listInterrupted(maxSettled)) {
    recovered.set(run.id, {
      id: run.id,
      title: run.title,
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
  const collections = new CollectionService(
    repository,
    new WindowsCollector(dataRoot, options.repoRoot, () => repository.listEvidence()),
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
  const baseline = JSON.parse(
    await readFile(join(options.repoRoot, 'baseline.lock.json'), 'utf8'),
  ) as Record<string, unknown>;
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
    (id) => delivery.invalidateCase(id),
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
    {
      id: 'wininspect',
      name: 'Windows 现场采集',
      state: process.platform === 'win32' ? 'unavailable' : 'unsupported',
      detail: '现场采集 worker 已接入；固定程序尚未探测，处置尚未接入',
    },
  ];
  async function probe(): Promise<EngineStatus[]> {
    engines[2] = await probeCollector(options.repoRoot);
    try {
      await access(cliPath, constants.X_OK);
      const session = new LovelyCarveSession(cliPath, { timeoutMs: 15_000, requireV3: true });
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
  async function invoke(raw: unknown): Promise<AppResponse> {
    let leave: (() => void) | undefined;
    try {
      if (closed) throw new AppError('WORKSPACE_CLOSED', '工作区已关闭');
      const parsed = requestSchema.safeParse(raw);
      if (!parsed.success)
        throw new AppError(
          'INVALID_REQUEST',
          parsed.error.issues
            .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
            .join('; '),
        );
      const request = parsed.data;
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
        case 'recovery.options':
        case 'recovery.scan':
        case 'recovery.page':
        case 'recovery.preview':
        case 'recovery.export': {
          const record = evidence.require(request.evidenceId);
          const recovery = native.recovery?.bind(native);
          if (record.kind !== 'native' || !recovery)
            throw new AppError('RECOVERY_UNSUPPORTED', '此检材不能使用文件恢复');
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
          break;
        case 'cases.close':
          requireActiveCase(request.caseId);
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
        case 'searches.history':
          data = searches.history(request.evidenceId);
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
            tasks: tasks.list(),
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
          data = await evidence.closeNative(request.evidenceId);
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
        },
      };
    } finally {
      leave?.();
    }
  }
  return {
    invoke,
    richAsset: (id: string, range: string | null, method: string) =>
      richPreview.asset(id, range, method),
    async close() {
      if (closed) return;
      closed = true;
      try {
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
