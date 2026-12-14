import { compareText } from '@domain/event-order';
import { mkdir, access } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { EvidenceRecord, SearchRun, SearchHit, SearchPage, FileProgress } from '@contracts';
import { AppError, invariant } from '@domain/errors';
import { LovelyCarveSession } from './lovelycarve';

const integer = z
  .union([z.string().regex(/^\d+$/), z.number().int().nonnegative().refine(Number.isSafeInteger)])
  .transform(String);
const meta = z
  .object({ searchId: z.string(), status: z.string(), truncated: z.boolean(), readErrors: integer })
  .passthrough();
const hit = z
  .object({
    hitSeq: integer,
    nodeId: z.string(),
    volumeKey: z.string().optional(),
    fileName: z.string(),
    filePath: z.string(),
    fileSize: integer,
    fileOffset: integer,
    matchLen: integer,
    encoding: z.string(),
    contextPreview: z.string(),
  })
  .passthrough();
const nameHit = z
  .object({
    nid: z.string(),
    name: z.string(),
    fullPath: z.string(),
    size: integer,
    isDelete: z.number(),
    kind: z.string(),
  })
  .passthrough();
const snapshot = z
  .object({
    imageId: z.string(),
    volumeKey: z.string(),
    indexed: z.boolean(),
    stale: z.boolean(),
    truncated: z.boolean(),
    builtAt: z.string(),
  })
  .passthrough();
const snapshots = z.array(snapshot);
// Match the tuple string ordering of index keys already saved in case history.
function indexKey(ready: z.infer<typeof snapshots>) {
  return JSON.stringify(
    ready
      .map((x) => [x.volumeKey, x.builtAt])
      .sort((a, b) => compareText(a.join(','), b.join(','))),
  );
}

export const nativeCasePath = (root: string, e: EvidenceRecord) =>
  join(root, 'native-cases', e.caseId, e.id);
export type SearchSession = {
  session: LovelyCarveSession;
  imageId: string;
  caseReady: boolean;
  refreshDirectory?: boolean;
};
const pause = () => new Promise<void>((r) => setTimeout(r, 150));
const stop = (signal: AbortSignal) => {
  if (signal.aborted) throw new AppError('TASK_CANCELLED', '搜索已取消');
};

