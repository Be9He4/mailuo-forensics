import { assistantResult, type AssistantKind, type AssistantRow } from '@contracts';
import { assistantIndicators } from '@domain/assistant-indicators';
import type { AssistantProviderPort } from '@domain/ports';

// This provider has no filesystem, client, configuration or network dependency.
export class LocalAssistant implements AssistantProviderPort {
  readonly destination = '';
  prepare(kind: AssistantKind, rows: AssistantRow[]) {
    return JSON.stringify({ kind, rows });
  }
  async generate(body: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const { kind, rows } = JSON.parse(body) as { kind: AssistantKind; rows: AssistantRow[] };
    const items = rows.map((r) => {
      const indicator = assistantIndicators(r.label + ' ' + r.snippet).length > 0;
      const focus =
        kind === 'candidates'
          ? r.category === 'correlation'
            ? 'correlation'
            : indicator
              ? 'indicator'
              : 'observation'
          : kind === 'tasks'
            ? r.category === 'correlation'
              ? 'compare-sources'
              : r.caveat || !r.itemIds.length
                ? 'check-coverage'
                : 'verify-source'
            : r.caveat && r.category === 'correlation'
              ? 'limitations'
              : 'observations';
      return { focus, evidenceItemIds: r.itemIds, sourceRefs: [r.key] };
    });
    return {
      result: assistantResult.parse({ kind, items }),
      model: 'offline-local',
      providerVersion: 'rules/1',
    };
  }
}
