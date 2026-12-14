import type {
  TaskRecord,
  PersistedTaskKind,
  PersistedTaskRun,
  CollectionJob,
  BundleRecord,
  EvidenceHashRecord,
  BatchProgress,
  BatchResult,
  FileOperationRecord,
  FileProgress,
  SearchRun,
  EvidenceRecord,
  IosUnlockState,
  BitlockerState,
} from '@contracts';
import type { TaskJournalPort } from '@domain/ports';
import { AppError, errorMessage } from '@domain/errors';
function terminalOutcome(state: string, success: string): TaskRecord['state'] {
  if (state === success) return 'succeeded';
  if (state === 'partial' || state === 'interrupted' || state === 'failed' || state === 'cancelled')
    return state;
  return 'unknown';
}

export type DiskAdmission = (signal: AbortSignal) => Promise<() => void>;

export class TaskService {
  private readonly records = new Map<string, TaskRecord>();
  private readonly settledOrder = new Set<string>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly running = new Set<Promise<void>>();
  constructor(
    private readonly id: () => string,
    private readonly now: () => string,
    recovered: TaskRecord[] = [],
    private readonly maxSettled = 200,
    private readonly journal?: { port: TaskJournalPort; ownerPid: number },
    private readonly changed?: () => void,
  ) {
    for (const task of recovered) this.records.set(task.id, task);
    this.pruneSettled();
  }
  private snapshot(task: TaskRecord, kind: PersistedTaskKind, ownerPid: number): PersistedTaskRun {
    if (!task.caseId) throw new AppError('TASK_JOURNAL_CASE', '持久任务必须归属案件');
    const {
      id,
      caseId,
      evidenceId,
      title,
      state,
      startedAt,
      finishedAt,
      progress,
      total,
      stage,
      error,
      errorCode,
    } = task;
    return {
      id,
      kind,
      caseId,
      evidenceId,
      title,
      ownerPid,
      state,
      startedAt,
      finishedAt,
      progress,
      total,
      stage,
      resumable: false,
      summary: task.batch?.manifest ?? task.result,
      error,
      errorCode,
    };
  }

  private admit(task: TaskRecord, kind?: PersistedTaskKind): void {
    if (kind && this.journal)
      this.journal.port.begin(this.snapshot(task, kind, this.journal.ownerPid));
  }

  private settle(task: TaskRecord, kind?: PersistedTaskKind): void {
    task.finishedAt = this.now();
    if (kind && this.journal) {
      try {
        this.journal.port.finish(this.snapshot(task, kind, this.journal.ownerPid));
      } catch (error) {
        const prior = task.error ? `；原任务错误：${task.error}` : '';
        task.state = 'failed';
        task.errorCode = 'TASK_JOURNAL_WRITE';
        task.error = `任务终态未能持久保存，输出可能已写入：${errorMessage(error)}${prior}`;
        task.result = undefined;
      }
    }
    this.controllers.delete(task.id);
    this.pruneSettled();
  }
  private isActive(state: TaskRecord['state']): boolean {
    return state === 'queued' || state === 'running' || state === 'cancelling';
  }
  /** Keep all running/cancelling tasks while capping settled history in completion order. */
  private pruneSettled(): void {
    for (const [id, task] of this.records) {
      if (!this.controllers.has(id) && !this.isActive(task.state)) this.settledOrder.add(id);
    }
    for (const id of this.settledOrder) {
      if (this.settledOrder.size <= this.maxSettled) break;
      this.settledOrder.delete(id);
      this.records.delete(id);
    }
  }
  get(id: string): TaskRecord | null {
    const task = this.records.get(id);
    return task ? { ...task } : null;
  }
  private readonly completions = new Map<string, Promise<void>>();
  completion(id: string): Promise<void> {
    return this.completions.get(id) ?? Promise.resolve();
  }
  private track(id: string, promise: Promise<void>) {
    this.changed?.();
    this.running.add(promise);
    this.completions.set(id, promise);
    void promise.then(
      () => {
        this.completions.delete(id);
        this.changed?.();
      },
      () => {
        this.completions.delete(id);
        this.changed?.();
      },
    );
  }
  async cancelCase(caseId: string, except?: string) {
    const ids: string[] = [];
    for (const t of this.records.values()) {
      if (t.caseId === caseId && t.id !== except && this.controllers.has(t.id)) ids.push(t.id);
    }
    // Closing a case must drain fixed-CLI tasks that cannot acknowledge
    // cancellation before the owning native session is released.
    for (const id of ids) if (this.records.get(id)?.cancellable !== false) this.cancel(id);
    await Promise.all(ids.map((id) => this.completion(id)));
  }
  /** A slot belongs to the runner until it actually stops, including late cancellation. */
  private async enterDisk(task: TaskRecord, signal: AbortSignal, acquire: DiskAdmission) {
    signal.throwIfAborted();
    const runningCancellable = task.cancellable;
    task.cancellable = true;
    task.state = 'queued';
    this.changed?.();
    const release = await acquire(signal);
    if (signal.aborted) {
      release();
      signal.throwIfAborted();
    }
    task.cancellable = runningCancellable;
    task.state = 'running';
    this.changed?.();
    return release;
  }