export class NativeSearchAdapter {
  private nameRuns = new Map<string, Set<string>>();
  private historySessions = new Set<LovelyCarveSession>();
  private closed = false;
  clearEvidence(evidenceId: string): void {
    this.nameRuns.delete(evidenceId);
  }
  async close() {
    this.closed = true;
    this.nameRuns.clear();
    await Promise.all([...this.historySessions].map((s) => s.close()));
  }
  constructor(
    private root: string,
    private executable: string,
    private factory: (exe: string, cwd: string) => LovelyCarveSession,
  ) {}
  async openCase(s: LovelyCarveSession, e: EvidenceRecord) {
    const path = nativeCasePath(this.root, e);
    await mkdir(path, { recursive: true });
    const exists = await access(join(path, 'case.db')).then(
      () => true,
      () => false,
    );
    await s.request(exists ? 'cases open' : 'cases create', {
      dir: path,
      ...(exists ? {} : { name: `脉络智证 ${e.id}` }),
    });
  }
  async ready(e: EvidenceRecord) {
    return access(join(nativeCasePath(this.root, e), 'case.db')).then(
      () => true,
      () => false,
    );
  }
  private async task(
    s: LovelyCarveSession,
    id: string,
    signal: AbortSignal,
    progress: FileProgress,
    stage: string,
    automaticIndex = false,
  ) {
    let sent = false;
    for (;;) {
      if (signal.aborted && !sent) {
        await s.request('tasks cancel', { taskId: id });
        sent = true;
      }
      const response = await s.request('tasks get', { taskId: id });
      invariant(response !== null, 'SEARCH_FAILED', `原生引擎未返回搜索任务状态（${stage}）`);
      const task = z
        .object({
          status: z.string(),
          error: z.string().nullable().optional(),
          progress: z.object({ done: integer, total: integer.nullable() }).nullable().optional(),
        })
        .passthrough()
        .parse(response);
      if (task.progress) progress(task.progress.done, task.progress.total ?? '0', stage);
      if (task.status === 'success') return;
      if (task.status === 'cancel') {
        // A background index can be retired independently of the search. The caller
        // still checks the published index and starts its own build when needed.
        if (automaticIndex && !signal.aborted) return;
        throw new AppError('TASK_CANCELLED', '搜索已取消，已保存的命中可能不完整');
      }
      if (task.status === 'failed' || task.status === 'offline')
        throw new AppError('SEARCH_FAILED', task.error ?? '原生任务中断');
      invariant(
        task.status === 'queued' || task.status === 'running',
        'ENGINE_SCHEMA',
        '未知搜索任务状态',
      );
      await pause();
    }
  }
  async ensureIndexes(
    e: EvidenceRecord,
    state: SearchSession,
    signal: AbortSignal,
    progress: FileProgress,
    volumeKey?: string,
    refreshDirectory = false,
  ) {
    const volumes = z
      .array(z.object({ volumeKey: z.string() }).passthrough())
      .parse(await state.session.request('indexes volumes list', { imageId: state.imageId }))
      .filter((v) => !volumeKey || v.volumeKey === volumeKey);
    invariant(volumes.length > 0, 'INDEX_UNAVAILABLE', '此检材没有可建立索引的卷');
    // Manual builds publish atomically. Wait for automatic initial builds before refreshing.
    const active = z
      .array(
        z
          .object({ id: z.string(), status: z.string(), imageId: z.string().nullable().optional() })
          .passthrough(),
      )
      .parse(await state.session.request('tasks list'));
    for (const t of active)
      if (
        t.imageId === state.imageId &&
        t.id.startsWith('snapshot:') &&
        (!volumeKey || t.id.endsWith(':' + volumeKey)) &&
        ['running', 'queued'].includes(t.status)
      )
        await this.task(state.session, t.id, signal, progress, '等待自动索引', true);
    for (const v of volumes) {
      stop(signal);
      const current = snapshots.parse(await state.session.request('indexes list'));
      const valid = current.find(
        (x) =>
          x.imageId === state.imageId &&
          x.volumeKey === v.volumeKey &&
          x.indexed &&
          !x.stale &&
          !x.truncated,
      );
      if (!valid || refreshDirectory) {
        stop(signal);
        const id = randomUUID();
        await state.session.request('indexes create', {
          imageId: state.imageId,
          volumeKey: v.volumeKey,
          taskId: id,
        });
        await this.task(state.session, id, signal, progress, '建立索引');
      }
    }
    stop(signal);
    const ready = snapshots
      .parse(await state.session.request('indexes list'))
      .filter((x) => x.imageId === state.imageId && (!volumeKey || x.volumeKey === volumeKey));
    invariant(
      volumes.every((v) =>
        ready.some((x) => x.volumeKey === v.volumeKey && x.indexed && !x.stale && !x.truncated),
      ),
      'INDEX_INCOMPLETE',
      e.sourceFingerprint?.kind === 'directory' && ready.some((x) => x.truncated)
        ? refreshDirectory
          ? '目录条目达到读取上限，索引不完整；请登记更小的子目录'
          : 'iOS 备份目录或索引不完整，不能确认完整搜索结果'
        : '索引尚未完整发布，不能将空查询视为没有命中',
    );
    return ready;
  }
  async run(
    e: EvidenceRecord,
    run: SearchRun,
    state: SearchSession,
    signal: AbortSignal,
    progress: FileProgress,
    refresh: () => Promise<void>,
    publish: (record: SearchRun) => void,
  ): Promise<SearchRun> {
    stop(signal);
    progress('0', '0', '准备案件');
    if (!state.caseReady) {
      await this.openCase(state.session, e);
      state.caseReady = true;
    }
    const refreshDirectory = state.refreshDirectory ?? e.sourceFingerprint?.kind === 'directory';
    if (refreshDirectory) await refresh();
    stop(signal);
    const ready = await this.ensureIndexes(
      e,
      state,
      signal,
      progress,
      run.volumeKey,
      refreshDirectory,
    );
    run = {
      ...run,
      imageId: state.imageId,
      indexKey: indexKey(ready),
    };
    publish(run);
    if (run.mode === 'name') {
      let runs = this.nameRuns.get(e.id);
      if (!runs) {
        runs = new Set();
        this.nameRuns.set(e.id, runs);
      }
      runs.add(run.id);
      return { ...run, state: 'succeeded', summary: { queryOnly: true, indexes: ready } };
    }
    progress('0', '0', '搜索内容');
    await state.session.request('searches jobs create', {
      imageId: state.imageId,
      searchId: run.id,
      options: {
        ...(run.volumeKey ? { scope: { partitions: [run.volumeKey] } } : {}),
        keys: [run.query],
        codepages: [run.encoding],
        match_case: true,
        search_deleted: true,
        search_empty_space: false,
        calc_hash: false,
      },
    });
    try {
      await this.task(state.session, run.id, signal, progress, '搜索内容');
    } catch (error) {
      if (!(error instanceof AppError && error.code === 'TASK_CANCELLED')) throw error;
      return {
        ...run,
        state: 'cancelled',
        error: error.message,
        summary: await this.summary(state.session, run),
      };
    }
    const summary = await this.summary(state.session, run);
    invariant(summary, 'SEARCH_INCOMPLETE', '原生搜索没有保存结果摘要');
    return { ...run, state: summary.status === 'success' ? 'succeeded' : 'failed', summary };
  }
  private async summary(s: LovelyCarveSession, run: SearchRun) {
    const records = z
      .array(meta)
      .parse(await s.request('searches records list', { evidenceKey: run.imageId }));
    return records.find((x) => x.searchId === run.id);
  }
  private async history<T>(
    e: EvidenceRecord,
    action: (s: LovelyCarveSession) => Promise<T>,
  ): Promise<T> {
    invariant(!this.closed, 'ENGINE_SESSION_CLOSED', '搜索历史适配器已关闭');
    const s = this.factory(this.executable, nativeCasePath(this.root, e));
    this.historySessions.add(s);
    try {
      await s.request('cases open', { dir: nativeCasePath(this.root, e) });
      return await action(s);
    } finally {
      this.historySessions.delete(s);
      await s.close();
    }
  }
  async page(
    e: EvidenceRecord,
    run: SearchRun,
    cursor: string | null,
    size: number,
    live?: SearchSession,
    sequence?: string,
    retainedReference = false,
  ): Promise<SearchPage> {
    if (!run.imageId)
      return { items: [], nextCursor: null, total: null, partial: run.state !== 'succeeded' };
    if (run.mode === 'content') {
      const action = async (s: LovelyCarveSession): Promise<SearchPage> => {
        const record = await this.summary(s, run);
        if (!record)
          return {
            items: [],
            nextCursor: null,
            total: null,
            partial: true,
            expired: run.state !== 'running',
          };
        const skip = cursor ?? '0';
        invariant(/^\d+$/.test(skip), 'INVALID_CURSOR', '无效命中游标');
        if (sequence !== undefined)
          invariant(/^\d+$/.test(sequence), 'INVALID_CURSOR', '无效命中序号');
        const page = z.object({ items: z.array(hit), total: integer }).parse(
          await s.request('searches records list', {
            evidenceKey: run.imageId,
            searchId: run.id,
            skip,
            ...(sequence !== undefined && BigInt(sequence) > 0n
              ? { afterSeq: (BigInt(sequence) - 1n).toString() }
              : {}),
            limit: size,
          }),
        );
        const items = page.items.map((x) => ({
          id: x.hitSeq,
          nodeId: x.nodeId,
          volumeKey: x.volumeKey,
          name: x.fileName,
          path: x.filePath,
          size: x.fileSize,
          offset: x.fileOffset,
          length: x.matchLen,
          encoding: x.encoding,
          context: x.contextPreview,
          raw: x,
        }));
        const next = BigInt(skip) + BigInt(items.length);
        return {
          items,
          total: page.total,
          nextCursor: next < BigInt(page.total) ? next.toString() : null,
          partial:
            run.state !== 'succeeded' ||
            record.status !== 'success' ||
            record.truncated ||
            BigInt(record.readErrors) > 0n,
        };
      };
      return live?.caseReady ? action(live.session) : this.history(e, action);
    }
    invariant(
      live && (retainedReference || this.nameRuns.get(e.id)?.has(run.id)),
      'SEARCH_REEXECUTE',
      '文件名历史保存查询条件，请再次搜索以查询当前索引',
    );
    const ready = snapshots
      .parse(await live.session.request('indexes list'))
      .filter(
        (x) => x.imageId === live.imageId && (!run.volumeKey || x.volumeKey === run.volumeKey),
      );
    invariant(indexKey(ready) === run.indexKey, 'INDEX_CHANGED', '索引已刷新，请重新搜索');
    const keys = ready.map((x) => x.volumeKey).sort();
    let position: { s: string; v: number; o: number } = cursor
      ? JSON.parse(cursor)
      : { s: run.id, v: 0, o: 0 };
    invariant(
      position.s === run.id &&
        Number.isSafeInteger(position.v) &&
        Number.isSafeInteger(position.o) &&
        position.v >= 0 &&
        position.o >= 0,
      'INVALID_CURSOR',
      '无效索引游标',
    );
    const items: SearchHit[] = [];
    while (position.v < keys.length && items.length < size) {
      const want = size - items.length;
      const rows = z.array(nameHit).parse(
        await live.session.request('indexes files list', {
          imageId: live.imageId,
          volumeKey: keys[position.v],
          filter: { nameContains: run.query, kinds: ['file'], limit: want, offset: position.o },
        }),
      );
      for (const x of rows) {
        items.push({
          id: JSON.stringify(position),
          nodeId: x.nid,
          volumeKey: keys[position.v],
          name: x.name,
          path: x.fullPath,
          size: x.size,
          offset: '0',
          length: '0',
          encoding: '',
          context: '',
          deleted: x.isDelete === 1,
          raw: x,
        });
        position = { ...position, o: position.o + 1 };
      }
      if (rows.length < want) position = { s: run.id, v: position.v + 1, o: 0 };
    }
    return {
      items,
      nextCursor: position.v < keys.length ? JSON.stringify(position) : null,
      total: null,
      partial: run.state !== 'succeeded',
    };
  }
  async find(
    e: EvidenceRecord,
    run: SearchRun,
    id: string,
    live: SearchSession,
    retainedReference = false,
  ): Promise<SearchHit> {
    const page = await this.page(
      e,
      run,
      run.mode === 'content' ? null : id,
      1,
      live,
      run.mode === 'content' ? id : undefined,
      retainedReference,
    );
    const found = page.items[0];
    invariant(found && found.id === id, 'HIT_UNAVAILABLE', '命中已过期或不再存在');
    return found;
  }
}
