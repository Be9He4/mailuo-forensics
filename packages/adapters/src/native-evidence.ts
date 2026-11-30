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
import { NativeSqliteError } from './native-sqlite-error';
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
import { recognitionBuild, recognitionInputMaxBytes } from '@contracts';
import { inspectCommands, runInspectTools, type InspectSend } from './native-inspect-tools';
import { caseFactsCommands, runCaseFacts } from './native-case-facts';
import { browseCommands, runBrowseTools } from './native-browse-tools';
import { flatPage, locateResult, type BrowseToolsRequest } from '@contracts';
import { appendFile, lstat, mkdir, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep, win32 } from 'node:path';
import { z } from 'zod';
import {
  caseFactsWrites,
  imageRelativePath,
  nativeSignedAddress,
  nativeVolumeSnapshots,
  type EvidenceInspectRequest,
  type CaseFactsRequest,
  pluginCaseWrites,
  badRegionsSchema,
  nativeRawResult,
  type NativeExportRequest,
  realmDigestSchema,
  realmRowsSchema,
  type RealmReadOptions,
  type RealmReadResult,
} from '@contracts';
import {
  sqliteDigestSchema,
  sqliteRowsSchema,
  sqliteRecoverySchema,
  type SqliteReadOptions,
  type SqliteReadResult,
} from '@contracts';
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
import { NativeMountSession, requireWindowsMounts, runMountDisk } from './native-mount-disks';
import { AppError, EvidenceHashError, invariant } from '@domain/errors';
import { LovelyCarveSession } from './lovelycarve';
import { needsPluginCase, pluginSessionEnv, runPluginAnalysis } from './native-plugins-analysis';
import { fingerprintKey } from '@domain/source-fingerprint';
import { NativeSearchAdapter, nativeCasePath } from './native-search';
import { readBcp, type BcpCache } from './native-bcp';
import { readStructuredResult, structuredCommands } from './native-structured-preview';
import type { StructuredPreviewRequest, StructuredPreviewResult } from '@contracts';
import { csvTableSchema, csvDelimiterSchema, type CsvReadResult } from '@contracts';
import { checkedOutputPath } from './output-path';
import { runNativeSearchHistory } from './native-search-history';
import { NativeRecovery } from './native-recovery';
import {
  databaseSource,
  sqliteRowSources,
  sqliteRecoverySource,
  realmRowSource,
} from './database-source-ref';
import {
  synthesisNativeStatus,
  toSynthesisNativePage,
  nativeTimelineBuild,
  nativeTimelineExport,
  timelineQuery,
  readTimelineStatistics,
  toTimelinePage,
  toTimelineStatus,
  toUsnPage,
} from './native-timeline';
import { iosStatus, sourceView, iosUnlockJob } from './native-ios';
import {
  hasBitlocker,
  partitions,
  partitionView,
  bitlockerStatus,
  bitlockerUnlockJob,
} from './native-bitlocker';

import {
  timestampDisplaySchema,
  timezoneSavedSchema,
  timezoneStateSchema,
  type TimezoneScope,
  type FileTimestampDisplay,
} from '@contracts';
import {
  filesystemForensicsCommands,
  readDirStats,
  readExt4Journal,
  readExt4JournalBlocks,
  readStreamExportBytes,
  readStreamPreview,
  readStreams,
} from './native-filesystem-forensics';
import type { FilesystemForensicsRequest } from '@contracts';
import { modifiedTime, nativeNodeTimes, pageNodeDisplay } from './native-timezone';

const u64 = z
  .union([z.string().regex(/^\d+$/), z.number().int().nonnegative().refine(Number.isSafeInteger)])
  .transform(String)
  .refine((value) => BigInt(value) <= 18446744073709551615n);
const nodeSchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    kind: z.enum(['dir', 'file', 'symlink', 'unallocated']),
    size: u64,
    deleted: z.boolean(),
    parentId: z.string().nullable().optional(),
    ...nativeNodeTimes,
  })
  .passthrough();
const pageSchema = z
  .object({
    items: z.array(nodeSchema).max(500),
    timestampDisplay: timestampDisplaySchema.optional(),
    nextCursor: z.string().nullable(),
    total: z.number().int().nonnegative().refine(Number.isSafeInteger).nullable().optional(),
    truncated: z.boolean(),
  })
  .passthrough();

type SessionState = {
  bcp?: BcpCache;
  bcpEpoch?: number;
  selectedVolume?: string;
  viewEpoch?: number;
  bde?: Map<number, { locked: boolean; metadata: unknown }>;
  generation: number;
  session: LovelyCarveSession;
  imageId: string;
  rootImageId: string;
  rootOpened: unknown;
  unlocked?: { id: string; opened: unknown };
  recovery?: { imageId: string; operation: NativeRecovery };
  refreshDirectory: boolean;
  nodes: Map<string, z.infer<typeof nodeSchema>>;
  locatedDirs: Set<string>;
  nodePaths: Map<string, string>;
  identity: string;
  descriptor: unknown;
  opened: unknown;
  caseReady: boolean;
  baseContext?: { session: LovelyCarveSession; caseReady: boolean; bde?: SessionState['bde'] };
  activeDerived?: DerivedKind;
  derivedView?: SourceView;
  derived?: Map<DerivedKind, DerivedSession>;
  refreshing: boolean;
};
type OutputParent = { path: string; device: string; fileId: string };
function sourcePathKey(path: string): string {
  if (process.platform !== 'win32') return path;
  if (path.startsWith('\\\\?\\UNC\\')) path = '\\\\' + path.slice(8);
  else if (path.startsWith('\\\\?\\')) path = path.slice(4);
  return win32.normalize(path).toLowerCase();
}
const openedIdentitySchema = z
  .object({
    path: z.string().min(1),
    device: z.string().regex(/^\d+$/),
    fileId: z.string().regex(/^\d+$/),
  })
  .passthrough();

function contains(root: string, target: string): boolean {
  const value = relative(root, target);
  return value === '' || (!isAbsolute(value) && value !== '..' && !value.startsWith(`..${sep}`));
}
function checked<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    throw new AppError('ENGINE_SCHEMA', `原生返回不符合固定版本契约：${parsed.error.message}`);
  return parsed.data;
}

/** Fixed native operations scoped to registered evidence, never arbitrary CLI dispatch. */
export class NativeEvidenceAdapter implements NativeEvidencePort {
  private readonly mountSessions = new WeakMap<LovelyCarveSession, NativeMountSession>();

  async physicalDisks() {
    requireWindowsMounts();
    invariant(!this.closed, 'ENGINE_SESSION_CLOSED', '原生适配器已关闭');
    // Enumeration probes device geometry. Never promote its returned paths to image sources.
    const session = this.sessionFactory(this.executable, this.dataRoot);
    try {
      const disks = await runMountDisk(session, 'disks.list');
      invariant(
        disks.length,
        'DISK_ENUMERATION_INCONCLUSIVE',
        '原生引擎未返回可见磁盘，且会略过无法打开的设备；请检查设备和当前权限。',
      );
      return disks;
    } finally {
      await session.close().catch((error) => console.error('物理磁盘枚举会话清理失败', error));
    }
  }

