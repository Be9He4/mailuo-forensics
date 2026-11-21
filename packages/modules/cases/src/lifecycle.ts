import type { CaseRecord, CaseRuntime, EvidenceRecord, NativeCaseRuntime } from '@contracts';
import type { NativeEvidencePort } from '@domain/ports';
import { AppError, errorMessage } from '@domain/errors';
import type { TaskService } from '@modules/tasks/src/service';
export class CaseLifecycleService {
  summaries() {
    return Object.fromEntries(
      [...this.states].map(([id, s]) => [id, { state: s.state, generation: s.generation }]),
    );
  }
  private states = new Map<string, Omit<CaseRuntime, 'native'>>();
  private admitted = new Map<
    string,
    Set<{ done: Promise<void>; finish: () => void; evidenceId?: string; exclusive: boolean }>
  >();
  constructor(
    private requireCase: (id: string) => CaseRecord | void,
    private evidence: () => EvidenceRecord[],
    private native: NativeEvidencePort,
    private tasks: TaskService,
    private releasePreview: (id: string) => Promise<void>,
    private invalidate: (id: string) => void,
  ) {}
  private state(id: string) {
    const record = this.requireCase(id);
    let s = this.states.get(id);
    if (!s) {
      s = {
        caseId: id,
        state: record?.archivedAt ? 'closed' : 'open',
        generation: 0,
        resources: [],
      };
      this.states.set(id, s);
    }
    return s;
  }
  enter(id: string, evidenceId?: string, exclusive = false) {
    const s = this.state(id);
    if (s.state !== 'open')
      throw new AppError('CASE_CLOSED', `案件状态为${s.state}，请完成释放并显式打开`);
    const active = this.admitted.get(id) ?? new Set();
    if (
      [...active].some(
        (r) =>
          (r.exclusive && r.evidenceId === undefined) ||
          (exclusive && evidenceId === undefined) ||
          (evidenceId !== undefined && r.evidenceId === evidenceId && (exclusive || r.exclusive)),
      )
    )
      throw new AppError('CASE_BUSY', '检材正在执行原生案件操作或其他请求');
    let finish!: () => void;
    const done = new Promise<void>((r) => (finish = r)),
      entry = { done, finish, evidenceId, exclusive };
    active.add(entry);
    this.admitted.set(id, active);
    return () => {
      active.delete(entry);
      finish();
    };
  }
  open(id: string) {
    const s = this.state(id);
    if (s.state === 'closing' || s.state === 'close-failed')
      throw new AppError('CASE_BUSY', '请先完成案件资源释放');
    if (s.state === 'closed') {
      s.state = 'open';
      s.generation++;
      s.resources = [];
      s.taskId = undefined;
    }
    return { ...s };
  }
  private owned(id: string, evidenceId: string) {
    this.state(id);
    const e = this.evidence().find((e) => e.id === evidenceId && e.caseId === id);
    if (!e) throw new AppError('CASE_EVIDENCE', '检材不属于此案件');
    if (e.kind !== 'native') throw new AppError('NOT_NATIVE', '此检材没有原生派生案件');
    return e;
  }
  async runtime(id: string): Promise<CaseRuntime> {
    const s = this.state(id),
      copy = structuredClone(s);
    const native: NativeCaseRuntime[] = [];
    for (const e of this.evidence().filter(
      (e) => e.caseId === id && e.kind === 'native' && !e.detachedAt,
    ))
      native.push(
        this.native.caseRuntime
          ? await this.native.caseRuntime(e)
          : {
              caseId: id,
              evidenceId: e.id,
              directory: '',
              state: 'error',
              locked: null,
              error: '原生案件接口不可用',
            },
      );
    return { ...copy, native };
  }
  async nativeOpen(id: string, evidenceId: string) {
    const e = this.owned(id, evidenceId);
    this.tasks.assertEvidenceIdle(e.id);
    if (!this.native.openCase) throw new AppError('UNSUPPORTED_OPERATION', '原生案件接口不可用');
    const before = await this.native.caseRuntime?.(e);
    const result = await this.native.openCase(e);
    if (before?.generation !== result.generation) {
      this.state(id).generation++;
      await this.releasePreview(id);
    }
    return result;
  }
  async nativeLock(id: string, evidenceId: string, locked: boolean) {
    const e = this.owned(id, evidenceId);
    this.tasks.assertEvidenceIdle(e.id);
    if (!this.native.lockCase) throw new AppError('UNSUPPORTED_OPERATION', '原生案件接口不可用');
    return this.native.lockCase(e, locked);
  }
  close(id: string) {
    const s = this.state(id);
    if ((s.state === 'closing' || s.state === 'closed') && s.taskId)
      return this.tasks.list().find((t) => t.id === s.taskId)!;
    s.state = 'closing';
    s.generation++;
    s.resources = [];
    this.invalidate(id);
    const admitted = [...(this.admitted.get(id) ?? [])].map((r) => r.done);
    const task = this.tasks.start(
      '关闭案件资源',
      async () => {
        await Promise.resolve();
        const resource = async (name: string, action: () => Promise<void>) => {
          try {
            await action();
            s.resources.push({ resource: name, released: true });
          } catch (error) {
            s.resources.push({ resource: name, released: false, error: errorMessage(error) });
          }
        };
        // Cancel tasks immediately, then repeat after admitted requests have registered theirs.
        await resource('在途请求与任务', async () => {
          const initial = this.tasks.cancelCase(id, s.taskId);
          await Promise.all(admitted);
          await initial;
          await this.tasks.cancelCase(id, s.taskId);
        });
        await resource('预览副本', () => this.releasePreview(id));
        this.invalidate(id);
        for (const e of this.evidence().filter(
          (e) => e.caseId === id && e.kind === 'native' && !e.detachedAt,
        ))
          await resource(`原生会话:${e.id}`, () =>
            this.native.closeCase ? this.native.closeCase(e) : this.native.release(e.id),
          );
        s.state = s.resources.every((r) => r.released) ? 'closed' : 'close-failed';
        return JSON.stringify({ caseId: id, state: s.state, resources: s.resources });
      },
      id,
      true,
      undefined,
      {
        cancellable: false,
        outcome: (result) => {
          const r = JSON.parse(result);
          return r.state === 'closed'
            ? 'succeeded'
            : r.resources.some((v: { released: boolean }) => v.released)
              ? 'partial'
              : 'failed';
        },
      },
    );
    s.taskId = task.id;
    return task;
  }
}
