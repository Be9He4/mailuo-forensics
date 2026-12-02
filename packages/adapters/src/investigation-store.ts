import { investigationDocument, type InvestigationDocument } from '@contracts';
import type { InvestigationStorePort } from '@domain/ports';
import { AtomicCaseDocument } from './atomic-case-document';
import type { CheckReparsePoints } from './wininspect-worker-artifacts';

export class WorkspaceInvestigationStore
  extends AtomicCaseDocument<InvestigationDocument>
  implements InvestigationStorePort
{
  constructor(root: string, check?: CheckReparsePoints) {
    super(
      root,
      {
        prefix: 'investigation',
        code: 'INVESTIGATION',
        label: '调查工作区',
        schema: investigationDocument,
        empty: (caseId) => ({
          version: 1,
          caseId,
          items: [],
          retiredItems: [],
          notes: [],
          tags: [],
          reports: [],
          view: { tab: 'basket' },
        }),
      },
      check,
    );
  }
}
