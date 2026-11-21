import type { CaseRecord } from '@contracts';
import type { CaseRepository } from '@domain/ports';
import { AppError } from '@domain/errors';

export class CaseService {
  constructor(
    private readonly repository: CaseRepository,
    private readonly id: () => string,
    private readonly now: () => string,
  ) {}
  create(name: string): CaseRecord {
    const record = { id: this.id(), name, createdAt: this.now() };
    this.repository.insertCase(record);
    return record;
  }
  rename(id: string, name: string): CaseRecord {
    const record = this.require(id);
    this.repository.renameCase(id, name);
    return { ...record, name };
  }
  require(id: string): CaseRecord {
    const record = this.repository.getCase(id);
    if (!record) throw new AppError('CASE_NOT_FOUND', '案件不存在');
    return record;
  }
  setArchived(id: string, archived: boolean): CaseRecord {
    const record = this.require(id);
    if (Boolean(record.archivedAt) !== archived)
      this.repository.setCaseArchivedAt(id, archived ? this.now() : null);
    return this.require(id);
  }
}
