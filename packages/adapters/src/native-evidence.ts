import * as jobs from './native-evidence-jobs';
import type { NativeReply as Reply } from '@domain/native-result';
import type { NativeOperationResult } from '@domain/native-result';
import * as previews from './native-evidence-previews';
import * as browse from './native-evidence-browse';
import * as inspection from './native-evidence-inspection';
import * as storage from './native-evidence-storage';
import * as timeline from './native-evidence-timeline';
import * as search from './native-evidence-search';
import { NativeNodeCache } from './native-node-cache';
import {
  nativeCaseProfile,
  nativeCaseRegistry,
  nativeLedger,
  sessionImages,
  type NativeScopedCaseRequest,
  type NativeSystemRequest,
  type NativeMountRequest,
} from '@contracts';
import {
  caseRegistry,
  mapCaseSystemError,
  runNativeSystem,
  sourceState,
  workspacePath,
} from './native-case-system';
import {
  assertRaidCryptoFile,
  cryptoTimeout,
  raidCryptoSourceIds,
  runRaidCrypto,
  type DerivedKind,
  type DerivedSession,
} from './native-raid-crypto';
import {
  derivedImage,
  type DerivedViewState,
  type RaidCryptoRequest,
  type SourceView,
} from '@contracts';
import { NativeMediaLeases } from './native-media';
import { inspectCommands } from './native-inspect-tools';
import { caseFactsCommands } from './native-case-facts';
import { browseCommands } from './native-browse-tools';
import { type BrowseToolsRequest } from '@contracts';
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import {
  type EvidenceInspectRequest,
  type CaseFactsRequest,
  badRegionsSchema,
  nativeRawResult,
  type NativeExportRequest,
  type RealmReadOptions,
  type RealmReadResult,
} from '@contracts';
import { type SqliteReadOptions, type SqliteReadResult } from '@contracts';
import { createHash, randomUUID } from 'node:crypto';
import type {
  EvidenceRecord,
  BookmarkFileIdentity,
  FilePage,
  FileRecord,
  NativeSource,
  Preview,
  SourceFingerprint,
  NativeFileResult,
  FileProgress,
  SearchRun,
  SearchPage,
  SearchLocation,
  IosUnlockState,
  BitlockerState,
  TimelineRequest,
  RecoveryRequest,
  PluginAnalysisRequest,
} from '@contracts';
import type { MountPathPolicy, NativeEvidencePort } from '@domain/ports';
import { NativeMountSession } from './native-mount-disks';
import { AppError, invariant } from '@domain/errors';
import { LovelyCarveSession } from './lovelycarve';
import { pluginSessionEnv } from './native-plugins-analysis';
import { fingerprintKey } from '@domain/source-fingerprint';
import { NativeSearchAdapter, nativeCasePath } from './native-search';
import { structuredCommands } from './native-structured-preview';
import type { StructuredPreviewRequest, StructuredPreviewResult } from '@contracts';
import { type CsvReadResult } from '@contracts';
import { checkedOutputPath } from './output-path';
import { runNativeSearchHistory } from './native-search-history';
import { NativeRecovery } from './native-recovery';
import { synthesisNativeStatus } from './native-timeline';
import { iosStatus, sourceView, iosUnlockJob } from './native-ios';
import {
  hasBitlocker,
  partitions,
  partitionView,
  bitlockerStatus,
  bitlockerUnlockJob,
} from './native-bitlocker';
import {
  timezoneSavedSchema,
  timezoneStateSchema,
  type TimezoneScope,
  type FileTimestampDisplay,
} from '@contracts';
import type { FilesystemForensicsRequest } from '@contracts';
import { modifiedTime } from './native-timezone';
import {
  u64,
  nodeSchema,
  nodeIdentity,
  matchesNodeReceipt,
  SessionState,
  OutputParent,
  sourcePathKey,
  openedIdentitySchema,
  contains,
  checked,
} from './native-evidence-state';
export class NativeEvidenceAdapter implements NativeEvidencePort {
  private fileJobPort() {
    return {
      state: this.state.bind(this),
      sessions: this.sessions,
      jobs: this.jobs,
      releaseGeneration: this.releaseGeneration.bind(this),
      identity: this.identity.bind(this),
      currentView: this.currentView.bind(this),
      assertDerivedSources: this.assertDerivedSources.bind(this),
      assertNodeInView: this.assertNodeInView.bind(this),
      fileNode: this.fileNode.bind(this),
      displayPath: this.displayPath.bind(this),
      source: this.source.bind(this),
      nodeDisplays: this.nodeDisplays,
    };
  }
  private previewsPort() {
    return {
      assertNodeInView: this.assertNodeInView.bind(this),
      currentView: this.currentView.bind(this),
      displayPath: this.displayPath.bind(this),
      fileNode: this.fileNode.bind(this),
      identity: this.identity.bind(this),
      readable: this.readable.bind(this),
      refreshedFolderNodes: this.refreshedFolderNodes,
      request: this.request.bind(this),
      restoreNode: this.restoreNode.bind(this),
      sessions: this.sessions,
      source: this.source.bind(this),
      state: this.state.bind(this),
    };
  }
  private browsePort() {
    return {
      assertNodeInView: this.assertNodeInView.bind(this),
      bookmarkHostFile: this.bookmarkHostFile.bind(this),
      context: this.context.bind(this),
      currentView: this.currentView.bind(this),
      ensureResident: this.ensureResident.bind(this),
      fileNode: this.fileNode.bind(this),
      list: this.list.bind(this),
      nodeDisplays: this.nodeDisplays,
      request: this.request.bind(this),
      source: this.source.bind(this),
      state: this.state.bind(this),
    };
  }
  private inspectionPort() {
    return {
      assertNativeCase: this.assertNativeCase.bind(this),
      assertNodeInView: this.assertNodeInView.bind(this),
      caseRuntime: this.caseRuntime.bind(this),
      context: this.context.bind(this),
      currentView: this.currentView.bind(this),
      dataRoot: this.dataRoot,
      displayPath: this.displayPath.bind(this),
      ensureResident: this.ensureResident.bind(this),
      fileNode: this.fileNode.bind(this),
      mediaLeases: this.mediaLeases,
      releaseGeneration: this.releaseGeneration.bind(this),
      request: this.request.bind(this),
      sessions: this.sessions,
    };
  }
  private storagePort() {
    return {
      assertDerivedSources: this.assertDerivedSources.bind(this),
      assertNodeInView: this.assertNodeInView.bind(this),
      caseMetadata: this.caseMetadata,
      caseRuntime: this.caseRuntime.bind(this),
      isClosed: () => this.closed,
      currentView: this.currentView.bind(this),
      dataRoot: this.dataRoot,
      executable: this.executable,
      nextGeneration: () => ++this.generation,
      identity: this.identity.bind(this),
      mountSessions: this.mountSessions,
      release: this.release.bind(this),
      releaseGeneration: this.releaseGeneration.bind(this),
      retiring: this.retiring,
      searchAdapter: this.searchAdapter,
      sessionFactory: this.sessionFactory.bind(this),
      sessions: this.sessions,
      state: this.state.bind(this),
    };
  }
  private timelinePort() {
    return {
      cancellableRequest: this.cancellableRequest.bind(this),
      context: this.context.bind(this),
      currentView: this.currentView.bind(this),
      nodeDisplays: this.nodeDisplays,
      openCase: this.openCase.bind(this),
      preview: this.preview.bind(this),
      request: this.request.bind(this),
      searchAdapter: this.searchAdapter,
      source: this.source.bind(this),
      state: this.state.bind(this),
      synthesisStatus: this.synthesisStatus.bind(this),
      synthesisTimeline: this.synthesisTimeline.bind(this),
      workflowRead: this.workflowRead.bind(this),
    };
  }
  private searchPort() {
    return {
      assertNodeInView: this.assertNodeInView.bind(this),
      context: this.context.bind(this),
      currentView: this.currentView.bind(this),
      identity: this.identity.bind(this),
      jobs: this.jobs,
      locateSearchRecord: this.locateSearchRecord.bind(this),
      mountSessions: this.mountSessions,
      openCase: this.openCase.bind(this),
      preview: this.preview.bind(this),
      refreshedFolderNodes: this.refreshedFolderNodes,
      releaseGeneration: this.releaseGeneration.bind(this),
      request: this.request.bind(this),
      requireView: this.requireView.bind(this),
      searchAdapter: this.searchAdapter,
      sessions: this.sessions,
      state: this.state.bind(this),
    };
  }

  private readonly mountSessions = new WeakMap<LovelyCarveSession, NativeMountSession>();

  async physicalDisks() {
    return storage.physicalDisks(this.storagePort());
  }

