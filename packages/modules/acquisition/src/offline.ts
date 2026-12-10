import type { WiOfflineAction } from '@contracts';
import type { AcquisitionRepository, ReportOfflinePort } from '@domain/ports';
import { invariant } from '@domain/errors';

export class OfflineReportService {
  constructor(
    private readonly repository: Pick<AcquisitionRepository, 'getAcquisition'>,
    private readonly offline: ReportOfflinePort,
  ) {}

  run<A extends WiOfflineAction>(
    caseId: string,
    reportId: string,
    action: A,
    signal?: AbortSignal,
  ): Promise<Extract<import('@contracts').WiOfflineResult, { kind: A['kind'] }>>;
  run(caseId: string, reportId: string, action: WiOfflineAction, signal?: AbortSignal) {
    const saved = this.repository.getAcquisition(caseId, reportId);
    invariant(saved, 'REPORT_NOT_FOUND', '该案件下没有这份报告');
    if (action.kind !== 'analyze') return this.offline.run(saved.raw, saved.record.sha256, action);
    const owner = { caseId, reportId };
    return signal
      ? this.offline.run(saved.raw, saved.record.sha256, action, owner, signal)
      : this.offline.run(saved.raw, saved.record.sha256, action, owner);
  }
}
