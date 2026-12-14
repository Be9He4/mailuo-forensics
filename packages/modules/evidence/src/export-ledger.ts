import type {
  BatchResult,
  DirectoryExportRecord,
  ExportItem,
  ExportSection,
  ExportRow,
} from '@contracts';
import type { ExportStorePort } from '@domain/ports';
import { AppError, errorMessage } from '@domain/errors';

// Keep native reads outside SQLite transactions. Only the current enumeration page
// and a possible unsaved terminal item need to survive in the JS heap.
export class ExportLedger {
  readonly counts = { items: 0, directories: 0, issues: 0 };
  private pending: Record<ExportSection, ExportRow[]> = { items: [], directories: [], issues: [] };
  private failed?: ExportItem;
  constructor(
    private store: ExportStorePort,
    private id: string,
    evidenceId: string,
    baseline: unknown,
  ) {
    store.begin(id, evidenceId, baseline);
  }
  add(section: ExportSection, row: ExportRow) {
    this.pending[section].push(row);
    this.counts[section]++;
    if (this.pending[section].length >= 500) this.flush();
  }
  flush() {
    for (const key of ['items', 'directories', 'issues'] as const) {
      const rows = this.pending[key];
      if (!rows.length) continue;
      try {
        this.store.append(this.id, key, this.counts[key] - rows.length, rows);
      } catch (error) {
        throw new AppError('EXPORT_INDEX', '批次明细写入失败：' + errorMessage(error));
      }
      this.pending[key] = [];
    }
  }
  fail(item: ExportItem) {
    this.failed = item;
    // Even if SQLite itself became unwritable, the output manifest must describe
    // the exported file, not claim it never started.
    try {
      this.store.append(this.id, 'items', item.index, [item]);
    } catch (error) {
      item.error += '；批次明细写入失败：' + errorMessage(error);
    }
  }
  private *manifestItems(legacy: boolean) {
    let count = 0;
    for (const saved of this.store.items(this.id, legacy)) {
      const item = this.failed?.index === saved.index ? this.failed : saved;
      count++;
      if (!legacy && item.operation) {
        const { baseline: _baseline, ...fields } = item.operation;
        yield { ...item, operation: { ...fields, baselineRef: 'root' } };
      } else yield item;
    }
    if (count !== this.counts.items) throw new AppError('EXPORT_INDEX', '批次明细不完整');
  }
  sections(legacy: boolean, directory: boolean) {
    this.flush();
    return {
      items: this.manifestItems(legacy),
      ...(directory
        ? {
            directories: this.store.rows(this.id, 'directories'),
            issues: this.store.rows(this.id, 'issues'),
          }
        : {}),
    };
  }
  finish(result: BatchResult, directory?: DirectoryExportRecord) {
    this.flush();
    this.store.finish(this.id, result, directory);
  }
}
