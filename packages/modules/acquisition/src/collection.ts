import type { CollectionJob } from '@contracts';
import type { CollectionRepository, CollectorPort } from '@domain/ports';
import { AppError, invariant, errorMessage } from '@domain/errors';
import { AcquisitionService } from './service';
import { BundleImportService } from './bundle';
export class CollectionService {
  private active = false;
  constructor(
    private repository: CollectionRepository,
    private port: CollectorPort,
    private reports: AcquisitionService,
    private bundles: BundleImportService,
    private id: () => string,
    private now: () => string,
  ) {}
  create(caseId: string, days: number, attachments: boolean, evtx: boolean) {
    invariant(!this.active, 'COLLECTION_BUSY', '已有采集任务正在执行');
    invariant(this.repository.getCase(caseId), 'CASE_NOT_FOUND', '案件不存在');
    const job: CollectionJob = {
      id: this.id(),
      caseId,
      days,
      attachments,
      evtx,
      state: 'running',
      startedAt: this.now(),
      issues: [],
      completedStages: [],
    };
    this.repository.saveCollectionJob(job);
    this.active = true;
    return job;
  }
  get(caseId: string, id: string) {
    const job = this.repository.getCollectionJob(caseId, id);
    invariant(job, 'COLLECTION_NOT_FOUND', '该案件下没有采集任务');
    return job;
  }
  async run(job: CollectionJob, signal: AbortSignal, publish: (j: CollectionJob) => void) {
    const save = () => {
      this.repository.saveCollectionJob(job);
      publish(job);
    };
    try {
      const result = await this.port.execute(job, signal, save);
      if (signal.aborted) {
        job.state = 'cancelled';
        return job;
      }
      invariant(!job.worker || result.verifiedReport, 'WI_WORKER_REPORT', 'Worker 未交付权威报告');
      job.state = 'importing';
      save();
      if (result.verifiedReport) {
        if (signal.aborted) {
          job.state = 'cancelled';
          return job;
        }
        // The synchronous authoritative report import is the commit point. Drain the
        // associated bundle after that point rather than report a cancelled collection.
        const report = this.reports.importVerified(job.caseId, result.verifiedReport);
        job.reportId = report.id;
        if (job.attachments && result.bundlePath) {
          try {
            const bundle = this.bundles.create(job.caseId, result.bundlePath);
            job.bundleId = bundle.id;
            save();
            const outcome = await this.bundles.run(
              bundle,
              new AbortController().signal,
              () => {},
              report,
            );
            if (outcome.state !== 'complete') job.issues.push('附件包未完整通过核验');
          } catch (e) {
            job.issues.push('附件包：' + errorMessage(e));
          }
        }
        if (job.attachments && !job.bundleId) job.issues.push('附件导出目录缺失或不唯一');
        if (job.exitCode !== 0) job.issues.push('采集器退出码：' + job.exitCode);
        job.state = job.issues.length ? 'partial' : 'succeeded';
        return job;
      }
      if (job.attachments && result.bundlePath) {
        const bundle = this.bundles.create(job.caseId, result.bundlePath);
        job.bundleId = bundle.id;
        save();
        const outcome = await this.bundles.run(bundle, signal, () => {});
        job.reportId = outcome.reportId;
        if (outcome.state !== 'complete') job.issues.push('附件包未完整通过核验');
      }
      let standalone;
      try {
        if (!signal.aborted)
          standalone = await this.reports.import(job.caseId, result.reportPath, job.reportId);
      } catch (e) {
        job.issues.push('独立 JSON：' + errorMessage(e));
      }
      if (standalone) {
        if (job.reportId && standalone.id !== job.reportId)
          job.issues.push('独立 JSON 与包内报告不一致，两份分别保留');
        job.reportId = standalone.id;
      }
      if (job.attachments && !job.bundleId) job.issues.push('附件导出目录缺失或不唯一');
      if (job.exitCode !== 0) job.issues.push('采集器退出码：' + job.exitCode);
      job.state = signal.aborted
        ? 'cancelled'
        : !job.reportId
          ? 'failed'
          : job.issues.length
            ? 'partial'
            : 'succeeded';
    } catch (e) {
      job.state =
        e instanceof AppError && e.code === 'WI_WORKER_STOP'
          ? 'failed'
          : signal.aborted || (job.worker && e instanceof AppError && e.code === 'TASK_CANCELLED')
            ? 'cancelled'
            : 'failed';
      if (job.worker && job.state === 'failed' && e instanceof AppError)
        job.worker.failureCode ??= e.code;
      job.issues.push(errorMessage(e));
    } finally {
      job.finishedAt = this.now();
      this.active = false;
      save();
    }
    return job;
  }
  logs(caseId: string, id: string, stream: 'stdout' | 'stderr', offset: string, length: number) {
    return this.port.logs(this.get(caseId, id), stream, offset, length);
  }
}
