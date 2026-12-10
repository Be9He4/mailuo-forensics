import type { SearchRun } from '@contracts';
import type { NativeSearchPort, WorkspaceRepository } from '@domain/ports';
import { AppError, errorMessage, invariant } from '@domain/errors';
import type { EvidenceService } from '@modules/evidence';
import type { DiskAdmission, TaskService } from '@modules/tasks';

export class SearchService {
  constructor(
    private repository: WorkspaceRepository,
    private evidence: EvidenceService,
    private native: NativeSearchPort,
    private tasks: TaskService,
    private id: () => string,
    private now: () => string,
    private baseline: unknown,
  ) {}
  start(
    evidenceId: string,
    mode: SearchRun['mode'],
    query: string,
    encoding: SearchRun['encoding'],
    volumeKey?: string,
    disk?: DiskAdmission,
  ) {
    const source = this.evidence.require(evidenceId);
    invariant(source.kind === 'native', 'NOT_NATIVE', '搜索入口需要原生检材');
    const run: SearchRun = {
      id: this.id(),
      caseId: source.caseId,
      evidenceId,
      mode,
      query,
      encoding,
      volumeKey,
      state: 'running',
      startedAt: this.now(),
      sourceFingerprint: source.sourceFingerprint,
      baseline: this.baseline,
    };
    if (!disk) this.repository.saveSearch(run);
    return this.tasks.startSearch(
      run,
      async (signal, progress) => {
        if (disk) this.repository.saveSearch(run);
        let result: SearchRun;
        let current = run;
        try {
          const prepared = await this.evidence.prepared(evidenceId);
          result = await this.native.search(
            prepared,
            { ...run, sourceFingerprint: prepared.sourceFingerprint },
            signal,
            progress,
            (updated) => {
              current = updated;
              this.repository.saveSearch(updated);
            },
          );
        } catch (error) {
          result = {
            ...current,
            state:
              error instanceof AppError && error.code === 'TASK_CANCELLED' ? 'cancelled' : 'failed',
            error: errorMessage(error),
          };
        }
        result.finishedAt = this.now();
        try {
          this.repository.saveSearch(result);
        } catch (error) {
          throw new AppError(
            'SEARCH_SAVE_FAILED',
            `搜索摘要保存失败；原生命中可能已保存：${errorMessage(error)}`,
          );
        }
        return result;
      },
      disk,
    );
  }
  history(evidenceId: string) {
    this.evidence.require(evidenceId);
    return this.repository.listSearches(evidenceId);
  }
  historyPage(evidenceId: string, page: number, pageSize: number) {
    this.evidence.require(evidenceId);
    return this.repository.pageSearches(evidenceId, page, pageSize);
  }
  private require(id: string) {
    const run = this.repository.getSearch(id);
    invariant(run, 'SEARCH_NOT_FOUND', '搜索记录不存在');
    return run;
  }
  page(id: string, cursor: string | null, pageSize: number) {
    const run = this.require(id);
    const source = this.evidence.require(run.evidenceId);
    return this.native.searchPage(source, run, cursor, pageSize);
  }
  locate(id: string, hit: string) {
    const run = this.require(id);
    const source = this.evidence.require(run.evidenceId);
    invariant(run.caseId === source.caseId, 'SEARCH_NOT_FOUND', '命中不属于此检材');
    return this.native.locateSearch(source, run, hit);
  }
}