  async mounts(evidence: EvidenceRecord, request: NativeMountRequest, paths: MountPathPolicy) {
    requireWindowsMounts();
    const { state, assertCurrent } = await this.currentView(evidence);
    const { session, imageId } = state;
    const current = () => {
      assertCurrent();
      invariant(
        !this.closed && state.session === session,
        'NATIVE_VIEW_CHANGED',
        '原生挂载会话已切换',
      );
    };
    if (request.operation === 'mounts.create') {
      this.assertNodeInView(state, request.nodeId);
      await this.assertDerivedSources(state);
      invariant(
        (await this.identity(evidence)) === state.identity,
        'SOURCE_CHANGED',
        '检材已变化，请释放会话后重新打开',
      );
    }
    current();
    const mounts =
      this.mountSessions.get(session) ??
      new NativeMountSession(session, async (message) => {
        console.error(message);
        try {
          await appendFile(
            join(this.dataRoot, 'mount-cleanup.jsonl'),
            JSON.stringify({ at: new Date().toISOString(), evidenceId: evidence.id, message }) + '\n',
          );
        } catch (error) {
          console.error('无法写入挂载清理日志', error);
        }
      });
    this.mountSessions.set(session, mounts);
    return mounts.invoke(request, imageId, current, paths);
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
    const directory = nativeCasePath(this.dataRoot, evidence),
      base = {
        ...this.caseMetadata.get(evidence.id),
        caseId: evidence.caseId,
        evidenceId: evidence.id,
        directory,
        locked: null,
      };
    try {
      const entry = this.sessions.get(evidence.id);
      if (!entry) {
        try {
          await lstat(join(directory, 'case.db'));
          return { ...base, state: 'unloaded' };
        } catch (error) {
          if ((error as { code?: string }).code === 'ENOENT')
            return { ...base, state: 'not-created' };
          throw error;
        }
      }
      const state = await entry.ready;
      const primary = state.baseContext ?? state;
      if (!primary.caseReady)
        return { ...base, state: 'not-created', generation: state.generation };
      const record = z
        .object({
          id: z.string(),
          dir: z.string(),
          locked: z.boolean(),
          createdAt: z.string(),
          updatedAt: z.string(),
        })
        .passthrough()
        .parse(await primary.session.request('cases get'));
      invariant(
        (await realpath(record.dir)).toLowerCase() === (await realpath(directory)).toLowerCase(),
        'CASE_IDENTITY',
        '原生案件目录与登记映射不一致',
      );
      invariant(
        !base.nativeCaseId || base.nativeCaseId === record.id,
        'CASE_IDENTITY',
        '原生案件身份与本次运行已读取的案件不一致',
      );
      this.caseMetadata.set(evidence.id, {
        nativeCaseId: record.id,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      });
      return {
        ...base,
        state: 'loaded',
        generation: state.generation,
        nativeCaseId: record.id,
        locked: record.locked,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        record,
      };
    } catch (error) {
      return {
        ...base,
        state: 'error',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  async openCase(evidence: EvidenceRecord) {
    const state = await this.state(evidence);
    invariant(!state.activeDerived, 'DERIVED_VIEW_READ_ONLY', '请切回原始检材后打开原生案件');
    if (!state.caseReady) {
      await this.searchAdapter.openCase(state.session, evidence);
      state.caseReady = true;
      state.nodes.clear();
      state.locatedDirs.clear();
      state.nodePaths.clear();
      state.generation = ++this.generation;
      const entry = this.sessions.get(evidence.id);
      if (entry) entry.generation = state.generation;
    }
    const result = await this.caseRuntime(evidence);
    invariant(result.state === 'loaded', 'CASE_OPEN_FAILED', result.error ?? '原生案件未加载');
    return result;
  }
  async lockCase(evidence: EvidenceRecord, locked: boolean) {
    const entry = this.sessions.get(evidence.id);
    invariant(entry, 'CASE_NOT_OPEN', '请先打开原生派生案件');
    const state = await entry.ready;
    invariant(state.caseReady, 'CASE_NOT_OPEN', '请先打开原生派生案件');
    const jobs = z
      .array(z.object({ status: z.string() }).passthrough())
      .parse(await state.session.request('tasks list'));
    invariant(
      !jobs.some((j) => ['running', 'queued', 'cancelling'].includes(j.status)),
      'CASE_BUSY',
      '原生任务尚未结束，请稍后锁定／解锁',
    );
    const before = await this.caseRuntime(evidence);
    invariant(before.state === 'loaded', 'CASE_IDENTITY', before.error ?? '原生案件身份未知');
    await state.session.request(locked ? 'cases lock' : 'cases unlock');
    const result = await this.caseRuntime(evidence);
    invariant(
      result.state === 'loaded' &&
        result.nativeCaseId === before.nativeCaseId &&
        result.locked === locked,
      'CASE_LOCK_VERIFY',
      '原生案件锁回读不一致',
    );
    return result;
  }
  async closeCase(evidence: EvidenceRecord) {
    const dependents = [...this.sessions.entries()].filter(([id]) => id !== evidence.id);
    for (const [id, candidate] of dependents) {
      const state = await candidate.ready.catch(() => undefined);
      if (
        [...(state?.derived?.values() ?? [])].some((bundle) =>
          bundle.sources.some((r) => r.id === evidence.id),
        )
      )
        await this.releaseGeneration(id, candidate.generation);
    }
    const entry = this.sessions.get(evidence.id);
    if (!entry) {
      await this.retiring.get(evidence.id);
      return;
    }
    let error: unknown;
    try {
      const state = await entry.ready;
      const primary = state.baseContext ?? state;
      if (primary.caseReady) {
        // Native case close may unload the image before we can report share cleanup failures.
        await this.mountSessions.get(primary.session)?.close();
        await primary.session.request('cases close');
        primary.caseReady = false;
      }
    } catch (e) {
      error = e;
    } finally {
      await this.release(evidence.id);
    }
    if (error) throw error;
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
  private async create(evidence: EvidenceRecord, generation: number, signal?: AbortSignal): Promise<SessionState> {
    await this.retiring.get(evidence.id);
    const identity = await this.identity(evidence);
    const expected =
      evidence.sourceFingerprint ?? (await this.register(evidence.sourcePath)).sourceFingerprint;
    const cwd = join(this.dataRoot, 'engines', 'lovelycarve', evidence.id);
    await mkdir(cwd, { recursive: true });
    signal?.throwIfAborted();
    const session = this.sessionFactory(this.executable, cwd);
    let stopping: Promise<void> | undefined;
    const abort = () => { stopping = session.stopRequest(); void stopping.catch(() => {}); };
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
        nodes: new Map(),
        locatedDirs: new Set(),
        nodePaths: new Map(),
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
    state.locatedDirs.clear();
    state.nodePaths.clear();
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
      state.locatedDirs.clear();
      state.nodePaths.clear();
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
    state.locatedDirs.clear();
    state.nodePaths.clear();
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
    const resolved = state.nodePaths.get(nodeId);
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
    invariant(
      state.nodes.has(nodeId) || state.nodes.size < 100000,
      'NODE_LIMIT',
      '会话缓存已满，请重新打开检材',
    );
    state.nodes.set(nodeId, entry);
    state.nodePaths.set(nodeId, location.path);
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
  private async fileNode(
    evidence: EvidenceRecord,
    state: SessionState,
    nodeId: string,
    assertCurrent?: () => void,
  ) {
    let node = state.nodes.get(nodeId);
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
      state.nodes.set(nodeId, fresh);
      state.nodePaths.set(nodeId, location.path);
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
    state.locatedDirs.clear();
    state.nodePaths.clear();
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
          return recovery.history(recoveryQuery(assertCurrent));
        case 'recovery.pause':
          return recovery.control('pause', req.scanId, recoveryQuery(assertCurrent));
        case 'recovery.resume':
          return recovery.control('resume', req.scanId, recoveryQuery(assertCurrent));
        case 'recovery.delete':
          return recovery.remove(req.scanId, req.confirmed, recoveryQuery(assertCurrent));
        case 'recovery.options':
          return { volumes, ...(await recovery.options()) };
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
          return recovery.scan(req, signal, progress);
        }
        case 'recovery.page':
          return recovery.page(req.scanId, req.cursor);
        case 'recovery.preview':
          return recovery.preview(req.scanId, req.candidateId);
        case 'recovery.export':
          return recovery.export(req.scanId, req.candidateId, req.destination);
      }
    })();
    assertCurrent();
    return result;
  }
  private async synthesisStatus(evidence: EvidenceRecord, view: Awaited<ReturnType<NativeEvidenceAdapter['currentView']>>) {
    try {
      const result = synthesisNativeStatus(await this.request(
        evidence, view.state, 'timeline get', { repairOrphan: false }, undefined, true, view,
      ));
      view.assertCurrent();
      return result;
    } catch (error) {
      // Older catalogues reject unknown args before invoking the command; never retry with default repair.
      if (error instanceof AppError && error.code === 'invalidInput' && error.message.includes('未知参数：repairOrphan'))
        throw new AppError('SYNTHESIS_NATIVE_VERSION', '原生 CLI 不支持只读时间线状态；请使用匹配补丁的 CLI');
      throw error;
    }
  }

  async synthesisTimeline(evidence: EvidenceRecord, maxRows: number, signal?: AbortSignal): Promise<import('@contracts').SynthesisNativeTimeline> {
    if (signal) return this.workflowRead(evidence, signal, () => this.synthesisTimeline(evidence, maxRows));
    const state = await this.state(evidence);
    if (!state.caseReady) {
      return { status: { state: 'buildRequired' as const, count: '0', volumes: [] }, events: [] };
    }
    const view = await this.currentView(evidence);
    const { status, stamp } = await this.synthesisStatus(evidence, view);
    if (status.state !== 'ready') return { status, events: [] };
    const count = BigInt(status.count);
    invariant(
      count <= BigInt(maxRows), 'SYNTHESIS_LIMIT', '原生时间线超过快照行数上限；未读取截断结果',
    );
    const events = [];
    for (let skip = 0; skip < Number(count); skip += 500) {
      const page = toSynthesisNativePage(
        await this.request(evidence, state, 'timeline events list', {
          query: { ...timelineQuery({}, []), data_types: [1, 2, 3] },
          skip, limit: 500, order: 'asc',
        }, undefined, true, view),
        evidence.id,
      );
      invariant(
        BigInt(page.total) === count && page.items.length === Math.min(500, Number(count) - skip),
        'SYNTHESIS_SOURCE_CHANGED', '原生时间线分页时发生变化或含不受支持的类型',
      );
      events.push(...page.items);
    }
    const after = await this.synthesisStatus(evidence, view);
    invariant(
      after.status.state === 'ready' && after.status.count === status.count && after.stamp === stamp,
      'SYNTHESIS_SOURCE_CHANGED', '原生时间线读取期间发生变化，请重新读取',
    );
    return { status, events, stamp: JSON.stringify([state.imageId, stamp]) };
  }

  async locateSynthesisEvent(
    evidence: EvidenceRecord, eventId: string, epochSeconds: number,
    kind: import('@contracts').SynthesisNativeEvent['kind'], expectedStamp: string,
  ) {
    await this.state(evidence);
    const view = await this.currentView(evidence);
    invariant(view.state.caseReady, 'CASE_NOT_OPEN', '请先打开此检材的原生案件');
    const verify = async () => {
      const { status, stamp } = await this.synthesisStatus(evidence, view);
      invariant(
        status.state === 'ready' && JSON.stringify([view.state.imageId, stamp]) === expectedStamp,
        'INVESTIGATION_SOURCE_CHANGED', '原生时间线已重建或视图已改变，请从当前来源重新读取',
      );
    };
    await verify();
    const query = {
      ...timelineQuery({ start: epochSeconds, end: epochSeconds }, []),
      data_types: [{ file: 1, plugin: 2, usn: 3 }[kind]],
    };
    for (let skip = 0;; skip += 500) {
      const page = toSynthesisNativePage(
        await this.request(evidence, view.state, 'timeline events list',
          { query, skip, limit: 500, order: 'asc' }, undefined, true, view),
        evidence.id,
      );
      view.assertCurrent();
      const event = page.items.find((row) => row.id === eventId && row.kind === kind);
      if (event) {
        await verify();
        return event;
      }
      if (!page.items.length || BigInt(skip + page.items.length) >= BigInt(page.total)) break;
    }
    throw new AppError('TIMELINE_REFERENCE_MISSING', '未找到快照引用的原生时间线事件');
  }

  private async cancellableRequest<T>(evidenceId: string, state: SessionState, signal: AbortSignal, start: () => Promise<T>) {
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
      os: await this.pluginAnalysis(evidence, { operation: 'evidence.detectOs', evidenceId: evidence.id }),
      platform: await this.pluginAnalysis(evidence, { operation: 'evidence.detectPlatform', evidenceId: evidence.id }),
    }));
  }
  async timeline(evidence: EvidenceRecord, req: TimelineRequest, signal?: AbortSignal, workflow = false) {
    const statistics =
      req.operation === 'timeline.types' ||
      req.operation === 'timeline.range' ||
      req.operation === 'timeline.buckets'
        ? req
        : undefined;
    const view = statistics ? await this.currentView(evidence) : undefined;
    const state = view?.state ?? (await this.state(evidence));
    const volumes = partitions(state)
      .filter((p) => p.kind.toLowerCase() === 'ntfs')
      .map((p) => `part:${p.id}`);
    invariant(volumes.length, 'TIMELINE_UNSUPPORTED', '首版时间线仅支持已识别的 NTFS 卷');
    const query = async (command: string, args: Record<string, unknown> = {}, timeout?: number) => {
      const raw = await this.request(evidence, state, command, args, timeout, true, view);
      view?.assertCurrent();
      return raw;
    };
    switch (req.operation) {
      case 'timeline.types':
      case 'timeline.range':
      case 'timeline.buckets':
        invariant(state.caseReady, 'CASE_NOT_OPEN', '请先打开此检材的原生案件');
        return readTimelineStatistics(query, req, volumes);
      case 'timeline.status':
        return state.caseReady
          ? toTimelineStatus(await query('timeline get'), volumes)
          : { state: 'buildRequired', volumes, count: '0' };
      case 'timeline.build': {
        if (!state.caseReady) await this.openCase(evidence);
        for (const volume of volumes)
          await this.searchAdapter.ensureIndexes(
            evidence,
            state,
            signal ?? new AbortController().signal,
            () => {},
            volume,
          );
        const build = () => query('timeline build', {}, 30 * 60_000);
        const built = nativeTimelineBuild.parse(await (workflow && signal ? this.cancellableRequest(evidence.id, state, signal, build) : build()));
        invariant(built.status === 'success', 'TASK_CANCELLED', '构建已取消，时间线可能不完整');
        return built;
      }
      case 'timeline.page':
      case 'timeline.export': {
        invariant(state.caseReady, 'TIMELINE_REQUIRED', '请先建立时间线');
        const status = toTimelineStatus(await query('timeline get'), volumes);
        invariant(
          status.state === 'ready',
          'TIMELINE_NOT_READY',
          status.detail ?? '请建立或更新此检材的时间线',
        );
        const filter = timelineQuery(req.filter, volumes);
        return req.operation === 'timeline.page'
          ? toTimelinePage(
              await query('timeline events list', {
                query: filter,
                skip: req.page * req.pageSize,
                limit: req.pageSize,
                order: 'asc',
              }),
              evidence.id,
            )
          : nativeTimelineExport.parse(
              await query(
                'timeline events export',
                {
                  query: filter,
                  destination: req.destination,
                },
                30 * 60_000,
              ),
            );
      }
      case 'timeline.usn':
        invariant(volumes.includes(req.volume), 'TIMELINE_VOLUME', '不是当前检材的 NTFS 卷');
        return toUsnPage(
          await query('files usn-journal records list', {
            nodeId: req.volume,
            pageSize: 50,
            ...(req.cursor ? { cursor: req.cursor } : {}),
          }),
        );
      case 'timeline.locate': {
        const volume = req.nodeId.split(':').slice(1, 3).join(':');
        invariant(volumes.includes(volume), 'TIMELINE_VOLUME', '不是当前检材的 NTFS 卷');
        const raw = await query('files get', { nodeId: req.nodeId });
        const node = checked(nodeSchema, raw);
        invariant(
          node.id === req.nodeId && (node.kind === 'file' || node.kind === 'dir'),
          'TIMELINE_SOURCE',
          '此事件没有可打开的文件或目录',
        );
        state.nodes.set(node.id, node);
        state.nodePaths.set(node.id, checked(z.object({ path: z.string() }), raw).path);
        if (node.kind === 'dir') {
          return {
            node: {
              name: node.name,
              path: node.id,
              kind: 'directory',
              size: node.size,
              ...modifiedTime(node, this.nodeDisplays.get(node) ?? node.timestampDisplay),
              deleted: node.deleted,
              readable: true,
              native: this.source(evidence, state, node.id),
              raw: node,
            } satisfies FileRecord,
          };
        }
        const found = await this.context(evidence, node.id);
        const preview = await this.preview(evidence, node.id, '0', 512);
        return { node: found.node, preview };
      }
    }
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
  async caseFacts(evidence: EvidenceRecord, request: CaseFactsRequest) {
    const operation = request.operation;
    const write = caseFactsWrites.some((entry) => entry === operation);
    if (operation !== 'files.multiHash' && !this.sessions.has(evidence.id))
      await this.assertNativeCase(evidence, () => {}, write);
    const { state, assertCurrent } = await this.currentView(evidence);
    if (operation !== 'files.multiHash')
      await this.assertNativeCase(evidence, assertCurrent, write);
    const send: Parameters<typeof runCaseFacts>[0] = async (command, args, options) => {
      assertCurrent();
      const raw = await this.request(
        evidence,
        state,
        command,
        args,
        options?.timeout,
        options?.includeImage !== false,
        { assertCurrent, force: options?.force },
      );
      assertCurrent();
      return raw;
    };
    if (operation === 'files.multiHash') {
      invariant(
        state.nodes.get(request.nodeId)?.kind === 'file',
        'NODE_CONTEXT',
        '请先选择当前会话中的普通文件',
      );
      this.assertNodeInView(state, request.nodeId);
    } else if (operation !== 'cases.nativeOptionsSave' && operation !== 'cases.nativeOptionsList') {
      // Several fixed commands silently report empty/false for an unregistered
      // image even with an active case. Check the current image's case binding.
      const refs = checked(
        z.array(z.object({ imageId: z.string() })),
        await send('cases evidence list', {}, { includeImage: false }),
      );
      invariant(
        refs.some((item) => item.imageId === state.imageId),
        'CASE_NOT_OPEN',
        '当前原生视图未登记到此案件',
      );
      const checkIds =
        'nodeIds' in request
          ? request.nodeIds
          : 'deleteNodeIds' in request
            ? request.deleteNodeIds
            : [];
      for (const id of new Set(checkIds)) this.assertNodeInView(state, id);
      const writes =
        'upserts' in request ? request.upserts : 'entries' in request ? request.entries : {};
      for (const id of Object.keys(writes)) {
        this.assertNodeInView(state, id);
        if (!state.nodes.has(id)) {
          const node = checked(nodeSchema, await send('files get', { nodeId: id }));
          invariant(node.id === id, 'NODE_CONTEXT', '节点不属于当前会话');
        }
      }
    }
    return runCaseFacts(send, request);
  }
  async inspectTools(evidence: EvidenceRecord, request: EvidenceInspectRequest) {
    const { operation } = request;
    if (operation === 'files.nativeMediaRelease')
      return this.mediaLeases.release(evidence.id, request.leaseId);
    const caseRequired = operation === 'indexes.lookupMeta' || operation === 'indexes.delete';
    if (caseRequired && !this.sessions.has(evidence.id))
      await this.assertNativeCase(evidence, () => {}, operation === 'indexes.delete');
    const { state, assertCurrent } = await this.currentView(evidence);
    if (
      caseRequired ||
      (state.caseReady &&
        (operation === 'evidence.dockerBuild' || operation === 'evidence.driveLetters'))
    )
      await this.assertNativeCase(evidence, assertCurrent, operation !== 'indexes.lookupMeta');
    const send: InspectSend = async (command, args = {}, opts) => {
      assertCurrent();
      const raw = await this.request(
        evidence,
        state,
        command,
        args,
        opts?.timeout,
        opts?.includeImage !== false,
        { assertCurrent, force: opts?.force },
      );
      assertCurrent();
      return raw;
    };
    if (operation === 'files.recognitionBuild') return checked(recognitionBuild, state.descriptor);
    if (operation === 'files.nativeMediaCreate') {
      const node = state.nodes.get(request.nodeId);
      invariant(node?.kind === 'file', 'NODE_CONTEXT', '请先选择当前会话中的普通文件');
      this.assertNodeInView(state, request.nodeId);
      try {
        return await this.mediaLeases.create(
          evidence.id,
          state.session,
          node.size,
          (taskId) =>
            this.request(
              evidence,
              state,
              'files media create',
              { nodeId: request.nodeId, taskId, ...(request.ext ? { ext: request.ext } : {}) },
              300_000,
              true,
              { assertCurrent },
            ),
          assertCurrent,
        );
      } catch (error) {
        // An untrusted/malformed path cannot be unlinked individually. Retire
        // its owning process and private scratch instead.
        if (
          error instanceof AppError &&
          ['MEDIA_CLEANUP', 'MEDIA_SCRATCH_PATH', 'ENGINE_SCHEMA'].includes(error.code)
        )
          await this.releaseGeneration(evidence.id, state.generation);
        throw error;
      }
    }
    const context: Parameters<typeof runInspectTools>[2] = { imageId: state.imageId };
    switch (operation) {
      case 'files.qrScan':
      case 'files.ocrScan':
      case 'files.textPreview':
      case 'files.contentStat': {
        const node = state.nodes.get(request.nodeId);
        invariant(node?.kind === 'file', 'NODE_CONTEXT', '请先选择当前会话的普通文件');
        this.assertNodeInView(state, request.nodeId);
        if (operation === 'files.qrScan' || operation === 'files.ocrScan')
          invariant(
            BigInt(node.size) <= BigInt(recognitionInputMaxBytes),
            'RECOGNITION_SIZE',
            '识别需一次读取整个文件，请选择不超过 64 MiB 的图片',
          );
        context.fileSize = node.size;
        break;
      }
      case 'files.tree': {
        const base = request.parentId ?? state.selectedVolume ?? 'root';
        const partitionRoot = partitions(state).some((p) => base === `part:${p.id}`);
        invariant(
          base === 'root' ||
            partitionRoot ||
            state.nodes.get(base)?.kind === 'dir' ||
            state.locatedDirs.has(base),
          'NODE_CONTEXT',
          '请先从当前检材选择目录或卷',
        );
        this.assertNodeInView(state, base);
        if (!request.path) {
          // Literal index or validated node ID; never use the CLI's saved cwd.
          context.treeTarget =
            base === 'root' || partitionRoot
              ? { path: base === 'root' ? '/' : `/${base}` }
              : { nodeId: base };
          break;
        }
        invariant(
          !/^(?:lvm:|host-docker:)/.test(base),
          'NODE_CONTEXT',
          '虚拟卷根不支持相对子路径，请直接选择目标目录',
        );
        const names: string[] = [];
        let id = base;
        while (id !== 'root' && !partitions(state).some((p) => id === `part:${p.id}`)) {
          const node = state.nodes.get(id);
          const knownPath = state.nodePaths.get(id);
          if (knownPath !== undefined || state.locatedDirs.has(id)) {
            const located =
              knownPath === undefined
                ? checked(
                    z.object({ id: z.string(), kind: z.literal('dir'), path: z.string() }),
                    await send('files get', { nodeId: id }),
                  )
                : { id, path: knownPath };
            const relativePath = located.path.replace(/^\//, '');
            invariant(
              located.id === id &&
                located.path.startsWith('/') &&
                relativePath.length > 0 &&
                imageRelativePath.safeParse(relativePath).success &&
                !relativePath.split('/').some((segment) => !segment || segment === '.') &&
                !/^(?:lvm:|host-docker:)/.test(relativePath),
              'NODE_CONTEXT',
              '原生目录没有可拼接的卷内路径，请直接选择目标目录',
            );
            const match = /(?:^|:)part:(\d+)(?::|$)/.exec(id);
            const [head, ...tail] = relativePath.split('/');
            if (match) {
              const key = `part:${match[1]}`;
              invariant(
                head === key ||
                  head === `分区${match[1]}` ||
                  head === partitions(state).find((p) => `part:${p.id}` === key)?.label,
                'NODE_CONTEXT',
                '原生目录的路径根与当前卷不一致，请直接选择目标目录',
              );
              names.unshift([key, ...tail].join('/'));
            } else names.unshift(relativePath);
            id = 'root';
            break;
          }
          invariant(
            node?.kind === 'dir' &&
              !/[\/\\\0]/.test(node.name) &&
              node.name !== '..' &&
              node.name !== '.' &&
              names.length < 128,
            'NODE_CONTEXT',
            '无法从已浏览目录确定相对路径，请先浏览目标目录',
          );
          names.unshift(node.name);
          id = node.parentId ?? 'root';
        }
        if (id !== 'root') names.unshift(id);
        invariant(
          imageRelativePath.safeParse(request.path).success,
          'NODE_CONTEXT',
          '检材子路径无效',
        );
        context.treeTarget = { path: '/' + [...names, request.path].join('/') };
        break;
      }
      case 'indexes.lookupMeta':
        if (state.selectedVolume) {
          const volumes = checked(
            z.array(z.object({ volId: nativeSignedAddress, volumeKey: z.string() })),
            await send('indexes volumes list'),
          );
          const volume = volumes.find((v) => v.volId === request.query.volId);
          invariant(volume, 'NODE_CONTEXT', '索引卷 ID 不属于当前检材');
          this.assertNodeInView(state, volume.volumeKey);
        }
        break;
      case 'indexes.delete': {
        this.assertNodeInView(state, request.volumeKey);
        const jobs = checked(
          z.array(z.object({ id: z.string(), status: z.string() })),
          await send('tasks list', {}, { includeImage: false }),
        );
        invariant(
          !jobs.some(
            (job) =>
              job.id === `snapshot:${state.imageId}:${request.volumeKey}` &&
              ['running', 'queued', 'cancelling'].includes(job.status),
          ),
          'CASE_BUSY',
          '目标卷的原生索引正在构建，请等待任务结束后再删除',
        );
        const rows = checked(
          nativeVolumeSnapshots,
          await send('indexes list', {}, { includeImage: false }),
        );
        invariant(
          rows.some((r) => r.imageId === state.imageId && r.volumeKey === request.volumeKey),
          'INDEX_NOT_FOUND',
          '当前检材没有此卷索引，请刷新清单',
        );
        break;
      }
      case 'evidence.dockerStatus':
      case 'evidence.dockerBuild':
        invariant(
          request.rootId === 'root' || state.nodes.get(request.rootId)?.kind === 'dir',
          'NODE_CONTEXT',
          '请从当前会话选择 Docker 容器根',
        );
        this.assertNodeInView(state, request.rootId);
        break;
    }
    const result = await runInspectTools(request, send, context);
    if (operation === 'indexes.lookupMeta' && typeof result === 'string')
      this.assertNodeInView(state, result);
    if (operation === 'indexes.delete') {
      const rows = checked(
        nativeVolumeSnapshots,
        await send('indexes list', {}, { includeImage: false }),
      );
      invariant(
        !rows.some((r) => r.imageId === state.imageId && r.volumeKey === request.volumeKey),
        'INDEX_DELETE_VERIFY',
        '原生索引仍在清单中，请先确认没有索引任务正在发布',
      );
    }
    return result;
  }
  async browseTools(evidence: EvidenceRecord, request: BrowseToolsRequest) {
    const { state, assertCurrent } = await this.currentView(evidence);
    const roots = new Set(['root', ...partitions(state).map(({ id }) => `part:${id}`)]);
    const inView = (id: string) => this.assertNodeInView(state, id);
    const directory = (id: string) => {
      invariant(
        roots.has(id) || state.nodes.get(id)?.kind === 'dir' || state.locatedDirs.has(id),
        'NODE_CONTEXT',
        '请先在当前会话中选择目录或卷',
      );
      inView(id);
    };
    const send = async (command: string, args: Record<string, unknown>, timeout?: number) => {
      const raw = await this.request(evidence, state, command, args, timeout, true, {
        assertCurrent,
      });
      assertCurrent();
      return raw;
    };
    switch (request.operation) {
      case 'files.flatList':
      case 'files.extCounts':
        request = { ...request, parentId: request.parentId || state.selectedVolume || 'root' };
        directory(request.parentId);
        break;
      case 'files.childCounts':
      case 'files.emptyDirs':
        request.parentIds.forEach(directory);
        break;
      case 'files.lookup':
        invariant(
          roots.has(request.rootId) ||
            (/^(?:lvm:|host-docker:)/.test(request.rootId) &&
              state.nodes.get(request.rootId)?.kind === 'dir'),
          'NODE_CONTEXT',
          '请选择当前检材的卷或根目录',
        );
        inView(request.rootId);
        break;
      case 'files.identify':
      case 'files.strings':
        invariant(
          state.nodes.get(request.nodeId)?.kind === 'file',
          'NODE_CONTEXT',
          '请先选择当前会话中的普通文件',
        );
        inView(request.nodeId);
        break;
      case 'files.ancestors':
        invariant(
          state.nodes.has(request.nodeId) ||
            state.locatedDirs.has(request.nodeId) ||
            roots.has(request.nodeId),
          'NODE_CONTEXT',
          '请先选择当前会话中的节点',
        );
        inView(request.nodeId);
        invariant(state.caseReady, 'CASE_NOT_OPEN', '定位节点需要先打开原生案件并建立索引');
        break;
      case 'files.mactimeExport': {
        const nodeId = request.nodeId || state.selectedVolume || '';
        if (nodeId) directory(nodeId);
        request = { ...request, nodeId };
        break;
      }
    }

    const result = await runBrowseTools(send, request);
    if (request.operation === 'files.flatList') {
      const items = flatPage.parse(result).items;
      invariant(
        state.nodes.size +
          state.locatedDirs.size +
          items.filter(({ node }) => !state.nodes.has(node.id)).length <=
          100_000,
        'NODE_LIMIT',
        '当前会话节点缓存已达上限，请释放后重新浏览',
      );
      for (const { node } of items) {
        inView(node.id);
        if (!state.nodes.has(node.id)) state.nodes.set(node.id, checked(nodeSchema, node));
      }
    } else if (request.operation === 'files.lookup' || request.operation === 'files.ancestors') {
      const location = locateResult.parse(result);
      const dirs = location.frames.filter(({ kind, id }) => kind === 'dir' && id !== 'root');
      const target = location.fileId;
      let entry: z.infer<typeof nodeSchema> | undefined;
      let path: string | undefined;
      if (target && !state.nodes.has(target)) {
        inView(target);
        const raw = await send('files get', { nodeId: target });
        entry = checked(nodeSchema, raw);
        invariant(entry.id === target, 'ENGINE_SCHEMA', '定位节点与原生属性回执不符');
        path = checked(z.object({ path: z.string() }), raw).path;
      }
      const additions = new Set(
        dirs.map(({ id }) => id).filter((id) => !state.nodes.has(id) && !state.locatedDirs.has(id)),
      );
      if (entry) additions.add(entry.id);
      invariant(
        state.nodes.size + state.locatedDirs.size + additions.size <= 100_000,
        'NODE_LIMIT',
        '当前会话节点缓存已达上限，请释放后重新浏览',
      );
      for (const id of additions) {
        inView(id);
        if (entry?.id === id) {
          state.nodes.set(id, entry);
          if (path !== undefined) state.nodePaths.set(id, path);
        } else state.locatedDirs.add(id);
      }
    }
    assertCurrent();
    return result;
  }
  async pluginAnalysis(evidence: EvidenceRecord, action: PluginAnalysisRequest) {
    invariant(evidence.kind === 'native', 'NOT_NATIVE', '插件分析需要原生检材');
    const { state, assertCurrent } = await this.currentView(evidence);
    const requiresCase = needsPluginCase(action.operation);
    const writesCase = pluginCaseWrites.has(action.operation);
    if (requiresCase || (writesCase && state.caseReady)) {
      const runtime = await this.caseRuntime(evidence);
      assertCurrent();
      invariant(runtime.state !== 'error', 'CASE_IDENTITY', runtime.error ?? '无法核对原生案件');
      invariant(runtime.state === 'loaded', 'CASE_NOT_OPEN', '请先打开此检材的原生案件');
      if (writesCase) invariant(runtime.locked === false, 'CASE_LOCKED', '请先解锁原生案件');
    }
    const send: Parameters<typeof runPluginAnalysis>[0] = async (
      command,
      args = {},
      includeImage = true,
      flags,
    ) => {
      const raw = await this.request(evidence, state, command, args, undefined, includeImage, {
        ...flags,
        assertCurrent,
      });
      assertCurrent();
      return raw;
    };
    if (action.operation === 'plugins.taskCreate' && action.nodeId) {
      const target = await this.fileNode(evidence, state, action.nodeId, assertCurrent);
      action = { ...action, fileName: target.name };
    }
    const result = await runPluginAnalysis(send, action, this.dataRoot, state.imageId);
    assertCurrent();
    return result;
  }
  async filesystemForensics(evidence: EvidenceRecord, request: FilesystemForensicsRequest) {
    const view = await this.currentView(evidence);
    const { state, assertCurrent } = view;
    const operation = request.operation;
    const journal = operation === 'files.ext4Journal' || operation === 'files.ext4JournalBlocks';
    const volumes = journal && !request.path && !state.selectedVolume ? partitions(state) : [];
    if (journal && volumes.length > 1) throw new AppError('NODE_CONTEXT', '请先进入要读取日志的卷');
    const fallbackVolume = volumes.length === 1 ? `part:${volumes[0].id}` : undefined;
    const nodeId = request.path || state.selectedVolume || fallbackVolume || '';
    const stream =
      operation === 'files.streams' ||
      operation === 'files.streamPreview' ||
      operation === 'files.streamExport';
    if (stream) {
      invariant(
        state.nodes.get(nodeId)?.kind === 'file',
        'NODE_CONTEXT',
        '请先选择当前原生视图中的普通文件',
      );
      invariant(
        /^ntfs:(?:part:\d+|lvm:\d+:\d+):\d+$/.test(nodeId),
        'ADS_UNSUPPORTED',
        '命名数据流仅支持当前原生 NTFS 文件',
      );
    }
    const location = stream ? await this.context(evidence, nodeId, view) : undefined;
    if (!stream) {
      invariant(
        !nodeId ||
          state.nodes.get(nodeId)?.kind === 'dir' ||
          nodeId === state.selectedVolume ||
          nodeId === fallbackVolume,
        'NODE_CONTEXT',
        '请先选择当前原生视图中的目录或卷',
      );
    }
    let args: Record<string, unknown> = { nodeId };
    switch (operation) {
      case 'files.streamPreview':
        args = { ...args, streamName: request.streamName, maxBytes: request.maxBytes };
        break;
      case 'files.streamExport':
        args = { ...args, streamName: request.streamName, destination: request.destination };
        break;
      case 'files.dirStats':
        args.pathHint = this.displayPath(state, nodeId);
        break;
      case 'files.ext4JournalBlocks':
        args = {
          ...args,
          ...(request.cursor ? { cursor: request.cursor } : {}),
          pageSize: request.pageSize,
        };
        break;
    }
    const raw = await this.request(
      evidence,
      state,
      filesystemForensicsCommands[operation],
      args,
      operation === 'files.streamExport' ? 300_000 : undefined,
      true,
      { assertCurrent },
    );
    assertCurrent();
    switch (operation) {
      case 'files.streams':
        return readStreams(raw);
      case 'files.streamPreview':
        return readStreamPreview(raw, request.maxBytes, {
          basis: 'logical-only',
          evidenceId: evidence.id,
          nodeId,
          displayPath: location?.displayPath,
          streamName: request.streamName,
          limitation: '节点指向宿主文件；命名数据流仅作逻辑定位，不提供宿主物理偏移。',
        });
      case 'files.streamExport':
        return readStreamExportBytes(raw);
      case 'files.dirStats':
        return readDirStats(raw);
      case 'files.ext4Journal':
        return readExt4Journal(raw);
      case 'files.ext4JournalBlocks':
        return readExt4JournalBlocks(raw);
    }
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
    const view = await this.currentView(evidence);
    const { state, assertCurrent } = view;
    this.assertNodeInView(state, nodeId);
    const raw = await this.request(evidence, state, 'files get', { nodeId }, undefined, true, view);
    assertCurrent();
    const entry = checked(nodeSchema, raw);
    const location = checked(z.object({ path: z.string(), indexOnly: z.boolean() }), raw);
    invariant(entry.id === nodeId && entry.kind === 'file' && !location.indexOnly,
      'FILE_REFERENCE_UNAVAILABLE', '不是可确认的普通文件');
    const host = sourceView(state).kind === 'original' ? await this.bookmarkHostFile(evidence, nodeId) : undefined;
    assertCurrent();
    invariant(state.nodes.has(nodeId) || state.nodes.size < 100000,
      'NODE_LIMIT', '会话缓存已满，请重新打开检材');
    state.nodes.set(nodeId, entry);
    state.nodePaths.set(nodeId, location.path);
    const { node } = await this.context(evidence, nodeId, view);
    const part = /(?:^|:)part:(\d+)(?::|$)/.exec(nodeId)?.[1];
    return {
      node, displayPath: location.path,
      volumeLabel: partitions(state).find(({ id }) => String(id) === part)?.label ?? undefined,
      identity: JSON.stringify([entry.inode, host]),
    };
  }
  async fileMetadata(evidence: EvidenceRecord, nodeId: string) {
    const view = await this.currentView(evidence);
    const result = await this.context(evidence, nodeId, view);
    view.assertCurrent();
    return result.node;
  }
  async list(
    evidence: EvidenceRecord,
    nodeId: string,
    page: number,
    pageSize: number,
    cursor?: string | null,
  ): Promise<FilePage> {
    await this.state(evidence);
    const { state, assertCurrent } = await this.currentView(evidence);
    invariant(
      nodeId === '' || state.nodes.get(nodeId)?.kind === 'dir' || state.locatedDirs.has(nodeId),
      'NODE_CONTEXT',
      '请从检材根目录重新浏览，节点不属于当前会话',
    );
    const parent = nodeId || state.selectedVolume || '';
    const partId = /(?:^|:)part:(\d+)(?::|$)/.exec(parent)?.[1];
    const partition = partitions(state).find((p) => String(p.id) === partId);
    if (partition?.kind.toLowerCase() === 'bitlocker') {
      invariant(
        state.selectedVolume === `part:${partition.id}` &&
          state.bde?.get(partition.id)?.locked === false,
        'BITLOCKER_VIEW_REQUIRED',
        '请先选择并解锁该分区，再浏览文件',
      );
    }
    const raw = await this.request(
      evidence,
      state,
      'files list',
      {
        parentId: parent,
        pageSize,
        ...(cursor ? { cursor } : {}),
      },
      undefined,
      true,
      { assertCurrent },
    );
    assertCurrent();
    const result = checked(pageSchema, raw);
    invariant(
      state.nodes.size +
        state.locatedDirs.size +
        result.items.filter((node) => !state.nodes.has(node.id) && !state.locatedDirs.has(node.id))
          .length <=
        100_000,
      'NODE_LIMIT',
      '当前会话节点缓存已达上限，请释放后重新浏览',
    );
    const projected = result.items.map((node) => ({
      node,
      display: pageNodeDisplay(node, result.timestampDisplay),
    }));
    const items: FileRecord[] = projected.map(({ node, display }) => {
      state.locatedDirs.delete(node.id);
      state.nodes.set(node.id, node);
      if (display) this.nodeDisplays.set(node, display);
      return {
        name: node.name,
        path: node.id,
        kind: node.kind === 'dir' ? 'directory' : node.kind === 'unallocated' ? 'other' : node.kind,
        size: node.size,
        ...modifiedTime(node, display),
        readable: node.kind === 'dir' || node.kind === 'file',
        deleted: node.deleted,
        native: this.source(evidence, state, node.id),
        raw: node,
      };
    });
    return {
      items,
      ...(result.timestampDisplay ? { timestampDisplay: result.timestampDisplay } : {}),
      total: result.total ?? null,
      page,
      pageSize,
      path: nodeId,
      nextCursor: result.nextCursor,
      truncated: result.truncated,
      raw,
      engine: { descriptor: state.descriptor, opened: state.opened },
    };
  }
  async bcp(
    evidence: EvidenceRecord,
    request: Parameters<NonNullable<NativeEvidencePort['bcp']>>[1],
  ) {
    if (request.kind === 'rows' && !this.sessions.has(evidence.id))
      throw new AppError('BCP_EXPIRED', 'BCP所属会话已释放，请重新读取目录');
    const state = await this.state(evidence),
      generation = state.generation;
    this.readable(state);
    invariant(
      (await this.identity(evidence)) === state.identity,
      'SOURCE_CHANGED',
      'BCP登记源身份已变化，不读取旧游标或新来源',
    );
    return readBcp(
      evidence,
      state,
      request,
      (command, args) => this.request(evidence, state, command, args),
      () => this.sessions.get(evidence.id)?.generation === generation,
    );
  }
  async structuredPreview(
    evidence: EvidenceRecord,
    nodeId: string,
    request: StructuredPreviewRequest,
  ): Promise<StructuredPreviewResult> {
    const entry = this.sessions.get(evidence.id);
    invariant(entry, 'ENGINE_SESSION_CLOSED', '请先打开原生检材并重新选择文件');
    const generation = entry.generation;
    const state = await entry.ready;
    const { imageId, selectedVolume } = state;
    const assertCurrent = () => {
      invariant(
        this.sessions.get(evidence.id)?.generation === generation,
        'ENGINE_SESSION_CLOSED',
        '结构化预览所属会话已释放或刷新',
      );
      this.readable(state);
      invariant(
        state.imageId === imageId && state.selectedVolume === selectedVolume,
        'NODE_CONTEXT',
        '原生文件视图已切换，请重新选择文件',
      );
    };
    assertCurrent();
    await this.fileNode(evidence, state, nodeId);
    assertCurrent();
    const args =
      request.operation === 'files.zipMember'
        ? { imageId, nodeId, memberPath: request.memberPath, maxBytes: request.maxBytes }
        : { imageId, nodeId };
    const raw = await this.request(evidence, state, structuredCommands[request.operation], args);
    assertCurrent();
    return readStructuredResult(
      request,
      raw,
      this.source(evidence, state, nodeId),
      this.displayPath(state, nodeId),
    );
  }
  async csv(evidence: EvidenceRecord, nodeId: string, delimiter: string): Promise<CsvReadResult> {
    delimiter = csvDelimiterSchema.parse(delimiter);
    const state = await this.state(evidence);
    this.readable(state);
    const node = await this.fileNode(evidence, state, nodeId);
    const raw = await this.request(evidence, state, 'files csv get', { nodeId, delimiter });
    invariant(
      this.sessions.get(evidence.id)?.generation === state.generation,
      'ENGINE_SESSION_CLOSED',
      'CSV分析所属会话已释放',
    );
    const data = checked(csvTableSchema, raw);
    invariant(
      data.sniffed === (delimiter === 'auto') && (data.sniffed || data.delimiter === delimiter),
      'ENGINE_SCHEMA',
      'CSV实际分隔符与请求不一致',
    );
    const notes = [
      '固定引擎仅按UTF-8宽松解码；非法字节可能替换，未提供编码或引号错误详情。',
      '最多读取前16MiB并返回前50000行；总行数仅限读取窗口，末行可能不完整。',
      '表头保持普通数据行；分隔符自动嗅探是启发式，结果可手动重读核对。',
      '固定解析器可能丢弃文件末尾无换行的空引号字段；空结果不能证明源文件无内容。',
      '读取经原生文件视图；元数据身份不是内容哈希，未重建登记基线。',
    ];
    if (data.rows.some((r) => r.some((v) => v.includes('\uFFFD'))))
      notes.push('结果含替换字符；原生未区分原文字符与解码替换。');
    if (data.rows.some((r) => BigInt(r.length) !== BigInt(data.colCount)))
      notes.push('存在列数不齐的记录，空字段与缺列分别保留。');
    return {
      source: this.source(evidence, state, nodeId),
      node: structuredClone(node),
      readBasis: 'native-file-prefix',
      observedAt: new Date().toISOString(),
      requestedDelimiter: delimiter,
      data,
      notes,
    };
  }
  async realm(
    evidence: EvidenceRecord,
    nodeId: string,
    options: RealmReadOptions,
  ): Promise<RealmReadResult> {
    const state = await this.state(evidence);
    this.readable(state);
    const node = await this.fileNode(evidence, state, nodeId);
    const args: Record<string, unknown> = { nodeId };
    if (options.kind === 'rows') {
      invariant(options.tableNumber !== undefined, 'REALM_TABLE', '请选择 Realm 表');
      Object.assign(args, {
        tableNumber: BigInt(options.tableNumber),
        offset: BigInt(options.offset ?? '0'),
        limit: options.pageSize ?? 50,
      });
    }
    const raw = await this.request(
      evidence,
      state,
      options.kind === 'schema' ? 'files realm get' : 'files realm rows list',
      args,
    );
    invariant(
      this.sessions.get(evidence.id)?.generation === state.generation,
      'ENGINE_SESSION_CLOSED',
      'Realm 分析所属会话已释放',
    );
    const source = this.source(evidence, state, nodeId);
    if (options.kind === 'schema')
      return {
        kind: 'schema',
        readBasis: 'native-cached-bytes',
        source,
        data: checked(realmDigestSchema, raw),
      };
    const data = checked(realmRowsSchema, raw),
      requestedOffset = options.offset ?? '0',
      effective =
        BigInt(requestedOffset) < BigInt(data.total) ? BigInt(requestedOffset) : BigInt(data.total);
    invariant(
      data.returned === data.rows.length &&
        data.returned <= (options.pageSize ?? 50) &&
        BigInt(data.offset) === effective &&
        data.rows.every(
          (row, i) =>
            row.cells.length === data.columns.length && BigInt(row.index) === effective + BigInt(i),
        ),
      'ENGINE_SCHEMA',
      'Realm 分页的行号、列数或返回条数不一致',
    );
    const ref = databaseSource(source, this.displayPath(state, nodeId), node.name);
    return {
      kind: 'rows',
      readBasis: 'native-cached-bytes',
      source,
      requestedOffset,
      data: {
        ...data,
        rows: data.rows.map((row) => ({
          ...row,
          sourceRef: realmRowSource(ref, options.tableNumber!, row.index),
        })),
      },
    };
  }
  async sqlite(
    evidence: EvidenceRecord,
    nodeId: string,
    options: SqliteReadOptions,
  ): Promise<SqliteReadResult> {
    const state = await this.state(evidence);
    this.readable(state);
    const node = await this.fileNode(evidence, state, nodeId);
    const args: Record<string, unknown> = {
      nodeId,
      parentId: node.parentId ?? undefined,
      key: options.key,
    };
    if (options.kind === 'rows') {
      invariant(!!options.table, 'SQLITE_TABLE', '请选择表');
      Object.assign(args, {
        table: options.table,
        offset: BigInt(options.offset ?? '0'),
        limit: options.pageSize ?? 50,
        orderBy: options.orderBy,
        descending: options.descending ?? false,
      });
    }
    const raw = await this.request(
      evidence,
      state,
      options.kind === 'schema'
        ? 'files sqlite get'
        : options.kind === 'recovery'
          ? 'files sqlite deleted-records list'
          : 'files sqlite rows list',
      args,
    ).catch((error: unknown) => {
      if (error instanceof AppError) throw new NativeSqliteError(error, options, node.size);
      throw error;
    });
    invariant(
      this.sessions.get(evidence.id)?.generation === state.generation,
      'ENGINE_SESSION_CLOSED',
      'SQLite 分析所属会话已释放',
    );
    const source = this.source(evidence, state, nodeId);
    const ref = databaseSource(source, this.displayPath(state, nodeId), node.name);
    if (options.kind === 'recovery') {
      const data = checked(sqliteRecoverySchema, raw);
      return {
        kind: 'recovery',
        readBasis: 'native-recovery-read',
        source,
        data: {
          ...data,
          records: data.records.map((row) => ({
            ...row,
            sourceRef: sqliteRecoverySource(ref, row),
          })),
        },
      };
    }
    if (options.kind === 'schema')
      return {
        kind: 'schema',
        source,
        readBasis: 'native-cached-import',
        data: checked(sqliteDigestSchema, raw),
      };
    const data = checked(sqliteRowsSchema, raw);
    invariant(
      !options.orderBy || data.columns.some((c) => c.name === options.orderBy),
      'SQLITE_SORT_COLUMN',
      '排序列不属于所选表；原生结果未使用所请求的排序列',
    );
    invariant(
      data.rows.length === data.returned &&
        data.rows.every((row) => row.length === data.columns.length) &&
        data.returned <= (options.pageSize ?? 50) &&
        BigInt(data.offset) === BigInt(options.offset ?? '0'),
      'ENGINE_SCHEMA',
      'SQLite 分页返回的偏移或条数不一致',
    );
    return {
      kind: 'rows',
      source,
      readBasis: 'native-cached-import',
      data,
      rowSources: sqliteRowSources(ref, options.table!, data.offset, data.rows.length),
    };
  }
  async preview(
    evidence: EvidenceRecord,
    nodeId: string,
    offset: string,
    length: number,
    view?: Awaited<ReturnType<NativeEvidenceAdapter['currentView']>>,
  ): Promise<Preview> {
    if (!view) {
      await this.state(evidence);
      view = await this.currentView(evidence);
    }
    const { state, assertCurrent } = view;
    assertCurrent();
    const known = state.nodes.get(nodeId);
    invariant(known?.kind === 'file', 'NODE_CONTEXT', '请先在当前会话目录中选择普通文件');
    this.assertNodeInView(state, nodeId);
    const node = this.refreshedFolderNodes.has(known)
      ? await this.fileNode(evidence, state, nodeId, assertCurrent)
      : known;
    invariant(BigInt(offset) <= 18446744073709551615n, 'OFFSET_RANGE', '偏移超过原生 u64 范围');
    const raw = await this.request(
      evidence,
      state,
      'files read',
      {
        nodeId,
        offset: BigInt(offset),
        length,
      },
      undefined,
      true,
      { assertCurrent },
    );
    assertCurrent();
    const bytes = checked(
      z
        .object({
          encoding: z.literal('hex'),
          data: z
            .string()
            .regex(/^(?:[0-9a-fA-F]{2})*$/)
            .max(length * 2),
        })
        .passthrough(),
      raw,
    );
    const buffer = Buffer.from(bytes.data, 'hex');
    const expected =
      BigInt(node.size) > BigInt(offset)
        ? Number(
            BigInt(node.size) - BigInt(offset) < BigInt(length)
              ? BigInt(node.size) - BigInt(offset)
              : BigInt(length),
          )
        : 0;
    invariant(
      buffer.length === expected,
      'SHORT_READ',
      '原生文件范围读取不完整；请重新枚举以核查源变化',
    );
    return {
      path: nodeId,
      size: node.size,
      offset,
      bytesRead: buffer.length,
      hex: bytes.data.toLowerCase(),
      text: buffer.toString('utf8'),
      binary: buffer.includes(0),
      truncated: BigInt(offset) + BigInt(buffer.length) < BigInt(node.size),
      native: this.source(evidence, state, nodeId),
      raw,
    };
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
    const state = await this.state(evidence);
    invariant(
      !state.activeDerived,
      'DERIVED_VIEW_READ_ONLY',
      '派生视图支持直接浏览、读取及导出；索引搜索请切回原始检材',
    );
    invariant(
      this.sessions.get(evidence.id)?.generation === state.generation,
      'ENGINE_SESSION_CLOSED',
      '会话正在释放',
    );
    invariant(!this.jobs.has(evidence.id), 'FILE_TASK_BUSY', '此检材已有长任务');
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    const done = (async () => {
      if (hasBitlocker(state)) {
        invariant(
          state.selectedVolume && (!run.volumeKey || run.volumeKey === state.selectedVolume),
          'PARTITION_REQUIRED',
          '请先选择搜索分区',
        );
        const selected = partitions(state).find((p) => `part:${p.id}` === state.selectedVolume)!;
        if (selected.kind.toLowerCase() === 'bitlocker') {
          await bitlockerStatus(state);
          invariant(
            state.bde?.get(selected.id)?.locked === false,
            'BITLOCKER_VIEW_REQUIRED',
            '请先解锁当前分区',
          );
        }
        run = { ...run, volumeKey: state.selectedVolume };
      }
      run = { ...run, view: partitionView(state, evidence.id) ?? sourceView(state) };
      publish(run);
      invariant(
        (await this.identity(evidence)) === state.identity,
        'SOURCE_CHANGED',
        '检材源已变化',
      );
      const result = await this.searchAdapter.run(
        evidence,
        run,
        state,
        controller.signal,
        progress,
        async () => {
          state.refreshing = true;
          state.viewEpoch = (state.viewEpoch ?? 0) + 1;
          await this.mountSessions.get(state.session)?.close();
          this.mountSessions.delete(state.session);
          await state.session.request('images close', { imageId: state.imageId });
          for (const [id, node] of state.nodes) {
            if (id.startsWith('folder:')) this.refreshedFolderNodes.add(node);
            else state.nodes.delete(id);
          }
          for (const id of state.locatedDirs)
            if (!id.startsWith('folder:')) state.locatedDirs.delete(id);
          state.nodePaths.clear();
          const opened = checked(
            z.object({ id: z.string() }).passthrough(),
            await state.session.request('searches sources open', {
              path: evidence.sourcePath,
              expectedIdentity: {
                path: evidence.sourceFingerprint!.path,
                device: evidence.sourceFingerprint!.device,
                fileId: evidence.sourceFingerprint!.fileId,
              },
            }),
          );
          const expected = evidence.sourceFingerprint!;
          const actual = checked(openedIdentitySchema, opened.sourceIdentity);
          invariant(
            sourcePathKey(actual.path) === sourcePathKey(expected.path) &&
              actual.device === expected.device &&
              actual.fileId === expected.fileId,
            'SOURCE_CHANGED',
            '搜索重新打开的目录与登记身份不符',
          );
          state.imageId = opened.id;
          state.rootImageId = opened.id;
          state.rootOpened = opened;
          state.opened = opened;
          state.refreshing = false;
        },
        publish,
      );
      invariant(
        (await this.identity(evidence)) === state.identity,
        'SOURCE_CHANGED',
        '搜索期间源检材变化',
      );
      return result;
    })();
    const job = { generation: state.generation, controller, done };
    this.jobs.set(evidence.id, job);
    let failed = false;
    try {
      return await done;
    } catch (error) {
      failed =
        state.refreshing ||
        !(error instanceof AppError) ||
        error.code.startsWith('ENGINE_') ||
        error.code === 'SOURCE_CHANGED';
      throw error;
    } finally {
      signal.removeEventListener('abort', abort);
      if (this.jobs.get(evidence.id) === job) this.jobs.delete(evidence.id);
      if (failed) await this.releaseGeneration(evidence.id, state.generation);
    }
  }
  async searchPage(
    evidence: EvidenceRecord,
    run: SearchRun,
    cursor: string | null,
    size: number,
  ): Promise<SearchPage> {
    if (run.mode === 'content') {
      const entry = this.sessions.get(evidence.id);
      const job = this.jobs.get(evidence.id);
      invariant(
        !job || job.generation === entry?.generation,
        'ENGINE_SESSION_CLOSED',
        '会话正在收束搜索，请稍后查看历史',
      );
      const live = entry ? await entry.ready : undefined;
      return this.searchAdapter.page(
        evidence,
        run,
        cursor,
        size,
        live?.caseReady ? live : undefined,
      );
    }
    await this.state(evidence);
    const { state, assertCurrent } = await this.currentView(evidence);
    this.requireView(state, run);
    invariant((await this.identity(evidence)) === state.identity, 'SOURCE_CHANGED', '检材源已变化');
    assertCurrent();
    const page = await this.searchAdapter.page(evidence, run, cursor, size, state);
    assertCurrent();
    return page;
  }
  locateSearch(evidence: EvidenceRecord, run: SearchRun, id: string) {
    return this.locateSearchRecord(evidence, run, id, false);
  }
  async locateInvestigationSearch(evidence: EvidenceRecord, run: SearchRun, id: string) {
    // EX03 has an independently saved source digest. Reuse only the same index,
    // not a newly built index or an unrestricted rerun of the old query.
    if (run.mode === 'name' && !(await this.state(evidence)).caseReady) await this.openCase(evidence);
    return this.locateSearchRecord(evidence, run, id, true);
  }
  private async locateSearchRecord(
    evidence: EvidenceRecord,
    run: SearchRun,
    id: string,
    retainedReference: boolean,
  ): Promise<SearchLocation> {
    await this.state(evidence);
    const view = await this.currentView(evidence);
    const { state, assertCurrent } = view;
    this.requireView(state, run);
    invariant(
      !this.jobs.has(evidence.id) || this.jobs.get(evidence.id)?.generation === state.generation,
      'ENGINE_SESSION_CLOSED',
      '旧搜索正在收束，请稍后定位',
    );
    const hit = await this.searchAdapter.find(evidence, run, id, state, retainedReference);
    assertCurrent();
    this.assertNodeInView(state, hit.nodeId);
    const info = await this.request(
      evidence,
      state,
      'files get',
      { nodeId: hit.nodeId },
      undefined,
      true,
      { assertCurrent },
    );
    assertCurrent();
    const raw = { node: checked(nodeSchema, info) };
    const location = checked(z.object({ path: z.string() }).passthrough(), info);
    invariant(
      raw.node.kind === 'file' && raw.node.id === hit.nodeId && raw.node.size === hit.size,
      'HIT_CHANGED',
      '命中文件元数据已变化，请重新搜索',
    );
    state.nodes.set(raw.node.id, raw.node);
    state.nodePaths.set(raw.node.id, location.path);
    const offset = BigInt(hit.offset);
    const start = offset > 64n ? offset - 64n : 0n;
    const window = BigInt(hit.length) + 128n;
    const length = Number(window > 65536n ? 65536n : window < 512n ? 512n : window);
    const preview = await this.preview(evidence, hit.nodeId, start.toString(), length, view);
    if (run.mode === 'content') {
      const expected = Buffer.from(run.query, run.encoding === 'UTF-16LE' ? 'utf16le' : 'utf8');
      const actual = Buffer.from(preview.hex, 'hex').subarray(
        Number(offset - start),
        Number(offset - start) + expected.length,
      );
      invariant(
        hit.length === String(expected.length) && actual.equals(expected),
        'HIT_CHANGED',
        '当前字节与历史命中不符，请重新搜索',
      );
    }
    const context = await this.context(evidence, hit.nodeId, view);
    assertCurrent();
    return {
      volumeKey: hit.volumeKey,
      node: context.node,
      displayPath: location.path,
      preview,
      matchOffset: hit.offset,
      matchLength: hit.length,
      ...(run.mode === 'content' ? { encoding: run.encoding } : {}),
    };
  }
  async hashLogical(
    evidence: EvidenceRecord,
    signal: AbortSignal,
    progress: FileProgress,
  ): ReturnType<NativeEvidencePort['hashLogical']> {
    invariant(
      evidence.sourceFingerprint?.kind === 'file',
      'HASH_SCOPE',
      '逻辑磁盘哈希仅用于 RAW／VHDX 普通文件',
    );
    const state = await this.state(evidence);
    const root = checked(
      z.object({ sourceFormat: z.string(), sizeBytes: u64 }).passthrough(),
      state.rootOpened,
    );
    invariant(
      ['raw', 'vhdx'].includes(root.sourceFormat.toLowerCase()),
      'HASH_SCOPE',
      '本轮逻辑磁盘哈希仅接入 RAW／无父链 VHDX',
    );
    invariant(
      root.sourceFormat.toLowerCase() !== 'raw' ||
        root.sizeBytes === evidence.sourceFingerprint.size,
      'HASH_SCOPE',
      '本轮逻辑磁盘哈希不接入分段 RAW 集',
    );
    invariant(
      this.sessions.get(evidence.id)?.generation === state.generation,
      'ENGINE_SESSION_CLOSED',
      '会话正在释放',
    );
    invariant(!this.jobs.has(evidence.id), 'FILE_TASK_BUSY', '此检材已有原生文件或磁盘任务');
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    const job = {
      generation: state.generation,
      controller,
      done: this.runLogicalHash(
        evidence,
        state.baseContext ? { ...state, session: state.baseContext.session } : state,
        root.sizeBytes,
        controller.signal,
        progress,
      ),
    };
    this.jobs.set(evidence.id, job);
    let failed = false;
    try {
      return await job.done;
    } catch (error) {
      failed =
        !(error instanceof AppError) ||
        error.code === 'SOURCE_CHANGED' ||
        error.code.startsWith('ENGINE_') ||
        error.code === 'INCOMPLETE_RESULT';
      throw error;
    } finally {
      signal.removeEventListener('abort', abort);
      if (this.jobs.get(evidence.id) === job) this.jobs.delete(evidence.id);
      if (failed) await this.releaseGeneration(evidence.id, state.generation);
    }
  }
  private async runLogicalHash(
    evidence: EvidenceRecord,
    state: SessionState,
    total: string,
    signal: AbortSignal,
    progress: FileProgress,
  ) {
    invariant((await this.identity(evidence)) === state.identity, 'SOURCE_CHANGED', '检材源已变化');
    invariant(!signal.aborted, 'TASK_CANCELLED', '逻辑磁盘哈希已取消');
    const taskId = randomUUID();
    const created = checked(
      z.object({ taskId: z.string(), logicalBytes: u64 }),
      await state.session.request('images hash-jobs create', {
        imageId: state.rootImageId,
        taskId,
      }),
    );
    invariant(
      created.taskId === taskId && created.logicalBytes === total,
      'INCOMPLETE_RESULT',
      '原生逻辑磁盘大小与原始会话不符',
    );
    const schema = z
      .object({
        status: z.string(),
        error: z.string().nullable().optional(),
        progress: z.object({ done: u64, total: u64.nullable() }).nullable().optional(),
        view: z
          .object({
            imageHashResult: z.unknown().optional(),
            imageHashError: z
              .object({ code: z.string(), message: z.string() })
              .passthrough()
              .optional(),
            imageHashFaults: z.unknown().optional(),
          })
          .passthrough(),
      })
      .passthrough();
    let sent = false;
    for (;;) {
      if (signal.aborted && !sent) {
        await state.session.request('tasks cancel', { taskId });
        sent = true;
      }
      const snapshot = checked(schema, await state.session.request('tasks get', { taskId }));
      if (snapshot.progress)
        progress(snapshot.progress.done, snapshot.progress.total ?? total, '读取整个原始逻辑磁盘');
      const engine = {
        command: 'images hash-jobs create',
        readFaultPolicy: 'strict',
        hashView: 'original-logical-disk',
        descriptor: state.descriptor,
        opened: state.rootOpened,
        imageId: state.rootImageId,
        taskId,
        nativeError: snapshot.view.imageHashError,
      };
      if (snapshot.status === 'success') {
        const result = checked(
          z.object({
            sha256: z.string().regex(/^[a-f0-9]{64}$/),
            bytes: u64,
            readFaults: z.object({
              read_faults_detected: z.boolean(),
              synthetic_bytes: u64,
              bad_regions: z.array(z.object({ offset: u64, len: u64 })),
            }),
          }),
          snapshot.view.imageHashResult,
        );
        invariant(
          result.bytes === total &&
            !result.readFaults.read_faults_detected &&
            result.readFaults.synthetic_bytes === '0' &&
            result.readFaults.bad_regions.length === 0,
          'INCOMPLETE_RESULT',
          '逻辑磁盘哈希未覆盖完整无故障字节流',
        );
        invariant(
          (await this.identity(evidence)) === state.identity,
          'SOURCE_CHANGED',
          '计算期间源检材发生变化',
        );
        return { ...result, total, engine };
      }
      if (['cancel', 'failed', 'offline'].includes(snapshot.status)) {
        // Source identity remains authoritative even when the native task reports a generic I/O failure.
        invariant(
          (await this.identity(evidence)) === state.identity,
          'SOURCE_CHANGED',
          '计算期间源检材发生变化',
        );
        const native = snapshot.view.imageHashError;
        const code =
          snapshot.status === 'cancel' || native?.code === 'cancelled'
            ? 'TASK_CANCELLED'
            : native?.code === 'sourceChanged'
              ? 'SOURCE_CHANGED'
              : native?.code === 'corruptData'
                ? 'INCOMPLETE_RESULT'
                : snapshot.status === 'offline'
                  ? 'ENGINE_TASK_FAILED'
                  : 'NATIVE_HASH_FAILED';
        throw new EvidenceHashError(
          code,
          native?.message ?? snapshot.error ?? '原生逻辑磁盘哈希失败',
          snapshot.view.imageHashFaults,
          engine,
        );
      }
      invariant(
        ['queued', 'running'].includes(snapshot.status),
        'ENGINE_SCHEMA',
        '未知逻辑磁盘任务状态',
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 200));
    }
  }
  private async fileJob(
    evidence: EvidenceRecord,
    nodeId: string,
    destination: string | undefined,
    signal: AbortSignal,
    progress: FileProgress,
    expectedParent?: OutputParent,
  ): Promise<NativeFileResult> {
    const state = await this.state(evidence);
    await this.assertDerivedSources(state);
    const node = await this.fileNode(evidence, state, nodeId);
    invariant(
      this.sessions.get(evidence.id)?.generation === state.generation,
      'ENGINE_SESSION_CLOSED',
      '会话正在释放',
    );
    invariant(
      !this.jobs.has(evidence.id),
      'FILE_TASK_BUSY',
      '此检材已有文件任务，请完成或取消后再操作',
    );
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    const job = {
      generation: state.generation,
      controller,
      done: this.runFileJob(
        evidence,
        state,
        nodeId,
        node,
        destination,
        controller.signal,
        progress,
        expectedParent,
      ),
    };
    this.jobs.set(evidence.id, job);
    let failed = false;
    try {
      return await job.done;
    } catch (error) {
      failed =
        !(error instanceof AppError) ||
        error.code.startsWith('ENGINE_') ||
        error.code === 'SOURCE_CHANGED' ||
        error.code === 'INCOMPLETE_RESULT';
      throw error;
    } finally {
      signal.removeEventListener('abort', abort);
      if (this.jobs.get(evidence.id) === job) this.jobs.delete(evidence.id);
      if (failed) await this.releaseGeneration(evidence.id, state.generation);
    }
  }
  private async runFileJob(
    evidence: EvidenceRecord,
    state: SessionState,
    nodeId: string,
    node: z.infer<typeof nodeSchema>,
    destination: string | undefined,
    signal: AbortSignal,
    progress: FileProgress,
    expectedParent?: OutputParent,
  ): Promise<NativeFileResult> {
    invariant((await this.identity(evidence)) === state.identity, 'SOURCE_CHANGED', '检材源已变化');
    if (signal.aborted) throw new AppError('TASK_CANCELLED', '任务已取消');
    const taskId = randomUUID();
    // The native atomic publisher uses Win32 move semantics, which require an
    // extended-length path beyond MAX_PATH even when ordinary file opens work.
    const cliDestination =
      destination && process.platform === 'win32' && destination.length >= 260
        ? win32.toNamespacedPath(destination)
        : destination;
    await state.session.request('files jobs create', {
      taskId,
      imageId: state.imageId,
      nodeId,
      expectedSize: node.size,
      mode: destination ? 'export' : 'hash',
      ...(cliDestination ? { destination: cliDestination, expectedParent } : {}),
    });
    let cancellationSent = false;
    const snapshotSchema = z
      .object({
        status: z.string(),
        error: z.string().nullable().optional(),
        progress: z.object({ done: u64, total: u64.nullable() }).nullable().optional(),
        view: z
          .object({ fileStage: z.string().optional(), fileResult: z.unknown().optional() })
          .passthrough(),
      })
      .passthrough();
    for (;;) {
      if (signal.aborted && !cancellationSent) {
        await state.session.request('tasks cancel', { taskId });
        cancellationSent = true;
      }
      const snapshot = checked(
        snapshotSchema,
        await state.session.request('tasks get', { taskId }),
      );
      if (snapshot.progress)
        progress(
          snapshot.progress.done,
          snapshot.progress.total ?? node.size,
          snapshot.view.fileStage,
        );
      if (snapshot.status === 'success') {
        const result = checked(
          z.object({
            sha256: z.string().regex(/^[0-9a-f]{64}$/),
            bytes: u64,
            outputVerified: z.boolean(),
            destination: z.string().optional(),
            readFaults: z.unknown(),
          }),
          snapshot.view.fileResult,
        );
        invariant(
          result.bytes === node.size &&
            (!destination || (result.outputVerified && result.destination === cliDestination)),
          'INCOMPLETE_RESULT',
          '文件任务结果不完整',
        );
        try {
          await this.assertDerivedSources(state);
          invariant(
            (await this.identity(evidence)) === state.identity,
            'SOURCE_CHANGED',
            '任务期间源检材发生变化',
          );
        } catch (error) {
          if (result.destination)
            throw new AppError(
              'SOURCE_CHANGED',
              `目标文件已生成：${destination}；源检材发生变化，未记录完整成功`,
            );
          throw error;
        }
        return {
          ...result,
          ...(destination ? { destination } : {}),
          displayPath: this.displayPath(state, nodeId),
          source: this.source(evidence, state, nodeId),
          node: {
            name: node.name,
            path: nodeId,
            kind: 'file',
            size: node.size,
            ...modifiedTime(node, this.nodeDisplays.get(node) ?? node.timestampDisplay),
            deleted: node.deleted,
            readable: true,
            native: this.source(evidence, state, nodeId),
            raw: node,
          },
          engine: { descriptor: state.descriptor, opened: state.opened },
        };
      }
      if (snapshot.status === 'cancel') throw new AppError('TASK_CANCELLED', '任务已取消');
      if (snapshot.status === 'failed' || snapshot.status === 'offline')
        throw new AppError('FILE_TASK_FAILED', snapshot.error ?? '原生任务失败或中断');
      invariant(
        snapshot.status === 'queued' || snapshot.status === 'running',
        'ENGINE_SCHEMA',
        '未知文件任务状态',
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 200));
    }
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
          const sessions = new Set([
            state.session,
            state.baseContext?.session,
            ...[...(state.derived?.values() ?? [])].map((bundle) => bundle.session),
          ]);
          const outcomes = await Promise.allSettled(
            [...sessions].map((session) => session && this.closeSession(session)),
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
