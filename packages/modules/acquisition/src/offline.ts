import type { WiOfflineAction } from '@contracts';
import type { AcquisitionRepository, ReportOfflinePort } from '@domain/ports';
import { invariant } from '@domain/errors';

export class OfflineReportService {
  constructor(
    private readonly repository: Pick<AcquisitionRepository, 'getAcquisition'>,
    private readonly offline: ReportOfflinePort,
  ) {}

  run(caseId: string, reportId: string, action: WiOfflineAction) {
    const saved = this.repository.getAcquisition(caseId, reportId);
    invariant(saved, 'REPORT_NOT_FOUND', '该案件下没有这份报告');
    return action.kind === 'analyze'
      ? this.offline.run(saved.raw, saved.record.sha256, action, { caseId, reportId })
      : this.offline.run(saved.raw, saved.record.sha256, action);
  }
}