  async mounts(evidence: EvidenceRecord, request: NativeMountRequest, paths: MountPathPolicy) {
    return storage.mounts(this.storagePort(), evidence, request, paths);
  }
  private readonly mediaLeases = new NativeMediaLeases();
  // Folder node IDs are stable relative paths across a search refresh. Keep
  // previously enumerated IDs as admission hints, not fresh file metadata.
  private readonly refreshedFolderNodes = new WeakSet<z.infer<typeof nodeSchema>>();
  private readonly nodeDisplays = new WeakMap<z.infer<typeof nodeSchema>, FileTimestampDisplay>();
  private readonly caseMetadata = new Map<
    string,
    { nativeCaseId: string; createdAt: string; updatedAt: string }
  >();
  private caseSystemSession?: LovelyCarveSession;
  private caseSystemControl(): LovelyCarveSession {
    invariant(!this.closed, 'ENGINE_SESSION_CLOSED', '原生适配器已关闭');
    return (this.caseSystemSession ??= this.sessionFactory(this.executable, this.dataRoot));
  }
  nativeSystem<R extends NativeSystemRequest>(
    request: R,
  ): Promise<NativeOperationResult<R['operation']>>;
  async nativeSystem(request: NativeSystemRequest) {
    const session = this.caseSystemControl();
    try {
      if (request.operation === 'cases.nativeList')
        return await caseRegistry(this.dataRoot, session);
      return await runNativeSystem(this.dataRoot, session, request, this.desktopReveal);
    } catch (error) {
      if (
        error instanceof AppError &&
        error.code.startsWith('ENGINE_') &&
        this.caseSystemSession === session
      ) {
        this.caseSystemSession = undefined;
        await session.close();
      }
      mapCaseSystemError(error);
    }
  }
  nativeCaseSystem<R extends NativeScopedCaseRequest>(
    evidence: EvidenceRecord,
    request: R,
    registeredSources: readonly string[],
  ): Promise<NativeOperationResult<R['operation']>>;
  async nativeCaseSystem(
    evidence: EvidenceRecord,
    request: NativeScopedCaseRequest,
    registeredSources: readonly string[],
  ) {
    const entry = this.sessions.get(evidence.id);
    const { operation } = request;
    try {
      if (!entry && operation === 'evidence.nativeImages') {
        await this.retiring.get(evidence.id);
        const images = checked(
          sessionImages,
          await this.caseSystemControl().request('images list'),
        );
        invariant(
          !this.sessions.has(evidence.id),
          'NATIVE_VIEW_CHANGED',
          '原生检材会话已打开，请重试',
        );
        return images;
      }
      if (operation === 'cases.nativeRemove') {
        const directory = nativeCasePath(this.dataRoot, evidence);
        await workspacePath(
          this.dataRoot,
          ['native-cases', evidence.caseId, evidence.id, 'case.db'].join('/'),
        );
        const rows = await this.nativeSystem({ operation: 'cases.nativeList' });
        const registry = checked(nativeCaseRegistry, rows);
        const found = registry.find((row) => row.dir === directory);
        invariant(found, 'CASE_NOT_OPEN', '该检材没有工作区自管的原生案件登记');
        invariant(!found.locked, 'CASE_LOCKED', '请先解锁原生案件');
        if (found.missing) {
          try {
            await lstat(directory);
            throw new AppError('CASE_IDENTITY', '台账不可读，不能确认案件身份及锁定状态');
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }
        }
        if (!entry) {
          await this.caseSystemControl().request('cases delete', { dir: directory }, undefined, {
            force: true,
          });
        } else {
          const { state, assertCurrent } = await this.currentView(evidence);
          invariant(!state.activeDerived, 'DERIVED_VIEW_READ_ONLY', '请切回原始检材后操作原生案件');
          if (state.caseReady) {
            await this.assertNativeCase(evidence, assertCurrent, true);
            await this.assertCaseSystemIdle(state, assertCurrent);
          }
          try {
            await state.session.request('cases delete', { dir: directory }, undefined, {
              force: true,
              assertCurrent,
            });
          } finally {
            // The native delete closes the active case even if a later cleanup fails.
            await this.releaseGeneration(evidence.id, state.generation);
          }
        }
        this.caseMetadata.delete(evidence.id);
        const after = checked(
          nativeCaseRegistry,
          await this.nativeSystem({ operation: 'cases.nativeList' }),
        );
        invariant(
          !after.some((row) => row.dir === directory),
          'CASE_REMOVE_VERIFY',
          '原生案件登记仍存在',
        );
        return { dir: directory, removed: true } as const;
      }
      if (operation !== 'evidence.nativeImages' && !entry)
        throw new AppError('CASE_NOT_OPEN', '请先打开此检材的原生案件');
      const { state, assertCurrent } = await this.currentView(evidence);
      const send = async (command: string, args = {}, force?: true) => {
        assertCurrent();
        const reply = await state.session.request(command, args, undefined, {
          force,
          assertCurrent,
        });
        assertCurrent();
        return reply;
      };
      if (operation === 'evidence.nativeImages')
        return checked(sessionImages, await send('images list'));
      await workspacePath(
        this.dataRoot,
        ['native-cases', evidence.caseId, evidence.id, 'case.db'].join('/'),
      );
      await this.assertNativeCase(
        evidence,
        assertCurrent,
        operation !== 'cases.nativeEvidenceList',
      );
      if (operation === 'cases.nativeEvidenceList') {
        const refs = checked(nativeLedger, await send('cases evidence list'));
        const result = await Promise.all(
          refs.map(async (ref) => ({
            ...ref,
            sourceState: await sourceState(ref.path, registeredSources),
          })),
        );
        assertCurrent();
        return result;
      }
      await this.assertCaseSystemIdle(state, assertCurrent);
      if (operation === 'cases.nativeRename') {
        const profile = checked(
          nativeCaseProfile,
          await send('cases edit', { name: request.name }),
        );
        const observed = checked(nativeCaseProfile, await send('cases get'));
        invariant(
          profile.id === observed.id &&
            profile.name === observed.name &&
            profile.name === request.name,
          'CASE_RENAME_VERIFY',
          '原生案件改名回读不一致',
        );
        return observed;
      }
      const before = checked(nativeLedger, await send('cases evidence list'));
      invariant(
        before.some((row) => row.imageId === request.imageId),
        'CASE_EVIDENCE_NOT_FOUND',
        '该检材未登记在当前原生案件',
      );
      const images = checked(sessionImages, await send('images list'));
      invariant(
        images.some((row) => row.id === request.imageId),
        'CASE_EVIDENCE_OFFLINE',
        '固定 CLI 只能移除当前已加载的原生检材；不可把台账路径作为重新打开的参数',
      );
      try {
        const profile = checked(
          nativeCaseProfile,
          await send('cases evidence delete', { imageId: request.imageId }, true),
        );
        const after = checked(nativeLedger, await send('cases evidence list'));
        invariant(
          !after.some((row) => row.imageId === request.imageId),
          'CASE_REMOVE_VERIFY',
          '原生检材登记仍存在',
        );
        return profile;
      } finally {
        if (request.imageId === state.rootImageId)
          await this.releaseGeneration(evidence.id, state.generation);
      }
    } catch (error) {
      if (entry && error instanceof AppError && error.code.startsWith('ENGINE_'))
        await this.releaseGeneration(evidence.id, entry.generation);
      mapCaseSystemError(error);
    }
  }
  private async assertCaseSystemIdle(state: SessionState, assertCurrent: () => void) {
    const jobs = checked(
      z.array(z.object({ status: z.string() })),
      await state.session.request('tasks list'),
    );
    assertCurrent();
    invariant(
      !jobs.some(({ status }) => ['running', 'queued', 'cancelling', 'paused'].includes(status)),
      'CASE_BUSY',
      '原生任务尚未结束，请先完成或取消任务',
    );
  }
  async caseRuntime(evidence: EvidenceRecord): Promise<import('@contracts').NativeCaseRuntime> {
    return storage.caseRuntime(this.storagePort(), evidence);
  }
  async openCase(evidence: EvidenceRecord) {
    return storage.openCase(this.storagePort(), evidence);
  }
  async lockCase(evidence: EvidenceRecord, locked: boolean) {
    return storage.lockCase(this.storagePort(), evidence, locked);
  }
  async closeCase(evidence: EvidenceRecord) {
    return storage.closeCase(this.storagePort(), evidence);
  }
  private readonly sessions = new Map<
    string,
    { generation: number; ready: Promise<SessionState> }
  >();
  private generation = 0;
  private readonly retiring = new Map<string, Promise<void>>();
  private readonly jobs = new Map<
    string,
    { generation: number; controller: AbortController; done: Promise<unknown> }
  >();
  private closed = false;
  private readonly sessionFactory: (executable: string, cwd: string) => LovelyCarveSession;
  private readonly searchAdapter: NativeSearchAdapter;
  constructor(
    private readonly dataRoot: string,
    private readonly executable: string,
    factory?: (executable: string, cwd: string) => LovelyCarveSession,
    repoRoot?: string,
    private readonly desktopReveal = false,
  ) {
    this.sessionFactory =
      factory ??
      ((executable, cwd) =>
        new LovelyCarveSession(executable, {
          cwd,
          timeoutMs: 60_000,
          requireV3: true,
          requireScopedCaseHome: process.platform === 'win32',
          env: pluginSessionEnv(dataRoot),
          privateTempRoot: dataRoot,
          repoRoot,
        }));
    this.searchAdapter = new NativeSearchAdapter(dataRoot, executable, this.sessionFactory);
  }
  async register(
    path: string,
  ): Promise<{ root: string; name: string; sourceFingerprint: SourceFingerprint }> {
    invariant(isAbsolute(path), 'UNSAFE_PATH', '原生检材需要本机绝对路径，不接受设备或会话 URI');
    invariant(
      !/^(?:\\\\[.?]\\|\/dev\/)/i.test(path),
      'UNSAFE_PATH',
      '此入口仅接受普通文件或目录，不打开物理设备',
    );
    const root = await realpath(path);
    const stat = await lstat(root, { bigint: true });
    invariant(stat.isFile() || stat.isDirectory(), 'UNSAFE_PATH', '请选择普通镜像文件或逻辑目录');
    const workspace = await realpath(this.dataRoot);
    invariant(
      !contains(workspace, root) && !contains(root, workspace),
      'WORKSPACE_OVERLAP',
      '检材与工作目录不得相互包含',
    );
    return {
      root,
      name: basename(root) || root,
      sourceFingerprint: {
        path: root,
        kind: stat.isDirectory() ? 'directory' : 'file',
        device: stat.dev.toString(),
        fileId: stat.ino.toString(),
        ...(stat.isFile() ? { size: stat.size.toString(), mtimeNs: stat.mtimeNs.toString() } : {}),
        capturedAt: new Date().toISOString(),
        origin: 'registered',
      },
    };
  }
  private async identity(evidence: EvidenceRecord): Promise<string> {
    const source = await this.register(evidence.sourcePath);
    invariant(source.root === evidence.sourcePath, 'SOURCE_CHANGED', '检材源位置已变化');
    const key = fingerprintKey(source.sourceFingerprint);
    if (evidence.sourceFingerprint)
      invariant(
        key === fingerprintKey(evidence.sourceFingerprint),
        'SOURCE_CHANGED',
        '源检材与登记指纹不一致，请恢复原源或以新路径登记；不会自动覆盖指纹',
      );
    return key;
  }
  private state(evidence: EvidenceRecord, signal?: AbortSignal): Promise<SessionState> {
    signal?.throwIfAborted();
    invariant(!this.closed, 'ENGINE_SESSION_CLOSED', '原生适配器已关闭');
    let entry = this.sessions.get(evidence.id);
    if (!entry) {
      invariant(
        this.sessions.size < 4,
        'ENGINE_SESSION_LIMIT',
        '最多同时打开四份原生检材，请先释放其他会话',
      );
      const generation = ++this.generation;
      entry = { generation, ready: this.create(evidence, generation, signal) };
      this.sessions.set(evidence.id, entry);
      const current = entry;
      void entry.ready.catch(() => {
        if (this.sessions.get(evidence.id) === current) {
          this.sessions.delete(evidence.id);
          this.searchAdapter.clearEvidence(evidence.id);
        }
      });
    }
    return entry.ready;
  }
  private async create(
    evidence: EvidenceRecord,
    generation: number,
    signal?: AbortSignal,
  ): Promise<SessionState> {
    await this.retiring.get(evidence.id);
    const identity = await this.identity(evidence);
    const expected =
      evidence.sourceFingerprint ?? (await this.register(evidence.sourcePath)).sourceFingerprint;
    const cwd = join(this.dataRoot, 'engines', 'lovelycarve', evidence.id);
    await mkdir(cwd, { recursive: true });
    signal?.throwIfAborted();
    const session = this.sessionFactory(this.executable, cwd);
    let stopping: Promise<void> | undefined;
    const abort = () => {
      stopping = session.stopRequest();
      void stopping.catch(() => {});
    };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const descriptor = await session.request('system get');
      const caseReady = await this.searchAdapter.ready(evidence);
      if (caseReady) await this.searchAdapter.openCase(session, evidence);
      const opened = checked(
        z.object({ id: z.string().min(1) }).passthrough(),
        await session.request(
          caseReady && expected.kind === 'directory' ? 'searches sources open' : 'images open',
          {
            path: evidence.sourcePath,
            ...(caseReady && expected.kind === 'directory'
              ? {
                  expectedIdentity: {
                    path: expected.path,
                    device: expected.device,
                    fileId: expected.fileId,
                  },
                }
              : {}),
          },
        ),
      );
      if (expected.kind === 'directory') {
        if (opened.sourceIdentity == null)
          throw new AppError(
            'ENGINE_IDENTITY_UNAVAILABLE',
            '目录引擎未返回实际来源身份，请使用匹配补丁的 CLI',
          );
        const actual = checked(openedIdentitySchema, opened.sourceIdentity);
        invariant(
          sourcePathKey(actual.path) === sourcePathKey(expected.path) &&
            actual.device === expected.device &&
            actual.fileId === expected.fileId,
          'SOURCE_CHANGED',
          '引擎实际打开的目录与登记来源不一致，已关闭会话',
        );
      }
      invariant(
        (await this.identity(evidence)) === identity,
        'SOURCE_CHANGED',
        '打开期间检材发生变化',
      );
      signal?.throwIfAborted();
      return {
        generation,
        session,
        imageId: opened.id,
        rootImageId: opened.id,
        rootOpened: opened,
        refreshDirectory: expected.kind === 'directory' && !opened.iosBackup,
        nodes: new NativeNodeCache(nodeIdentity),
        identity,
        descriptor,
        opened,
        caseReady,
        refreshing: false,
      };
    } catch (error) {
      await (stopping ?? session.close());
      throw error;
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }
  async open(evidence: EvidenceRecord): Promise<void> {
    await this.state(evidence);
  }
  async iosStatus(evidence: EvidenceRecord): Promise<IosUnlockState> {
    return iosStatus(await this.state(evidence));
  }
  async bitlockerStatus(evidence: EvidenceRecord): Promise<BitlockerState> {
    const state = await this.state(evidence);
    return bitlockerStatus(state);
  }
  async bitlockerSelect(evidence: EvidenceRecord, partitionId: number): Promise<BitlockerState> {
    const state = await this.state(evidence);
    this.readable(state);
    invariant(
      !this.jobs.has(evidence.id),
      'FILE_TASK_BUSY',
      '此检材有长任务，请完成或取消后切换分区',
    );
    invariant(
      hasBitlocker(state) && partitions(state).some((p) => p.id === partitionId),
      'PARTITION_REQUIRED',
      '分区不属于此检材',
    );
    invariant((await this.identity(evidence)) === state.identity, 'SOURCE_CHANGED', '检材源已变化');
    invariant(
      this.sessions.get(evidence.id)?.generation === state.generation,
      'ENGINE_SESSION_CLOSED',
      '会话已释放',
    );
    this.readable(state);
    invariant(!this.jobs.has(evidence.id), 'FILE_TASK_BUSY', '此检材已有长任务');
    invariant(
      state.activeDerived !== 'bitlocker-unlocked' ||
        state.selectedVolume === `part:${partitionId}`,
      'BITLOCKER_VIEW_REQUIRED',
      '请切回原始镜像后选择其他分区',
    );
    state.selectedVolume = `part:${partitionId}`;
    state.viewEpoch = (state.viewEpoch ?? 0) + 1;
    state.nodes.clear();

    return bitlockerStatus(state);
  }
  async unlockBitlocker(
    evidence: EvidenceRecord,
    partitionId: number,
    recoveryPassword: string,
    taskId: string,
    signal: AbortSignal,
    stage: (value: string) => void,
  ): Promise<BitlockerState> {
    const state = await this.state(evidence);
    this.readable(state);
    invariant(
      this.sessions.get(evidence.id)?.generation === state.generation,
      'ENGINE_SESSION_CLOSED',
      '会话正在释放',
    );
    invariant(!this.jobs.has(evidence.id), 'FILE_TASK_BUSY', '此检材已有长任务');
    invariant(
      state.selectedVolume === `part:${partitionId}`,
      'PARTITION_REQUIRED',
      '请先选择要解锁的分区',
    );
    invariant(!state.activeDerived, 'DERIVED_VIEW_READ_ONLY', '请切回原始检材后使用恢复密码');
    const p = partitions(state).find((p) => p.id === partitionId);
    invariant(p?.kind.toLowerCase() === 'bitlocker', 'PARTITION_REQUIRED', '此分区不是 BitLocker');
    const groups = recoveryPassword.split('-');
    invariant(
      groups.length === 8 &&
        groups.every((g) => /^\d{6}$/.test(g) && Number(g) < 720896 && Number(g) % 11 === 0),
      'INVALID_RECOVERY_PASSWORD',
      '恢复密码须为八组六位数字，且各组通过校验',
    );
    const controller = new AbortController(),
      abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    const done = (async () => {
      state.refreshing = true;
      invariant(
        (await this.identity(evidence)) === state.identity,
        'SOURCE_CHANGED',
        '检材源已变化',
      );
      if (controller.signal.aborted) throw new AppError('TASK_CANCELLED', '解锁已取消');
      if (!state.caseReady) {
        await this.searchAdapter.openCase(state.session, evidence);
        state.caseReady = true;
      }
      const pending = bitlockerUnlockJob(
        state,
        partitionId,
        recoveryPassword,
        taskId,
        evidence.sourceFingerprint!,
        controller.signal,
        stage,
      );
      recoveryPassword = '';
      await pending;
      invariant(
        (await this.identity(evidence)) === state.identity,
        'SOURCE_CHANGED',
        '解锁期间检材源已变化',
      );
      invariant(
        this.sessions.get(evidence.id)?.generation === state.generation,
        'ENGINE_SESSION_CLOSED',
        '解锁所属会话已释放',
      );
      state.nodes.clear();

      stage('已解锁，正在建立分区索引');
      return bitlockerStatus(state);
    })();
    const job = { generation: state.generation, controller, done };
    this.jobs.set(evidence.id, job);
    let failed = false;
    try {
      return await done;
    } catch (error) {
      failed =
        !(error instanceof AppError) ||
        error.code.startsWith('ENGINE_') ||
        error.code === 'SOURCE_CHANGED';
      throw error;
    } finally {
      recoveryPassword = '';
      state.refreshing = false;
      signal.removeEventListener('abort', abort);
      if (this.jobs.get(evidence.id) === job) this.jobs.delete(evidence.id);
      if (failed) await this.releaseGeneration(evidence.id, state.generation);
    }
  }
  private selectView(state: SessionState, view: 'original' | 'ios-unlocked') {
    invariant(!state.activeDerived, 'DERIVED_VIEW_READ_ONLY', '请通过派生视图控制切回原始检材');
    invariant(view === 'original' || state.unlocked, 'IOS_VIEW_REQUIRED', '请先解锁 iOS 备份');
    state.viewEpoch = (state.viewEpoch ?? 0) + 1;
    state.imageId = view === 'original' ? state.rootImageId : state.unlocked!.id;
    state.opened = view === 'original' ? state.rootOpened : state.unlocked!.opened;
    state.nodes.clear();
  }
  async iosView(
    evidence: EvidenceRecord,
    view: 'original' | 'ios-unlocked',
  ): Promise<IosUnlockState> {
    const state = await this.state(evidence);
    this.readable(state);
    invariant(
      !this.jobs.has(evidence.id),
      'FILE_TASK_BUSY',
      '此检材有长任务，请完成或取消后切换视图',
    );
    this.selectView(state, view);
    return iosStatus(state);
  }
  async unlockIos(
    evidence: EvidenceRecord,
    password: string,
    taskId: string,
    signal: AbortSignal,
    stage: (value: string) => void,
  ): Promise<IosUnlockState> {
    const state = await this.state(evidence);
    this.readable(state);
    invariant(
      this.sessions.get(evidence.id)?.generation === state.generation,
      'ENGINE_SESSION_CLOSED',
      '会话正在释放',
    );
    invariant(!this.jobs.has(evidence.id), 'FILE_TASK_BUSY', '此检材已有长任务');
    invariant(
      iosStatus(state).isIos && iosStatus(state).encrypted,
      'NOT_LOCKED_IOS',
      '此检材不是加密 iOS 备份',
    );
    if (state.unlocked) {
      password = '';
      this.selectView(state, 'ios-unlocked');
      return iosStatus(state);
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    const done = (async () => {
      state.refreshing = true;
      invariant(
        (await this.identity(evidence)) === state.identity,
        'SOURCE_CHANGED',
        '检材源已变化',
      );
      if (controller.signal.aborted) throw new AppError('TASK_CANCELLED', '解锁已取消');
      if (!state.caseReady) {
        await this.searchAdapter.openCase(state.session, evidence);
        state.caseReady = true;
      }
      const hex = createHash('sha256')
        .update(evidence.id + '\0ios-unlocked-v1')
        .digest('hex');
      const viewId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
      const expected = evidence.sourceFingerprint!;
      const pending = iosUnlockJob(
        state,
        viewId,
        password,
        taskId,
        { path: expected.path, device: expected.device, fileId: expected.fileId },
        controller.signal,
        stage,
      );
      password = '';
      const opened = await pending;
      const actual = checked(openedIdentitySchema, opened.sourceIdentity);
      invariant(
        sourcePathKey(actual.path) === sourcePathKey(expected.path) &&
          actual.device === expected.device &&
          actual.fileId === expected.fileId,
        'SOURCE_CHANGED',
        '解锁视图的实际来源已变化',
      );
      invariant(
        (await this.identity(evidence)) === state.identity,
        'SOURCE_CHANGED',
        '解锁期间检材源已变化',
      );
      invariant(
        this.sessions.get(evidence.id)?.generation === state.generation,
        'ENGINE_SESSION_CLOSED',
        '解锁所属会话已释放',
      );
      state.unlocked = { id: viewId, opened };
      this.selectView(state, 'ios-unlocked');
      return iosStatus(state);
    })();
    const job = { generation: state.generation, controller, done };
    this.jobs.set(evidence.id, job);
    let failed = false;
    try {
      return await done;
    } catch (error) {
      failed =
        !(error instanceof AppError) ||
        error.code.startsWith('ENGINE_') ||
        error.code === 'SOURCE_CHANGED';
      throw error;
    } finally {
      password = '';
      state.refreshing = false;
      signal.removeEventListener('abort', abort);
      if (this.jobs.get(evidence.id) === job) this.jobs.delete(evidence.id);
      if (failed) await this.releaseGeneration(evidence.id, state.generation);
    }
  }
  private requireView(state: SessionState, run: SearchRun) {
    if (run.volumeKey || run.view?.kind === 'bitlocker-unlocked') {
      const current = partitionView(state, run.evidenceId);
      invariant(
        state.selectedVolume === run.volumeKey &&
          (run.view?.kind !== 'bitlocker-unlocked' || current?.id === run.view.id),
        'BITLOCKER_VIEW_REQUIRED',
        '请先选择并解锁历史记录对应的分区',
      );
      return;
    }
    const wanted = run.view?.kind ?? 'original';
    const current = sourceView(state);
    invariant(
      wanted === current.kind && (wanted !== 'ios-unlocked' || run.view?.id === current.id),
      'IOS_VIEW_REQUIRED',
      wanted === 'ios-unlocked'
        ? '请先解锁并切换到 iOS 解锁逻辑视图，再定位或重新查询'
        : '请切换到原始检材视图，再定位或重新查询',
    );
  }
  private readable(state: SessionState): void {
    invariant(!state.refreshing, 'EVIDENCE_REFRESHING', '检材目录正在刷新，请稍后浏览');
  }
  private displayPath(state: SessionState, nodeId: string): string {
    const resolved = state.nodes.path(nodeId);
    if (resolved) return resolved;
    const names: string[] = [];
    const seen = new Set<string>();
    let node = state.nodes.get(nodeId);
    while (node && !seen.has(node.id)) {
      seen.add(node.id);
      names.unshift(node.name);
      node = node.parentId ? state.nodes.get(node.parentId) : undefined;
    }
    return '/' + names.join('/');
  }
  private async bookmarkHostFile(evidence: EvidenceRecord, nodeId: string) {
    if (evidence.sourceFingerprint?.kind !== 'directory') return undefined;
    const match = /^folder:((?:[a-f0-9]{2})+)$/i.exec(nodeId);
    invariant(match, 'BOOKMARK_UNSUPPORTED', '只支持目录检材中的实际文件');
    const relativePath = new TextDecoder('utf-8', { fatal: true }).decode(
      Buffer.from(match[1], 'hex'),
    );
    const parts = relativePath.split('/');
    invariant(
      parts.every((part) => part && part !== '.' && part !== '..' && !/[\\:\0]/.test(part)),
      'BOOKMARK_UNSUPPORTED',
      '不支持虚拟包内文件或非普通路径',
    );
    let target = evidence.sourcePath;
    try {
      for (const [i, part] of parts.entries()) {
        target = join(target, part);
        const stat = await lstat(target, { bigint: true });
        invariant(
          !stat.isSymbolicLink() && (i === parts.length - 1 ? stat.isFile() : stat.isDirectory()),
          'BOOKMARK_SOURCE_CHANGED',
          '来源不是原登记路径中的普通文件',
        );
        if (i !== parts.length - 1) continue;
        const actual = await realpath(target);
        invariant(
          contains(evidence.sourcePath, actual) && sourcePathKey(actual) === sourcePathKey(target),
          'BOOKMARK_SOURCE_CHANGED',
          '文件已不在原检材路径',
        );
        return {
          device: String(stat.dev),
          fileId: String(stat.ino),
          size: String(stat.size),
          mtimeNs: String(stat.mtimeNs),
        };
      }
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? ''))
        throw new AppError(
          'BOOKMARK_FILE_MISSING',
          '原路径下找不到实际文件（虚拟包内文件不支持书签）',
        );
      throw error;
    }
    throw new AppError('BOOKMARK_UNSUPPORTED', '缺少实际文件路径');
  }
  async bookmarkFile(evidence: EvidenceRecord, nodeId: string, expected?: BookmarkFileIdentity) {
    const state = await this.state(evidence);
    const volume = /(?:^|:)part:(\d+)(?::|$)/.exec(nodeId)?.[1];
    const partition = partitions(state).find((p) => String(p.id) === volume);
    invariant(
      sourceView(state).kind === 'original' && partition?.kind.toLowerCase() !== 'bitlocker',
      'BOOKMARK_UNSUPPORTED',
      '书签仅支持原始检材视图中的普通文件',
    );
    const token = await this.sessionToken(evidence.id);
    const hostFile = await this.bookmarkHostFile(evidence, nodeId);
    if (expected)
      invariant(
        JSON.stringify(hostFile) === JSON.stringify(expected.hostFile),
        'BOOKMARK_SOURCE_CHANGED',
        '原路径下的文件身份或元数据已变化',
      );
    const raw = await this.request(evidence, state, 'files get', { nodeId });
    const entry = checked(nodeSchema, raw);
    const location = checked(z.object({ path: z.string().min(1), indexOnly: z.boolean() }), raw);
    invariant(
      entry.id === nodeId && entry.kind === 'file' && !location.indexOnly,
      'BOOKMARK_UNSUPPORTED',
      '此节点不是可读取的原始文件',
    );
    const file: BookmarkFileIdentity = {
      nodeId,
      displayPath: location.path,
      name: entry.name,
      size: entry.size,
      modifiedAt: modifiedTime(entry).modifiedAt,
      deleted: entry.deleted,
      ...(hostFile ? { hostFile } : {}),
    };
    if (hostFile)
      invariant(
        hostFile.size === entry.size &&
          Date.parse(file.modifiedAt) === Number(BigInt(hostFile.mtimeNs) / 1000000n),
        'BOOKMARK_SOURCE_CHANGED',
        '目录视图中的文件元数据已变化，请重新打开检材',
      );
    if (expected)
      invariant(
        expected.nodeId === file.nodeId &&
          expected.displayPath === file.displayPath &&
          expected.name === file.name &&
          expected.size === file.size &&
          expected.modifiedAt === file.modifiedAt &&
          expected.deleted === file.deleted,
        'BOOKMARK_SOURCE_CHANGED',
        '原节点路径或文件元数据已变化',
      );
    invariant(
      (await this.sessionToken(evidence.id)) === token,
      'ENGINE_SESSION_CLOSED',
      '检材视图已变化，请重试',
    );
    state.nodes.set(nodeId, entry, location.path);
    const preview = await this.preview(evidence, nodeId, '0', 16384);
    invariant(
      (await this.sessionToken(evidence.id)) === token &&
        JSON.stringify(await this.bookmarkHostFile(evidence, nodeId)) === JSON.stringify(hostFile),
      'BOOKMARK_SOURCE_CHANGED',
      '定位期间检材或文件已变化',
    );
    const node: FileRecord = {
      name: entry.name,
      path: nodeId,
      kind: 'file',
      size: entry.size,
      ...modifiedTime(entry),
      readable: true,
      deleted: entry.deleted,
      native: preview.native,
      raw: entry,
    };
    return { file, node, preview };
  }
  async context(
    evidence: EvidenceRecord,
    nodeId: string,
    view?: Awaited<ReturnType<NativeEvidenceAdapter['currentView']>>,
  ): Promise<Pick<NativeFileResult, 'node' | 'source' | 'engine' | 'displayPath'>> {
    const state = view?.state ?? (await this.state(evidence));
    this.readable(state);
    const node = await this.fileNode(evidence, state, nodeId, view?.assertCurrent);
    const source = this.source(evidence, state, nodeId);
    return {
      source,
      displayPath: this.displayPath(state, nodeId),
      node: {
        name: node.name,
        path: nodeId,
        kind: 'file',
        size: node.size,
        ...modifiedTime(node, this.nodeDisplays.get(node) ?? node.timestampDisplay),
        deleted: node.deleted,
        readable: true,
        native: source,
        raw: node,
      },
      engine: { descriptor: state.descriptor, opened: state.opened },
    };
  }
  private async ensureResident(
    evidence: EvidenceRecord,
    state: SessionState,
    id: string,
    assertCurrent: () => void,
  ) {
    if (
      !state.nodes.get(id) &&
      !state.nodes.isDirectory(id) &&
      state.nodes.receipt(id) !== undefined
    )
      await this.restoreNode(evidence, state, id, assertCurrent);
    assertCurrent();
  }
  private async restoreNode(
    evidence: EvidenceRecord,
    state: SessionState,
    nodeId: string,
    assertCurrent?: () => void,
  ) {
    const { generation, viewEpoch } = state;
    const receipt = state.nodes.receipt(nodeId);
    invariant(receipt !== undefined, 'NODE_CONTEXT', '节点未在当前会话中浏览');
    const view = await this.currentView(evidence);
    invariant(
      view.state === state && generation === state.generation && viewEpoch === state.viewEpoch,
      'NATIVE_VIEW_CHANGED',
      '原生会话已变化',
    );
    const check = () => {
      assertCurrent?.();
      view.assertCurrent();
    };
    check();
    this.assertNodeInView(state, nodeId);
    const raw = await this.request(evidence, state, 'files get', { nodeId }, undefined, true, {
      assertCurrent: check,
    });
    check();
    const fresh = checked(nodeSchema, raw);
    const { path, indexOnly } = checked(
      z.object({ path: z.string(), indexOnly: z.boolean().optional() }),
      raw,
    );
    invariant(
      fresh.id === nodeId && !indexOnly && matchesNodeReceipt(fresh, receipt),
      'SOURCE_CHANGED',
      '重新定位的节点或元数据已变化，请重新枚举目录',
    );
    state.nodes.set(nodeId, fresh, path);
    return fresh;
  }
  private async fileNode(
    evidence: EvidenceRecord,
    state: SessionState,
    nodeId: string,
    assertCurrent?: () => void,
  ) {
    const cached = state.nodes.get(nodeId);
    if (!cached) {
      const restored = await this.restoreNode(evidence, state, nodeId, assertCurrent);
      invariant(restored.kind === 'file', 'NODE_CONTEXT', '请选择普通文件');
      return restored;
    }
    let node = cached;
    invariant(node?.kind === 'file', 'NODE_CONTEXT', '请先在当前会话目录中选择普通文件');
    const refreshed = this.refreshedFolderNodes.has(node);
    if (refreshed || assertCurrent || partitionView(state, evidence.id, nodeId)) {
      const current =
        assertCurrent ?? (refreshed ? (await this.currentView(evidence)).assertCurrent : undefined);
      const info = await this.request(evidence, state, 'files get', { nodeId }, undefined, true, {
        assertCurrent: current,
      });
      current?.();
      const fresh = checked(nodeSchema, info);
      const location = checked(z.object({ path: z.string() }).passthrough(), info);
      invariant(
        this.sessions.get(evidence.id)?.generation === state.generation,
        'ENGINE_SESSION_CLOSED',
        '会话已释放',
      );
      invariant(fresh.id === nodeId && fresh.kind === 'file', 'NODE_CONTEXT', '原生文件节点已变化');
      if (refreshed)
        invariant(
          node.size === fresh.size &&
            node.inode === fresh.inode &&
            modifiedTime(node).modifiedAt === modifiedTime(fresh).modifiedAt,
          'SOURCE_CHANGED',
          '搜索刷新后原文件已变化，请重新枚举目录并选择文件',
        );
      state.nodes.set(nodeId, fresh, location.path);
      node = fresh;
    }
    return node;
  }
  private source(evidence: EvidenceRecord, state: SessionState, nodeId: string): NativeSource {
    return {
      engine: 'lovelycarve',
      view: state.derivedView ?? partitionView(state, evidence.id, nodeId) ?? sourceView(state),
      evidenceId: evidence.id,
      imageId: state.imageId,
      nodeId,
      sourcePath: evidence.sourcePath,
    };
  }
  private async assertDerivedSources(state: SessionState) {
    if (state.activeDerived) {
      const bundle = state.derived?.get(state.activeDerived);
      for (const record of bundle?.sources ?? []) await this.identity(record);
    }
  }
  private chooseDerived(
    state: SessionState,
    kind?: DerivedKind,
    selected?: DerivedSession['views'][number],
  ) {
    if (state.baseContext) {
      const original = state.baseContext;
      state.session = original.session;
      state.caseReady = original.caseReady;
      state.bde = original.bde;
      state.baseContext = undefined;
    }
    state.activeDerived = kind;
    state.derivedView = selected?.view;
    state.imageId = selected?.opened.id ?? state.rootImageId;
    state.opened = selected?.opened ?? state.rootOpened;
    state.selectedVolume = selected?.selectedVolume;
    if (kind && selected) {
      state.baseContext = { session: state.session, caseReady: state.caseReady, bde: state.bde };
      state.session = state.derived!.get(kind)!.session;
      state.caseReady = false;
      state.bde = selected.bde;
    }
    state.viewEpoch = (state.viewEpoch ?? 0) + 1;
    state.nodes.clear();

    state.bcp = undefined;
  }
  private derivedViews(evidence: EvidenceRecord, state: SessionState): DerivedViewState {
    const original: SourceView = {
      kind: 'original',
      id: 'original',
      imageId: state.rootImageId,
      parentImageId: state.rootImageId,
    };
    return {
      current: state.derivedView ?? partitionView(state, evidence.id) ?? original,
      views: [
        original,
        ...[...(state.derived?.values() ?? [])].flatMap((bundle) =>
          bundle.views.map((entry) => entry.view),
        ),
      ],
      selectedVolume: state.selectedVolume,
    };
  }
  raidCrypto<R extends RaidCryptoRequest>(
    evidence: EvidenceRecord,
    request: R,
    records: EvidenceRecord[],
    signal?: AbortSignal,
  ): Promise<NativeOperationResult<R['operation']>>;
  async raidCrypto(
    evidence: EvidenceRecord,
    request: RaidCryptoRequest,
    records: EvidenceRecord[],
    signal?: AbortSignal,
  ) {
    assertRaidCryptoFile(evidence, evidence.caseId);
    const { state, assertCurrent } = await this.currentView(evidence);
    invariant(!this.jobs.has(evidence.id), 'FILE_TASK_BUSY', '检材已有原生长任务');
    const check = async (record: EvidenceRecord) => {
      assertRaidCryptoFile(record, evidence.caseId);
      await this.identity(record);
    };
    if (request.operation === 'evidence.derivedViews') return this.derivedViews(evidence, state);
    if (request.operation === 'evidence.selectDerivedView') {
      if (request.viewId === 'original') {
        assertCurrent();
        this.chooseDerived(state);
      } else {
        const found = [...(state.derived?.entries() ?? [])]
          .flatMap(([kind, bundle]) => bundle.views.map((view) => ({ kind, bundle, view })))
          .find(({ view }) => view.view.id === request.viewId);
        invariant(found, 'NATIVE_VIEW_CHANGED', '派生视图已释放，请重新打开');
        await Promise.all([evidence, ...found.bundle.sources].map(check));
        assertCurrent();
        this.chooseDerived(state, found.kind, found.view);
      }
      return this.derivedViews(evidence, state);
    }
    const requireBitlocker = (opened: unknown, partitionId: number) =>
      invariant(
        partitions({ ...state, opened }).some(
          (p) => p.id === partitionId && p.kind.toLowerCase() === 'bitlocker',
        ),
        'PARTITION_REQUIRED',
        '请选择 BitLocker 分区',
      );
    if (request.operation === 'bitlocker.exportDecrypted') {
      requireBitlocker(state.opened, request.partitionId);
      invariant(
        !state.activeDerived || state.activeDerived === 'bitlocker-unlocked',
        'BITLOCKER_VIEW_REQUIRED',
        '请切换到已解锁的 BitLocker 视图',
      );
      invariant(
        state.bde?.get(request.partitionId)?.locked === false,
        'BITLOCKER_VIEW_REQUIRED',
        '当前会话尚未解锁此 BitLocker 分区',
      );
      // This operation is also used to preflight before allocating a task.
      if (!signal) return this.derivedViews(evidence, state);
      signal.throwIfAborted();
      const bytes = checked(
        u64,
        await this.request(
          evidence,
          state,
          'bitlocker export',
          {
            partitionId: request.partitionId,
            destination: request.destination,
            taskId: randomUUID(),
          },
          cryptoTimeout,
          true,
          { assertCurrent },
        ),
      );
      assertCurrent();
      signal.throwIfAborted();
      invariant(
        bytes === checked(derivedImage, state.opened).sizeBytes,
        'OUTPUT_VERIFICATION',
        '明文镜像字节数不等于原镜像长度',
      );
      return bytes;
    }
    if (request.operation === 'bitlocker.scanVmks' || request.operation === 'bitlocker.unlockVmk')
      requireBitlocker(state.rootOpened, request.partitionId);
    const sources = new Map(records.map((record) => [record.id, record]));
    invariant(
      raidCryptoSourceIds(request).every((id) => sources.has(id)) &&
        sources.size === new Set(raidCryptoSourceIds(request)).size,
      'CASE_EVIDENCE',
      '来源检材与本次请求不符',
    );
    const inputs = [evidence, ...records];
    await Promise.all(inputs.map(check));
    assertCurrent();

    let created: DerivedSession | undefined;
    let selection:
      | { kind: DerivedKind; bundle: DerivedSession; view: DerivedSession['views'][number] }
      | undefined;
    try {
      const reply = await runRaidCrypto(request, {
        sources,
        main: (state.baseContext ?? state).session,
        rootId: state.rootImageId,
        assertCurrent,
        sessionFor: async (kind, reuse) => {
          const existing = reuse && state.derived?.get(kind);
          if (existing) return existing;
          const session = this.sessionFactory(this.executable, this.dataRoot);
          created = { session, sources: records, views: [] };
          if (kind !== 'raid')
            created.parent = checked(
              derivedImage,
              await session.request('images open', { path: evidence.sourcePath }, cryptoTimeout, {
                assertCurrent,
              }),
            );
          return created;
        },
        activate: (kind, bundle, view) => {
          selection = { kind, bundle, view };
        },
      });
      await Promise.all(inputs.map(check));
      assertCurrent();
      if (selection) {
        const { kind, bundle, view } = selection;
        state.derived ??= new Map();
        const previous = state.derived.get(kind);
        if (!bundle.views.includes(view)) bundle.views.push(view);
        if (view.bde)
          view.view = {
            ...view.view,
            partition: partitionView(
              {
                ...state,
                imageId: view.opened.id,
                opened: view.opened,
                selectedVolume: view.selectedVolume,
                bde: view.bde,
              },
              evidence.id,
            )?.partition,
          };
        state.derived.set(kind, bundle);
        this.chooseDerived(state, kind, view);
        created = undefined;
        if (previous && previous !== bundle) await this.closeSession(previous.session);
      } else if (request.operation === 'shadowCopies.list' && created) {
        state.derived ??= new Map();
        state.derived.set('shadow-copy', created);
        created = undefined;
      }
      return reply;
    } finally {
      if (created) await created.session.close();
    }
  }

  private async request(
    evidence: EvidenceRecord,
    state: SessionState,
    command: string,
    args: Record<string, unknown>,
    timeoutMs?: number,
    includeImage = true,
    context?: Parameters<LovelyCarveSession['request']>[3],
  ): Promise<unknown> {
    const generation = state.generation;
    try {
      await this.assertDerivedSources(state);
      invariant(
        (await this.identity(evidence)) === state.identity,
        'SOURCE_CHANGED',
        '检材文件发生变化，请释放会话并重新打开',
      );
      // No await between the refresh check and native queue admission.
      this.readable(state);
      context?.assertCurrent?.();
      const raw = await state.session.request(
        command,
        includeImage ? { imageId: state.imageId, ...args } : args,
        timeoutMs,
        context,
      );
      invariant(
        (await this.identity(evidence)) === state.identity,
        'SOURCE_CHANGED',
        '读取期间检材文件发生变化',
      );
      await this.assertDerivedSources(state);
      return raw;
    } catch (error) {
      if (
        error instanceof AppError &&
        ['EVIDENCE_REFRESHING', 'NATIVE_VIEW_CHANGED'].includes(error.code)
      )
        throw error;
      if (
        (Object.values(caseFactsCommands).some((entry) => entry === command) ||
          Object.values(inspectCommands).some((entry) => entry === command) ||
          command === 'files media create' ||
          command === 'files read' ||
          command === 'indexes list' ||
          command === 'bitlocker export' ||
          command === 'indexes volumes list' ||
          command.startsWith('timezones ') ||
          command.startsWith('files streams ') ||
          command.startsWith('files stats ') ||
          command.startsWith('files ext4-journal ') ||
          command.startsWith('timeline ') ||
          Object.values(browseCommands).includes(
            command as (typeof browseCommands)[keyof typeof browseCommands],
          ) ||
          ((command === 'files get' || command === 'cases evidence list') &&
            context?.assertCurrent !== undefined) ||
          command.startsWith('bcp ') ||
          ['images os ', 'images platform ', 'plugins ', 'analysis ', 'tasks '].some((prefix) =>
            command.startsWith(prefix),
          ) ||
          command.startsWith('carve ') ||
          command.startsWith('images bad-regions ') ||
          ['searches list', 'searches delete', 'searches export', 'images export'].includes(
            command,
          ) ||
          Object.values(structuredCommands).some((previewCommand) => previewCommand === command)) &&
        error instanceof AppError &&
        !error.code.startsWith('ENGINE_') &&
        error.code !== 'SOURCE_CHANGED' &&
        (await this.identity(evidence).catch(() => '')) === state.identity
      )
        throw error;
      // A key prompt is a database result, not loss of the native file/session.
      // Preserve the selected node for an explicit corrected-key request only
      // while the evidence identity still matches. Protocol/source failures
      // continue through the existing release path.
      if (
        command.startsWith('files sqlite ') &&
        error instanceof AppError &&
        !error.code.startsWith('ENGINE_') &&
        (error.message.includes('SQLITE_LOCKED:') || error.code === 'unsupportedFormat') &&
        (await this.identity(evidence).catch(() => '')) === state.identity
      )
        throw error;
      // Filesystem errors do not invalidate the successfully unlocked partition.
      if (
        error instanceof AppError &&
        partitionView(state, evidence.id) &&
        !error.code.startsWith('ENGINE_') &&
        error.code !== 'SOURCE_CHANGED'
      )
        throw error;

      // A stale/failed native context is never silently used for another evidence item.
      await this.releaseGeneration(evidence.id, generation);
      throw error;
    }
  }
  private async assertNativeCase(
    evidence: EvidenceRecord,
    assertCurrent: () => void,
    write: boolean,
  ) {
    const entry = this.sessions.get(evidence.id);
    if (entry)
      invariant(
        !(await entry.ready).activeDerived,
        'DERIVED_VIEW_READ_ONLY',
        '请切回原始检材后使用案件台账',
      );
    const runtime = await this.caseRuntime(evidence);
    assertCurrent();
    invariant(runtime.state !== 'error', 'CASE_IDENTITY', runtime.error ?? '无法核对原生案件');
    invariant(runtime.state === 'loaded', 'CASE_NOT_OPEN', '请先打开此检材的原生案件');
    if (write) invariant(runtime.locked === false, 'CASE_LOCKED', '请先解锁原生案件');
  }
  nativeExport<R extends NativeExportRequest>(
    evidence: EvidenceRecord,
    action: R,
    signal?: AbortSignal,
  ): Promise<NativeOperationResult<R['operation']>>;
  async nativeExport(evidence: EvidenceRecord, action: NativeExportRequest, signal?: AbortSignal) {
    const { state, assertCurrent } = await this.currentView(evidence);
    const send = async (command: string, args = {}, timeout?: number, force?: true) => {
      const raw = await this.request(evidence, state, command, args, timeout, true, {
        assertCurrent,
        force,
      });
      assertCurrent();
      return raw;
    };
    if (action.operation === 'evidence.badRegions')
      return checked(badRegionsSchema, await send('images bad-regions list'));
    if (action.operation === 'evidence.exportRaw') {
      signal?.throwIfAborted();
      const { destination, readFaultPolicy, mode } = action;
      // The fixed CLI serializes export and tasks cancel. The application
      // aborts publication, then cleans staging only after the writer exits.
      const raw = checked(
        nativeRawResult,
        await send(
          'images export',
          {
            destination,
            readFaultPolicy,
            mode,
            taskId: randomUUID(),
          },
          30 * 60_000,
        ),
      );
      signal?.throwIfAborted();
      invariant(
        readFaultPolicy !== 'strict' || !raw.readFaultsDetected,
        'OUTPUT_VERIFICATION',
        '严格读取不能发布含补零字节的镜像',
      );
      return raw;
    }
    await this.assertNativeCase(evidence, assertCurrent, action.operation === 'searches.delete');
    return runNativeSearchHistory(send, action, state.imageId);
  }
  recovery<R extends RecoveryRequest>(
    evidence: EvidenceRecord,
    req: R,
    signal?: AbortSignal,
    progress?: (done: string, total: string, scan?: import('@contracts').RecoveryProgress) => void,
  ): Promise<NativeOperationResult<R['operation']>>;
  async recovery(
    evidence: EvidenceRecord,
    req: RecoveryRequest,
    signal?: AbortSignal,
    progress?: (done: string, total: string, scan?: import('@contracts').RecoveryProgress) => void,
  ) {
    // Existing recovery entry points may open registered evidence on first use.
    await this.state(evidence);
    const { state, assertCurrent } = await this.currentView(evidence);
    const { imageId } = state;
    invariant(
      evidence.sourceFingerprint?.kind !== 'directory',
      'RECOVERY_UNSUPPORTED',
      '文件恢复需要原生镜像检材',
    );
    this.readable(state);
    const volumes = partitions(state).map(({ id, label, kind }) => ({
      id,
      label: label ?? undefined,
      kind,
    }));
    const recoveryQuery =
      (guard?: () => void): ConstructorParameters<typeof NativeRecovery>[0] =>
      (command, args = {}, timeout, force) =>
        this.request(
          evidence,
          state,
          command,
          ['carve scans create', 'carve scans list', 'carve scans delete'].includes(command)
            ? { ...args, imageId }
            : args,
          timeout,
          false,
          { force, assertCurrent: guard },
        );
    if (!state.recovery || state.recovery.imageId !== imageId) {
      state.recovery = {
        imageId,
        operation: new NativeRecovery(recoveryQuery(), imageId, this.dataRoot, evidence.id),
      };
    }
    const recovery = state.recovery.operation;
    if (req.operation === 'recovery.delete' && state.caseReady)
      await this.assertNativeCase(evidence, assertCurrent, true);
    const result = await (async () => {
      switch (req.operation) {
        case 'recovery.history':
          return recovery.history(recoveryQuery(assertCurrent)) satisfies Reply<
            typeof req.operation
          >;
        case 'recovery.pause':
          return recovery.control(
            'pause',
            req.scanId,
            recoveryQuery(assertCurrent),
          ) satisfies Reply<typeof req.operation>;
        case 'recovery.resume':
          return recovery.control(
            'resume',
            req.scanId,
            recoveryQuery(assertCurrent),
          ) satisfies Reply<typeof req.operation>;
        case 'recovery.delete':
          return recovery.remove(
            req.scanId,
            req.confirmed,
            recoveryQuery(assertCurrent),
          ) satisfies Reply<typeof req.operation>;
        case 'recovery.options':
          return { volumes, ...(await recovery.options()) } satisfies Reply<typeof req.operation>;
        case 'recovery.scan': {
          const volume = volumes.find((v) => v.id === req.partition);
          invariant(
            req.mode === 'ntfs'
              ? volume?.kind.toLowerCase() === 'ntfs'
              : req.partition === undefined || volume,
            'RECOVERY_VOLUME',
            req.mode === 'ntfs' ? '请选择当前检材已识别的 NTFS 卷' : '请选择当前检材中存在的分区',
          );
          invariant(signal && progress, 'RECOVERY_TASK', '扫描需要在任务中运行');
          return recovery.scan(req, signal, progress) satisfies Reply<typeof req.operation>;
        }
        case 'recovery.page':
          return recovery.page(req.scanId, req.cursor) satisfies Reply<typeof req.operation>;
        case 'recovery.preview':
          return recovery.preview(req.scanId, req.candidateId) satisfies Reply<
            typeof req.operation
          >;
        case 'recovery.export':
          return recovery.export(req.scanId, req.candidateId, req.destination) satisfies Reply<
            typeof req.operation
          >;
      }
    })();
    assertCurrent();
    return result;
  }
  private async synthesisStatus(
    evidence: EvidenceRecord,
    view: Awaited<ReturnType<NativeEvidenceAdapter['currentView']>>,
  ) {
    try {
      const result = synthesisNativeStatus(
        await this.request(
          evidence,
          view.state,
          'timeline get',
          { repairOrphan: false },
          undefined,
          true,
          view,
        ),
      );
      view.assertCurrent();
      return result;
    } catch (error) {
      // Older catalogues reject unknown args before invoking the command; never retry with default repair.
      if (
        error instanceof AppError &&
        error.code === 'invalidInput' &&
        error.message.includes('未知参数：repairOrphan')
      )
        throw new AppError(
          'SYNTHESIS_NATIVE_VERSION',
          '原生 CLI 不支持只读时间线状态；请使用匹配补丁的 CLI',
        );
      throw error;
    }
  }

  async synthesisTimeline(
    evidence: EvidenceRecord,
    maxRows: number,
    signal?: AbortSignal,
  ): Promise<import('@contracts').SynthesisNativeTimeline> {
    return timeline.synthesisTimeline(this.timelinePort(), evidence, maxRows, signal);
  }

  async locateSynthesisEvent(
    evidence: EvidenceRecord,
    eventId: string,
    epochSeconds: number,
    kind: import('@contracts').SynthesisNativeEvent['kind'],
    expectedStamp: string,
  ) {
    return timeline.locateSynthesisEvent(
      this.timelinePort(),
      evidence,
      eventId,
      epochSeconds,
      kind,
      expectedStamp,
    );
  }

  private async cancellableRequest<T>(
    evidenceId: string,
    state: SessionState,
    signal: AbortSignal,
    start: () => Promise<T>,
  ) {
    signal.throwIfAborted();
    let stopping: Promise<void> | undefined;
    const cancel = () => {
      stopping = state.session.stopRequest();
      void stopping.catch(() => {});
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      return await start();
    } finally {
      signal.removeEventListener('abort', cancel);
      if (stopping) {
        await this.releaseGeneration(evidenceId, state.generation);
        await stopping;
      }
    }
  }
  async workflowRead<T>(evidence: EvidenceRecord, signal: AbortSignal, run: () => Promise<T>) {
    return this.cancellableRequest(evidence.id, await this.state(evidence, signal), signal, run);
  }
  async workflowIndex(evidence: EvidenceRecord, signal: AbortSignal) {
    const state = await this.state(evidence, signal);
    if (!state.caseReady)
      await this.cancellableRequest(evidence.id, state, signal, () => this.openCase(evidence));
    return this.searchAdapter.ensureIndexes(evidence, state, signal, () => {});
  }
  async workflowIdentify(evidence: EvidenceRecord, signal: AbortSignal) {
    const state = await this.state(evidence, signal);
    return this.cancellableRequest(evidence.id, state, signal, async () => ({
      os: await this.pluginAnalysis(evidence, {
        operation: 'evidence.detectOs',
        evidenceId: evidence.id,
      }),
      platform: await this.pluginAnalysis(evidence, {
        operation: 'evidence.detectPlatform',
        evidenceId: evidence.id,
      }),
    }));
  }
  timeline<R extends TimelineRequest>(
    evidence: EvidenceRecord,
    req: R,
    signal?: AbortSignal,
    workflow?: boolean,
  ): Promise<NativeOperationResult<R['operation']>>;
  async timeline(
    evidence: EvidenceRecord,
    req: TimelineRequest,
    signal?: AbortSignal,
    workflow = false,
  ) {
    return timeline.timeline(this.timelinePort(), evidence, req, signal, workflow);
  }
  private async currentView(evidence: EvidenceRecord) {
    const entry = this.sessions.get(evidence.id);
    invariant(entry, 'ENGINE_SESSION_CLOSED', '请先打开原生检材');
    const generation = entry.generation;
    const state = await entry.ready;
    const { imageId, selectedVolume, viewEpoch } = state;
    const assertCurrent = () => {
      invariant(
        this.sessions.get(evidence.id) === entry &&
          entry.generation === generation &&
          state.imageId === imageId &&
          state.selectedVolume === selectedVolume &&
          state.viewEpoch === viewEpoch,
        'NATIVE_VIEW_CHANGED',
        '原生会话已释放、刷新或切换视图，请重试',
      );
      this.readable(state);
    };
    assertCurrent();
    return { state, assertCurrent };
  }
  private assertNodeInView(state: SessionState, id: string) {
    const isVolumeRoot = id === 'root' || partitions(state).some((p) => id === `part:${p.id}`);
    const part = /(?:^|:)part:(\d+)(?::|$)/.exec(id)?.[1] ?? /(?:^|:)lvm:(\d+):/.exec(id)?.[1];
    const volume = part === undefined ? undefined : `part:${part}`;
    invariant(
      !state.selectedVolume ||
        id === state.selectedVolume ||
        volume === state.selectedVolume ||
        (part === undefined && !isVolumeRoot),
      'NODE_CONTEXT',
      '节点不属于当前选卷',
    );
    if (
      part !== undefined &&
      partitions(state).some((p) => String(p.id) === part && p.kind.toLowerCase() === 'bitlocker')
    )
      invariant(
        state.selectedVolume === volume && state.bde?.get(Number(part))?.locked === false,
        'BITLOCKER_VIEW_REQUIRED',
        '请先选择并解锁该分区',
      );
  }
  caseFacts<R extends CaseFactsRequest>(
    evidence: EvidenceRecord,
    request: R,
  ): Promise<NativeOperationResult<R['operation']>>;
  async caseFacts(evidence: EvidenceRecord, request: CaseFactsRequest) {
    return inspection.caseFacts(this.inspectionPort(), evidence, request);
  }
  inspectTools<R extends EvidenceInspectRequest>(
    evidence: EvidenceRecord,
    request: R,
  ): Promise<NativeOperationResult<R['operation']>>;
  async inspectTools(evidence: EvidenceRecord, request: EvidenceInspectRequest) {
    return inspection.inspectTools(this.inspectionPort(), evidence, request);
  }
  browseTools<R extends BrowseToolsRequest>(
    evidence: EvidenceRecord,
    request: R,
  ): Promise<NativeOperationResult<R['operation']>>;
  async browseTools(evidence: EvidenceRecord, request: BrowseToolsRequest) {
    return browse.browseTools(this.browsePort(), evidence, request);
  }
  pluginAnalysis<R extends PluginAnalysisRequest>(
    evidence: EvidenceRecord,
    action: R,
  ): Promise<NativeOperationResult<R['operation']>>;
  async pluginAnalysis(evidence: EvidenceRecord, action: PluginAnalysisRequest) {
    return inspection.pluginAnalysis(this.inspectionPort(), evidence, action);
  }
  filesystemForensics<R extends FilesystemForensicsRequest>(
    evidence: EvidenceRecord,
    request: R,
  ): Promise<NativeOperationResult<R['operation']>>;
  async filesystemForensics(evidence: EvidenceRecord, request: FilesystemForensicsRequest) {
    return inspection.filesystemForensics(this.inspectionPort(), evidence, request);
  }
  async timezonesGet(evidence: EvidenceRecord) {
    const { state, assertCurrent } = await this.currentView(evidence);
    const raw = await this.request(evidence, state, 'timezones get', {}, undefined, true, {
      assertCurrent,
    });
    assertCurrent();
    const value = checked(timezoneStateSchema, raw);
    return {
      ...value,
      warnings: [...new Set([...(value.warnings ?? []), ...value.effective.warnings])],
    };
  }
  async timezonesSet(evidence: EvidenceRecord, zone: string, scope: TimezoneScope = 'session') {
    const { state, assertCurrent } = await this.currentView(evidence);
    if (scope !== 'session') {
      invariant(!state.activeDerived, 'DERIVED_VIEW_READ_ONLY', '请切回原始检材后保存持久时区');
      const runtime = await this.caseRuntime(evidence);
      assertCurrent();
      invariant(runtime.state !== 'error', 'CASE_IDENTITY', runtime.error ?? '无法核对原生案件');
      invariant(
        runtime.state === 'loaded',
        'CASE_NOT_OPEN',
        '请先打开此检材的原生案件，再保存持久时区',
      );
      // The fixed case option writer does not enforce the case lock itself.
      invariant(
        runtime.locked === false,
        'CASE_LOCKED',
        '原生案件已锁定，请在案件运行状态中解锁后重试',
      );
      if (scope === 'case' && zone === 'auto') {
        const current = await this.timezonesGet(evidence);
        assertCurrent();
        invariant(
          current.policy !== 'case',
          'TIMEZONE_POLICY_ACTIVE',
          '当前会话正在使用案件时区；请先将会话策略改为 auto，再清除案件设置',
        );
      }
    } else if (zone === 'case' || zone === 'evidence') {
      // Validate strict policies without mutating the JSONL context on failure.
      await this.request(evidence, state, 'timezones get', {}, undefined, true, {
        timezone: zone,
        assertCurrent,
      });
      assertCurrent();
    }
    const raw = await this.request(
      evidence,
      state,
      'timezones set',
      { zone, scope },
      undefined,
      true,
      { assertCurrent },
    );
    assertCurrent();
    const receipt = checked(timezoneSavedSchema, raw);
    invariant(
      receipt.zone === zone && receipt.scope === scope,
      'ENGINE_SCHEMA',
      '原生时区保存回执不匹配',
    );
    return receipt;
  }
  async investigationFile(evidence: EvidenceRecord, nodeId: string) {
    return browse.investigationFile(this.browsePort(), evidence, nodeId);
  }
  async fileMetadata(evidence: EvidenceRecord, nodeId: string) {
    return browse.fileMetadata(this.browsePort(), evidence, nodeId);
  }
  async list(
    evidence: EvidenceRecord,
    nodeId: string,
    page: number,
    pageSize: number,
    cursor?: string | null,
  ): Promise<FilePage> {
    return browse.list(this.browsePort(), evidence, nodeId, page, pageSize, cursor);
  }
  bcp<R extends import('@contracts').BcpReadRequest>(
    evidence: EvidenceRecord,
    request: R,
  ): Promise<import('@contracts').BcpReadResult<R>>;
  async bcp(
    evidence: EvidenceRecord,
    request: Parameters<NonNullable<NativeEvidencePort['bcp']>>[1],
  ) {
    return previews.bcp(this.previewsPort(), evidence, request);
  }
  async structuredPreview(
    evidence: EvidenceRecord,
    nodeId: string,
    request: StructuredPreviewRequest,
  ): Promise<StructuredPreviewResult> {
    return previews.structuredPreview(this.previewsPort(), evidence, nodeId, request);
  }
  async csv(evidence: EvidenceRecord, nodeId: string, delimiter: string): Promise<CsvReadResult> {
    return previews.csv(this.previewsPort(), evidence, nodeId, delimiter);
  }
  realm<O extends RealmReadOptions>(
    evidence: EvidenceRecord,
    nodeId: string,
    options: O,
  ): Promise<Extract<RealmReadResult, { kind: O['kind'] }>>;
  async realm(
    evidence: EvidenceRecord,
    nodeId: string,
    options: RealmReadOptions,
  ): Promise<RealmReadResult> {
    return previews.realm(this.previewsPort(), evidence, nodeId, options);
  }
  sqlite<O extends SqliteReadOptions>(
    evidence: EvidenceRecord,
    nodeId: string,
    options: O,
  ): Promise<Extract<SqliteReadResult, { kind: O['kind'] }>>;
  async sqlite(
    evidence: EvidenceRecord,
    nodeId: string,
    options: SqliteReadOptions,
  ): Promise<SqliteReadResult> {
    return previews.sqlite(this.previewsPort(), evidence, nodeId, options);
  }
  async preview(
    evidence: EvidenceRecord,
    nodeId: string,
    offset: string,
    length: number,
    view?: Awaited<ReturnType<NativeEvidenceAdapter['currentView']>>,
  ): Promise<Preview> {
    return previews.preview(this.previewsPort(), evidence, nodeId, offset, length, view);
  }
  async sessionToken(evidenceId: string, options?: { bindView?: boolean }): Promise<string> {
    const entry = this.sessions.get(evidenceId);
    invariant(entry, 'ENGINE_SESSION_CLOSED', '批次所属会话已关闭');
    const state = await entry.ready;
    invariant(
      this.sessions.get(evidenceId) === entry,
      'ENGINE_SESSION_CLOSED',
      '批次所属会话已替换',
    );
    await this.assertDerivedSources(state);
    return JSON.stringify([
      entry.generation,
      state.imageId,
      state.selectedVolume,
      state.unlocked?.id,
      ...(options?.bindView ? [state.viewEpoch] : []),
    ]);
  }
  async release(evidenceId: string): Promise<void> {
    await this.releaseGeneration(evidenceId);
  }
  hash(
    evidence: EvidenceRecord,
    nodeId: string,
    signal: AbortSignal,
    progress: FileProgress,
  ): Promise<NativeFileResult> {
    return this.fileJob(evidence, nodeId, undefined, signal, progress);
  }
  async export(
    evidence: EvidenceRecord,
    nodeId: string,
    destination: string,
    sources: EvidenceRecord[],
    signal: AbortSignal,
    progress: FileProgress,
  ): Promise<NativeFileResult> {
    const target = await checkedOutputPath(destination, sources);
    const parent = dirname(target);
    const metadata = await lstat(parent, { bigint: true });
    invariant(metadata.isDirectory(), 'EXPORT_TARGET_CHANGED', '导出父目录已变化');
    return this.fileJob(evidence, nodeId, target, signal, progress, {
      path: parent,
      device: metadata.dev.toString(),
      fileId: metadata.ino.toString(),
    });
  }
  async search(
    evidence: EvidenceRecord,
    run: SearchRun,
    signal: AbortSignal,
    progress: FileProgress,
    publish: (run: SearchRun) => void = () => {},
  ): Promise<SearchRun> {
    return search.search(this.searchPort(), evidence, run, signal, progress, publish);
  }
  async searchPage(
    evidence: EvidenceRecord,
    run: SearchRun,
    cursor: string | null,
    size: number,
  ): Promise<SearchPage> {
    return search.searchPage(this.searchPort(), evidence, run, cursor, size);
  }
  locateSearch(evidence: EvidenceRecord, run: SearchRun, id: string) {
    return this.locateSearchRecord(evidence, run, id, false);
  }
  async locateInvestigationSearch(evidence: EvidenceRecord, run: SearchRun, id: string) {
    return search.locateInvestigationSearch(this.searchPort(), evidence, run, id);
  }
  private async locateSearchRecord(
    evidence: EvidenceRecord,
    run: SearchRun,
    id: string,
    retainedReference: boolean,
  ): Promise<SearchLocation> {
    return search.locateSearchRecord(this.searchPort(), evidence, run, id, retainedReference);
  }
  async hashLogical(
    evidence: EvidenceRecord,
    signal: AbortSignal,
    progress: FileProgress,
  ): ReturnType<NativeEvidencePort['hashLogical']> {
    return jobs.hashLogical(this.fileJobPort(), evidence, signal, progress);
  }

  private async fileJob(
    evidence: EvidenceRecord,
    nodeId: string,
    destination: string | undefined,
    signal: AbortSignal,
    progress: FileProgress,
    expectedParent?: OutputParent,
  ): Promise<NativeFileResult> {
    return jobs.fileJob(
      this.fileJobPort(),
      evidence,
      nodeId,
      destination,
      signal,
      progress,
      expectedParent,
    );
  }

  private async closeSession(session: LovelyCarveSession) {
    try {
      try {
        await this.mountSessions.get(session)?.close();
      } finally {
        await session.close();
      }
    } finally {
      this.mediaLeases.forget(session);
    }
  }

  private async releaseGeneration(evidenceId: string, generation?: number): Promise<void> {
    const entry = this.sessions.get(evidenceId);
    if (!entry || (generation !== undefined && entry.generation !== generation)) return;
    this.sessions.delete(evidenceId);
    this.searchAdapter.clearEvidence(evidenceId);
    const retiring = (async () => {
      const job = this.jobs.get(evidenceId);
      if (job?.generation === entry.generation) {
        job.controller.abort();
        await job.done.catch(() => undefined);
      }
      await entry.ready.then(
        async (state) => {
          state.nodes.clear();
          const sessions = new Set([
            state.session,
            state.baseContext?.session,
            ...[...(state.derived?.values() ?? [])].map((bundle) => bundle.session),
          ]);
          const outcomes = await Promise.allSettled(
            [...sessions]
              .filter((session) => session !== undefined)
              .map((session) => this.closeSession(session)),
          );
          const failure = outcomes.find((result) => result.status === 'rejected');
          if (failure?.status === 'rejected') throw failure.reason;
        },
        () => undefined,
      );
    })();
    this.retiring.set(evidenceId, retiring);
    try {
      await retiring;
    } finally {
      if (this.retiring.get(evidenceId) === retiring) this.retiring.delete(evidenceId);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    const outcomes = await Promise.allSettled([
      this.searchAdapter.close(),
      this.caseSystemSession?.close(),
      ...new Set([
        ...this.retiring.values(),
        ...[...this.sessions.keys()].map((id) => this.release(id)),
      ]),
    ]);
    const failure = outcomes.find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
  }
}
