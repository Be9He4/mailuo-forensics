import { assistantDocument, type AssistantDocument } from '@contracts';
import type { AssistantStorePort } from '@domain/ports';
import { AtomicCaseDocument } from './atomic-case-document';
export class WorkspaceAssistantStore
  extends AtomicCaseDocument<AssistantDocument>
  implements AssistantStorePort
{
  constructor(root: string) {
    super(root, {
      prefix: 'assistant',
      code: 'ASSISTANT',
      label: '智能辅助草稿',
      schema: assistantDocument,
      empty: (caseId) => ({ version: 1, caseId, batches: [], transmissions: [] }),
    });
  }
}
