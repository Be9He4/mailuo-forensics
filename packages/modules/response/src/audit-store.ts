import { wiResponseAuditEntrySchema, type WiResponseAuditRead } from '@contracts';
import { AppError, invariant } from '@domain/errors';
import type { ResponseAuditPort } from './approval';

export interface ResponseAuditFile {
  readonly source: string;
  appendLine(line: string): Promise<void>;
  readText(): Promise<string | null>;
}

export class ResponseAuditStore implements ResponseAuditPort {
  constructor(private readonly file: ResponseAuditFile) {}

  append(input: Parameters<ResponseAuditPort['append']>[0]) {
    const entry = wiResponseAuditEntrySchema.parse({ ...input, runId: input.receipt.runId });
    return this.file.appendLine(JSON.stringify(entry) + '\n');
  }

  async read(runId?: string): Promise<WiResponseAuditRead> {
    const source = this.file.source;
    const raw = await this.file.readText();
    if (raw === null) return { source, integrity: 'missing', entries: [] };
    invariant(raw.endsWith('\n'), 'WI_RESPONSE_AUDIT_CORRUPT', '处置审计缺少完整的末行。');
    const ids = new Set<string>();
    const entries = raw
      .slice(0, -1)
      .split('\n')
      .map((line, index) => {
        try {
          const entry = wiResponseAuditEntrySchema.parse(JSON.parse(line));
          if (ids.has(entry.runId)) throw new Error('runId 重复');
          ids.add(entry.runId);
          return entry;
        } catch {
          throw new AppError('WI_RESPONSE_AUDIT_CORRUPT', `处置审计第 ${index + 1} 行无效。`);
        }
      });
    return {
      source,
      integrity: 'structurally-verified',
      entries: runId ? entries.filter((entry) => entry.runId === runId) : entries,
    };
  }
}
