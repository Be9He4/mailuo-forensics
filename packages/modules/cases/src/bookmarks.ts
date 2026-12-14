import type { AppRequest, BookmarkLocation } from '@contracts';
import type { NativeEvidencePort, WorkspaceRepository } from '@domain/ports';
import { invariant } from '@domain/errors';
import { fingerprintKey } from '@domain/source-fingerprint';
import type { EvidenceService } from '@modules/evidence';
import type { SearchService } from '@modules/search';

type Save = Extract<AppRequest, { operation: 'bookmarks.save' }>;

export class BookmarkService {
  constructor(
    private repository: WorkspaceRepository,
    private evidence: EvidenceService,
    private searches: SearchService,
    private native: NativeEvidencePort,
    private id: () => string,
    private now: () => string,
  ) {}

  list(caseId: string) {
    invariant(this.repository.getCase(caseId), 'CASE_NOT_FOUND', '案件不存在');
    return this.repository.listBookmarks(caseId);
  }
  exportSelection(caseId: string, bookmarkIds: readonly string[]) {
    const record = this.repository.getCase(caseId);
    invariant(record, 'CASE_NOT_FOUND', '案件不存在');
    const ids = new Set(bookmarkIds);
    const items = this.repository.listBookmarks(caseId).filter((item) => ids.has(item.id));
    invariant(
      items.length === ids.size && items.length > 0,
      'BOOKMARK_SELECTION_CHANGED',
      '所选书签有变动，请刷新后重新选择',
    );
    return { caseId, caseName: record.name, generatedAt: this.now(), items };
  }
  private get(caseId: string, id: string) {
    const bookmark = this.repository.getBookmark(caseId, id);
    invariant(bookmark, 'BOOKMARK_NOT_FOUND', '本案件中没有该书签');
    return bookmark;
  }
  private async source(caseId: string, evidenceId: string) {
    const record = this.evidence.require(evidenceId);
    invariant(record.caseId === caseId, 'CASE_EVIDENCE', '书签检材不属于此案件');
    invariant(!record.detachedAt, 'EVIDENCE_DETACHED', '检材已移除登记，请先恢复原登记');
    invariant(record.kind === 'native', 'BOOKMARK_UNSUPPORTED', '仅支持原生检材原始视图');
    const prepared = await this.evidence.prepared(evidenceId);
    invariant(prepared.sourceFingerprint, 'EVIDENCE_IDENTITY_UNKNOWN', '缺少检材源指纹');
    return { ...prepared, sourceFingerprint: prepared.sourceFingerprint };
  }
  async save({ caseId, evidenceId, target, note }: Save) {
    const record = await this.source(caseId, evidenceId);
    invariant(
      typeof this.native.bookmarkFile === 'function',
      'BOOKMARK_UNSUPPORTED',
      '引擎不支持文件书签',
    );
    let nodeId: string;
    if (target.kind === 'searchHit') {
      const run = this.repository.getSearch(target.searchId);
      invariant(
        run?.caseId === caseId && run.evidenceId === evidenceId,
        'SEARCH_NOT_FOUND',
        '搜索命中不属于此检材',
      );
      nodeId = (await this.searches.locate(target.searchId, target.hit)).node.path;
    } else {
      nodeId = target.nodeId;
    }
    const { file } = await this.native.bookmarkFile(record, nodeId);
    const now = this.now();
    const saved = this.repository.insertBookmark({
      id: this.id(),
      caseId,
      evidenceId,
      evidenceName: record.name,
      detached: false,
      file,
      sourceFingerprint: record.sourceFingerprint,
      note,
      createdAt: now,
      updatedAt: now,
    });
    invariant(
      JSON.stringify(saved.file) === JSON.stringify(file) &&
        fingerprintKey(saved.sourceFingerprint) === fingerprintKey(record.sourceFingerprint),
      'BOOKMARK_SOURCE_CHANGED',
      '此节点已有书签，但来源已变化；原书签保留',
    );
    return saved;
  }
  note(caseId: string, id: string, note: string) {
    const record = { ...this.get(caseId, id), note, updatedAt: this.now() };
    this.repository.updateBookmark(record);
    return record;
  }
  remove(caseId: string, id: string) {
    this.get(caseId, id);
    this.repository.removeBookmark(caseId, id);
    return { removed: true };
  }
  async locate(caseId: string, evidenceId: string, id: string): Promise<BookmarkLocation> {
    const bookmark = this.get(caseId, id);
    invariant(bookmark.evidenceId === evidenceId, 'BOOKMARK_NOT_FOUND', '书签不属于此检材');
    const record = await this.source(caseId, evidenceId);
    invariant(
      fingerprintKey(record.sourceFingerprint) === fingerprintKey(bookmark.sourceFingerprint),
      'BOOKMARK_SOURCE_CHANGED',
      '登记来源与书签记录不一致',
    );
    invariant(
      typeof this.native.bookmarkFile === 'function',
      'BOOKMARK_UNSUPPORTED',
      '引擎不支持文件书签',
    );
    const { node, preview } = await this.native.bookmarkFile(
      record,
      bookmark.file.nodeId,
      bookmark.file,
    );
    return { caseId, evidenceId, node, preview };
  }
}