  // Memory analysis discovers its source set inside the adapter (VMK needs two disks).
  diskForSignal(signal: AbortSignal, acquire: DiskAdmission, direct: DiskAdmission) {
    for (const [id, controller] of this.controllers) {
      if (controller.signal === signal)
        return this.enterDisk(this.records.get(id)!, signal, acquire);
    }
    return direct(signal);
  }
  private readonly batchDone = new Map<string, Promise<void>>();
  startCollection(
    job: CollectionJob,
    run: (signal: AbortSignal, publish: (j: CollectionJob) => void) => Promise<CollectionJob>,
  ): TaskRecord {
    const task: TaskRecord = {
      id: job.id,
      collection: true,
      caseId: job.caseId,
      title: '本机现场采集',
      state: 'running',
      startedAt: job.startedAt,
      progress: '0',
    };
    const controller = new AbortController();
    this.records.set(task.id, task);
    this.controllers.set(task.id, controller);
    const promise = (async () => {
      try {
        const result = await run(controller.signal, (j) => {
          task.stage = j.stage ?? j.state;
          task.progress = String(j.completedStages.length);
          if (j.worker && j.state === 'importing') task.cancellable = false;
        });
        task.sourceState = result.state;
        task.state = terminalOutcome(result.state, 'succeeded');
        task.result = result.reportId ? '报告已保留；覆盖以原报告为准' : undefined;
        task.error = result.issues.join('；') || undefined;
      } catch (e) {
        task.state = 'failed';
        task.error = errorMessage(e);
      } finally {
        task.finishedAt = this.now();
        this.controllers.delete(task.id);
        this.pruneSettled();
      }
    })();
    this.track(task.id, promise);
    void promise.finally(() => this.running.delete(promise));
    return { ...task };
  }
  startBundle(
    id: string,
    caseId: string,
    run: (
      signal: AbortSignal,
      publish: (done: string, total: string, stage?: string) => void,
    ) => Promise<BundleRecord>,
  ): TaskRecord {
    const task: TaskRecord = {
      id,
      bundleId: id,
      caseId,
      title: '附件包导入与核验',
      state: 'running',
      startedAt: this.now(),
      progress: '0',
      progressUnit: 'entries',
    };
    const controller = new AbortController();
    this.records.set(id, task);
    this.controllers.set(id, controller);
    const promise = (async () => {
      try {
        const result = await run(controller.signal, (done, total, stage) => {
          task.progress = done;
          task.total = total;
          task.stage = stage;
        });
        task.sourceState = result.state;
        task.state = terminalOutcome(result.state, 'complete');
        task.result =
          result.state === 'complete'
            ? '清单与附件核验通过；采集覆盖以原报告为准'
            : result.reportId
              ? '已保留报告；附件部分成功或完整性未知'
              : '附件包未完成';
        if (task.state !== 'succeeded')
          task.error = result.issues.join('；') || '附件存在未通过项或导出警告';
      } catch (error) {
        task.state = 'failed';
        task.error = errorMessage(error);
      } finally {
        task.finishedAt = this.now();
        this.controllers.delete(id);
        this.pruneSettled();
      }
    })();
    this.track(task.id, promise);
    void promise.finally(() => this.running.delete(promise));
    return { ...task };
  }
  assertEvidenceIdle(evidenceId: string) {
    for (const t of this.records.values()) {
      if (t.evidenceId === evidenceId && this.isActive(t.state))
        throw new AppError('FILE_TASK_BUSY', '此检材已有长任务，请完成或取消后再操作');
    }
  }
  stopBatch(evidenceId: string): Promise<void> | undefined {
    const active: TaskRecord[] = [];
    for (const t of this.records.values()) {
      if ((t.batch || t.evidenceHash) && t.evidenceId === evidenceId && this.isActive(t.state))
        active.push(t);
    }
    if (!active.length) return;
    for (const task of active) this.cancel(task.id);
    return Promise.all(active.map((t) => this.batchDone.get(t.id) ?? Promise.resolve())).then(
      () => undefined,
    );
  }
  startBatch(
    title: string,
    caseId: string,
    evidenceId: string,
    total: number,
    run: (
      id: string,
      signal: AbortSignal,
      publish: (progress: BatchProgress) => void,
    ) => Promise<BatchResult>,
    kind?: PersistedTaskKind,
  ): TaskRecord {
    this.assertEvidenceIdle(evidenceId);
    const task: TaskRecord = {
      id: this.id(),
      title,
      caseId,
      evidenceId,
      state: 'running',
      startedAt: this.now(),
      progress: '0',
      total: String(total),
      progressUnit: 'files',
      batch: { total, completed: 0, succeeded: 0, failed: 0, cancelled: 0 },
    };
    task.journalKind = kind;
    this.admit(task, kind);
    const controller = new AbortController();
    this.records.set(task.id, task);
    this.controllers.set(task.id, controller);
    const promise = (async () => {
      try {
        const result = await run(task.id, controller.signal, (progress) => {
          task.batch = { ...progress };
          task.total = String(progress.total);
          task.progress = String(progress.completed);
        });
        task.state = result.state;
        task.error = result.error;
        task.batch = {
          total: result.total,
          completed: result.completed,
          succeeded: result.succeeded,
          failed: result.failed,
          cancelled: result.cancelled,
          destination: result.destination,
          manifest: result.manifest,
        };
        task.progress = String(result.completed);
        if (result.state === 'succeeded') task.result = `${result.succeeded} 个文件完成`;
      } catch (error) {
        task.state = 'failed';
        task.error = errorMessage(error);
        if (error instanceof AppError) task.errorCode = error.code;
      } finally {
        this.settle(task, kind);
      }
    })();
    this.batchDone.set(task.id, promise);
    this.track(task.id, promise);
    void promise.finally(() => {
      this.running.delete(promise);
      this.batchDone.delete(task.id);
    });
    return { ...task };
  }
  assertNoBatch(evidenceId: string) {
    for (const t of this.records.values()) {
      if ((t.batch || t.evidenceHash) && t.evidenceId === evidenceId && this.isActive(t.state))
        throw new AppError('FILE_TASK_BUSY', '此检材正在执行批量或整检材任务');
    }
  }
  list(details = true): TaskRecord[] {
    return [...this.records.values()].reverse().map((record) => {
      if (details) return { ...record };
      const { fileOperation, evidenceOperation: _evidenceOperation, ...summary } = record;
      return fileOperation?.destination
        ? { ...summary, fileDestination: fileOperation.destination }
        : summary;
    });
  }
  start(
    title: string,
    run: (
      signal: AbortSignal,
      progress: (
        value: string,
        total: string,
        scan?: TaskRecord['recoveryProgress'] | string,
      ) => void,
    ) => Promise<string>,
    caseId?: string,
    committedOnReturn = false,
    evidenceId?: string,
    options: {
      cancellable?: boolean;
      outcome?: (result: string) => TaskRecord['state'];
      journalKind?: PersistedTaskKind;
      disk?: DiskAdmission;
    } = {},
  ): TaskRecord {
    const task: TaskRecord = {
      id: this.id(),
      title,
      caseId,
      evidenceId,
      cancellable: options.cancellable,
      journalKind: options.journalKind,
      state: 'running',
      startedAt: this.now(),
      progress: '0',
    };
    this.admit(task, options.journalKind);
    const controller = new AbortController();
    this.records.set(task.id, task);
    this.controllers.set(task.id, controller);
    const promise = (async () => {
      let release: (() => void) | undefined;
      try {
        if (options.disk) release = await this.enterDisk(task, controller.signal, options.disk);
        controller.signal.throwIfAborted();
        const result = await run(controller.signal, (value, total, scan) => {
          task.progress = value;
          task.total = total;
          if (typeof scan === 'object') task.recoveryProgress = scan;
        });
        if (controller.signal.aborted && !committedOnReturn) task.state = 'cancelled';
        else {
          task.state = options.outcome?.(result) ?? 'succeeded';
          task.result = result;
        }
      } catch (error) {
        task.state =
          controller.signal.aborted && error instanceof Error && error.name === 'AbortError'
            ? 'cancelled'
            : 'failed';
        if (task.state === 'failed') task.error = errorMessage(error);
        if (error instanceof AppError) task.errorCode = error.code;
      } finally {
        release?.();
        this.settle(task, options.journalKind);
      }
    })();
    this.track(task.id, promise);
    void promise.finally(() => this.running.delete(promise));
    return { ...task };
  }
  cancel(id: string): TaskRecord {
    const task = this.records.get(id);
    if (!task) throw new AppError('TASK_NOT_FOUND', '任务不存在');
    if (task.cancellable === false && ['running', 'cancelling'].includes(task.state))
      throw new AppError('TASK_NOT_CANCELLABLE', '当前任务不支持取消');
    const controller = this.controllers.get(id);
    if (controller && this.isActive(task.state)) {
      task.state = task.state === 'queued' ? 'cancelled' : 'cancelling';
      if (task.state === 'cancelled') task.finishedAt = this.now();
      this.changed?.();
      controller.abort();
    }
    return { ...task };
  }
  startFile(
    title: string,
    caseId: string,
    evidenceId: string,
    run: (
      id: string,
      startedAt: string,
      signal: AbortSignal,
      progress: FileProgress,
    ) => Promise<FileOperationRecord>,
    kind?: PersistedTaskKind,
  ): TaskRecord {
    this.assertNoBatch(evidenceId);
    const task: TaskRecord = {
      id: this.id(),
      title,
      caseId,
      evidenceId,
      state: 'running',
      startedAt: this.now(),
      progress: '0',
    };
    task.journalKind = kind;
    this.admit(task, kind);
    const controller = new AbortController();
    this.records.set(task.id, task);
    this.controllers.set(task.id, controller);
    const promise = (async () => {
      try {
        const record = await run(
          task.id,
          task.startedAt,
          controller.signal,
          (bytes, total, stage) => {
            task.progress = bytes;
            task.total = total;
            task.stage = stage;
          },
        );
        // Native terminal state wins over a late cancellation request.
        task.state = record.state;
        task.fileOperation = record;
        task.result = record.result?.sha256;
        task.error = record.error;
        task.errorCode = record.errorCode;
      } catch (error) {
        task.state = 'failed';
        task.error = errorMessage(error);
        if (error instanceof AppError) task.errorCode = error.code;
      } finally {
        this.settle(task, kind);
      }
    })();
    this.track(task.id, promise);
    void promise.finally(() => this.running.delete(promise));
    return { ...task };
  }
  startEvidenceHash(
    source: EvidenceRecord,
    scope: 'source-file' | 'logical-disk',
    run: (
      id: string,
      startedAt: string,
      signal: AbortSignal,
      progress: FileProgress,
    ) => Promise<EvidenceHashRecord>,
    disk?: DiskAdmission,
  ): TaskRecord {
    this.assertEvidenceIdle(source.id);
    const task: TaskRecord = {
      id: this.id(),
      title: scope === 'source-file' ? '源文件 SHA-256' : '逻辑磁盘 SHA-256',
      caseId: source.caseId,
      evidenceId: source.id,
      evidenceHash: true,
      state: 'running',
      startedAt: this.now(),
      progress: '0',
    };
    const controller = new AbortController();
    this.records.set(task.id, task);
    this.controllers.set(task.id, controller);
    const promise = (async () => {
      let release: (() => void) | undefined;
      try {
        if (disk) release = await this.enterDisk(task, controller.signal, disk);
        controller.signal.throwIfAborted();
        const record = await run(
          task.id,
          task.startedAt,
          controller.signal,
          (bytes, total, stage) => {
            task.progress = bytes;
            task.total = total;
            task.stage = stage;
          },
        );
        task.state = record.result.state;
        task.evidenceOperation = record;
        task.result = record.result.sha256;
        task.error = record.result.error;
      } catch (error) {
        task.state =
          controller.signal.aborted && error instanceof Error && error.name === 'AbortError'
            ? 'cancelled'
            : 'failed';
        if (task.state === 'failed') task.error = errorMessage(error);
      } finally {
        release?.();
        task.finishedAt = this.now();
        this.controllers.delete(task.id);
        this.pruneSettled();
      }
    })();
    this.batchDone.set(task.id, promise);
    this.track(task.id, promise);
    void promise.finally(() => {
      this.running.delete(promise);
      this.batchDone.delete(task.id);
    });
    return { ...task };
  }
  startUnlock(
    source: EvidenceRecord,
    execute: (
      id: string,
      signal: AbortSignal,
      stage: (stage?: string) => void,
    ) => Promise<IosUnlockState | BitlockerState>,
    title = '解锁 iOS 备份',
  ): TaskRecord {
    this.assertNoBatch(source.id);
    const task: TaskRecord = {
      id: this.id(),
      caseId: source.caseId,
      evidenceId: source.id,
      title,
      unlock: true,
      state: 'running',
      startedAt: this.now(),
      progress: '0',
      stage: '准备解锁',
    };
    const controller = new AbortController();
    this.records.set(task.id, task);
    this.controllers.set(task.id, controller);
    const promise = (async () => {
      try {
        const result = await execute(task.id, controller.signal, (stage) => {
          task.stage = stage;
        });
        if ('isIos' in result) task.unlockResult = result;
        else task.bitlockerResult = result;
        task.state = 'succeeded';
      } catch (error) {
        task.state =
          error instanceof AppError && error.code === 'TASK_CANCELLED' ? 'cancelled' : 'failed';
        task.error = errorMessage(error);
      } finally {
        task.finishedAt = this.now();
        this.controllers.delete(task.id);
        this.pruneSettled();
      }
    })();
    this.track(task.id, promise);
    void promise.finally(() => this.running.delete(promise));
    return { ...task };
  }
  cancelQueued() {
    for (const task of this.records.values()) if (task.state === 'queued') this.cancel(task.id);
  }
  async close(): Promise<void> {
    for (const controller of this.controllers.values()) controller.abort();
    await Promise.allSettled([...this.running]);
  }
  startSearch(
    run: SearchRun,
    execute: (signal: AbortSignal, progress: FileProgress) => Promise<SearchRun>,
    disk?: DiskAdmission,
  ): TaskRecord {
    this.assertNoBatch(run.evidenceId);
    const task: TaskRecord = {
      id: run.id,
      searchId: run.id,
      caseId: run.caseId,
      evidenceId: run.evidenceId,
      title: `搜索 · ${run.query}`,
      state: 'running',
      startedAt: run.startedAt,
      progress: '0',
      progressUnit: 'entries',
    };
    const controller = new AbortController();
    this.records.set(task.id, task);
    this.controllers.set(task.id, controller);
    const promise = (async () => {
      let release: (() => void) | undefined;
      try {
        if (disk) release = await this.enterDisk(task, controller.signal, disk);
        controller.signal.throwIfAborted();
        const result = await execute(controller.signal, (done, total, stage) => {
          task.progress = done;
          task.total = total;
          task.stage = stage;
          task.progressUnit = stage === '搜索内容' ? 'files' : 'entries';
        });
        task.state = result.state === 'running' ? 'failed' : result.state;
        task.error = result.error;
      } catch (error) {
        task.state =
          controller.signal.aborted && error instanceof Error && error.name === 'AbortError'
            ? 'cancelled'
            : 'failed';
        if (task.state === 'failed') task.error = errorMessage(error);
      } finally {
        release?.();
        task.finishedAt = this.now();
        this.controllers.delete(task.id);
        this.pruneSettled();
      }
    })();
    this.track(task.id, promise);
    void promise.finally(() => this.running.delete(promise));
    return { ...task };
  }
}
