import { z } from 'zod';
import { AcquisitionReader } from './reader';
import type { AcquisitionRecord } from '@contracts';
import type { AcquisitionRepository, CaseLookup, ReportPort, ReportContent } from '@domain/ports';
import { AppError } from '@domain/errors';
import { parseLosslessJson } from '@domain/json';

const reportSchema = z
  .object({
    tool: z.string().min(1),
    started: z.string().nullable(),
    finished: z.string().nullable(),
    lookback_days: z.number().int().nonnegative(),
    host: z.object({ hostname: z.string().min(1) }).passthrough(),
    processes: z.array(z.record(z.string(), z.unknown())),
    connections: z.array(z.record(z.string(), z.unknown())),
    persistence: z.array(z.record(z.string(), z.unknown())),
    accounts: z.array(z.record(z.string(), z.unknown())),
    group_members: z.array(z.record(z.string(), z.unknown())),
    sessions: z.array(z.record(z.string(), z.unknown())),
    events: z.array(z.record(z.string(), z.unknown())),
    log_gaps: z.array(z.string()),
    files: z.array(z.record(z.string(), z.unknown())),
    baseline: z.array(z.record(z.string(), z.unknown())),
    findings: z.array(z.record(z.string(), z.unknown())),
    timeline: z.array(z.record(z.string(), z.unknown())),
    stages: z.array(z.record(z.string(), z.unknown())),
    errors: z.array(z.string()),
  })
  .passthrough();

export class AcquisitionService {
  readonly reader: AcquisitionReader;
  constructor(
    private readonly repository: AcquisitionRepository & CaseLookup,
    private readonly files: ReportPort,
    private readonly id: () => string,
    private readonly now: () => string,
  ) {
    this.reader = new AcquisitionReader(repository);
  }
  async import(caseId: string, path: string, reuseReportId?: string): Promise<AcquisitionRecord> {
    if (!this.repository.getCase(caseId)) throw new AppError('CASE_NOT_FOUND', '案件不存在');
    return this.importContent(caseId, await this.files.read(path), reuseReportId);
  }
  importVerified(caseId: string, file: ReportContent, reuseReportId?: string): AcquisitionRecord {
    if (!this.repository.getCase(caseId)) throw new AppError('CASE_NOT_FOUND', '案件不存在');
    return this.importContent(caseId, file, reuseReportId);
  }
  private importContent(
    caseId: string,
    file: ReportContent,
    reuseReportId?: string,
  ): AcquisitionRecord {
    let parsed: unknown;
    try {
      parsed = parseLosslessJson(file.raw.replace(/^\uFEFF/, ''));
    } catch {
      throw new AppError('INVALID_JSON', '报告不是有效 JSON');
    }
    const validated = reportSchema.safeParse(parsed);
    if (!validated.success)
      throw new AppError(
        'REPORT_SCHEMA',
        '报告与固定版本 ScanReport 的顶层结构不匹配：' +
          validated.error.issues
            .slice(0, 3)
            .map((issue) => issue.path.join('.') || 'root')
            .join('、'),
      );
    const report = validated.data;
    if (reuseReportId) {
      const previous = this.repository.getAcquisitionRecord(caseId, reuseReportId);
      if (previous?.sha256 === file.sha256) return previous;
    }
    const record: AcquisitionRecord = {
      id: this.id(),
      caseId,
      hostname: report.host.hostname,
      tool: report.tool,
      importedAt: this.now(),
      sourceName: file.name,
      sourcePath: file.sourcePath,
      sha256: file.sha256,
      started: report.started,
      finished: report.finished,
      processCount: report.processes.length,
      findingCount: report.findings.length,
      errorCount: report.errors.length,
      logGaps: report.log_gaps.length,
    };
    this.repository.insertAcquisition(record, file.raw);
    return record;
  }
  get(caseId: string, reportId: string) {
    const found = this.repository.getAcquisition(caseId, reportId);
    if (!found) throw new AppError('REPORT_NOT_FOUND', '该案件下没有这份报告');
    return {
      record: found.record,
      report: parseLosslessJson(found.raw.replace(/^\uFEFF/, '')) as Record<string, unknown>,
    };
  }
}
