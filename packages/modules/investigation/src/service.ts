import type {
  AssistantProvenance,
  InvestigationCapture,
  InvestigationChange,
  InvestigationDocument,
  InvestigationItem,
  InvestigationLanding,
  InvestigationSource,
  ReportExportReceipt,
} from '@contracts';
import { invariant } from '@domain/errors';
import type { CaseLookup, InvestigationStorePort } from '@domain/ports';

type Resolved = { capture: InvestigationCapture; landing: InvestigationLanding };

export class InvestigationService {
  constructor(
    private readonly cases: CaseLookup,
    private readonly store: InvestigationStorePort,
    private readonly resolve: (
      caseId: string,
      target: InvestigationSource,
      preview: boolean,
    ) => Promise<Resolved>,
    private readonly id: () => string,
    private readonly now: () => string,
  ) {}
  get(caseId: string) {
    invariant(this.cases.getCase(caseId), 'CASE_NOT_FOUND', '案件不存在');
    return this.store.read(caseId);
  }
  async locate(caseId: string, itemId: string) {
    const doc = await this.get(caseId);
    const item = [...doc.items, ...doc.retiredItems].find((x) => x.id === itemId);
    invariant(item, 'INVESTIGATION_ITEM_NOT_FOUND', '该调查引用不在当前案件，或已移除');
    if (item.target.kind === 'synthesis') {
      invariant(item.synthesis, 'INVESTIGATION_CORRUPT', '综合研判引用缺少快照');
      return { kind: 'synthesis' as const, itemId: item.id, citation: item.synthesis };
    }
    const { capture, landing } = await this.resolve(caseId, item.target, true);
    invariant(
      capture.sourceDigest === item.sourceDigest,
      'INVESTIGATION_SOURCE_CHANGED',
      '原记录与加入调查篮时不一致，不能自动定位',
    );
    return landing;
  }
  async change(caseId: string, change: InvestigationChange) {
    invariant(this.cases.getCase(caseId), 'CASE_NOT_FOUND', '案件不存在');
    const resolved =
      change.kind === 'add' ? await this.resolve(caseId, change.target, false) : undefined;
    return this.store.update(caseId, (doc) => {
      const now = this.now();
      const checkTags = (ids: string[]) =>
        invariant(
          ids.every((id) => doc.tags.some((t) => t.id === id)),
          'INVESTIGATION_TAG_NOT_FOUND',
          '所选标签不存在，请刷新后重试',
        );
      switch (change.kind) {
        case 'add':
          return this.append(doc, change.target, resolved!.capture, now);
        case 'item-tags':
        case 'remove-item': {
          const item = doc.items.find((x) => x.id === change.id);
          invariant(item, 'INVESTIGATION_ITEM_NOT_FOUND', '调查条目不存在');
          if (change.kind === 'remove-item') {
            invariant(
              !doc.notes.some((n) => n.itemIds.includes(change.id)),
              'INVESTIGATION_ITEM_IN_USE',
              '请先在调查笔记中解除此引用',
            );
            const cited = doc.reports.some((x) => x.itemIds.includes(item.id));
            invariant(
              !cited || doc.retiredItems.length < 2000,
              'INVESTIGATION_LIMIT',
              '历史回跳引用已达 2000 条，不能移除此引用',
            );
            return {
              ...doc,
              items: doc.items.filter((x) => x.id !== change.id),
              retiredItems: cited
                ? [...doc.retiredItems, { ...item, tagIds: [] }]
                : doc.retiredItems,
            };
          }
          checkTags(change.tagIds);
          return {
            ...doc,
            items: doc.items.map((x) => (x.id === change.id ? { ...x, tagIds: change.tagIds } : x)),
          };
        }
        case 'save-note': {
          checkTags(change.note.tagIds);
          invariant(
            change.note.itemIds.every((id) => doc.items.some((x) => x.id === id)),
            'INVESTIGATION_ITEM_NOT_FOUND',
            '所选调查条目不存在',
          );
          const old = doc.notes.find((n) => n.id === change.id);
          if (!change.id) {
            invariant(doc.notes.length < 500, 'INVESTIGATION_LIMIT', '最多保存 500 篇调查笔记');
            return {
              ...doc,
              notes: [
                ...doc.notes,
                { ...change.note, id: this.id(), createdAt: now, updatedAt: now, history: [] },
              ],
            };
          }
          invariant(old, 'INVESTIGATION_NOTE_NOT_FOUND', '笔记不存在');
          const fields = (['title', 'markdown', 'itemIds', 'tagIds'] as const).filter(
            (k) => JSON.stringify(old[k]) !== JSON.stringify(change.note[k]),
          );
          if (!fields.length) return doc;
          const next = {
            ...old,
            ...change.note,
            updatedAt: now,
            history: [...old.history, { at: now, fields }].slice(-24),
          };
          return { ...doc, notes: doc.notes.map((n) => (n.id === old.id ? next : n)) };
        }
        case 'remove-note':
          invariant(
            doc.notes.some((n) => n.id === change.id),
            'INVESTIGATION_NOTE_NOT_FOUND',
            '笔记不存在',
          );
          return { ...doc, notes: doc.notes.filter((n) => n.id !== change.id) };
        case 'save-tag': {
          const key = (name: string) => name.normalize('NFKC').toLowerCase();
          invariant(
            !doc.tags.some((x) => x.id !== change.id && key(x.name) === key(change.tag.name)),
            'INVESTIGATION_TAG_DUPLICATE',
            '已有同名案件标签',
          );
          if (!change.id) {
            invariant(doc.tags.length < 128, 'INVESTIGATION_LIMIT', '最多保存 128 个案件标签');
            return { ...doc, tags: [...doc.tags, { ...change.tag, id: this.id() }] };
          }
          invariant(
            doc.tags.some((t) => t.id === change.id),
            'INVESTIGATION_TAG_NOT_FOUND',
            '标签不存在',
          );
          return {
            ...doc,
            tags: doc.tags.map((t) => (t.id === change.id ? { ...t, ...change.tag } : t)),
          };
        }
        case 'remove-tag':
          checkTags([change.id]);
          invariant(
            ![...doc.notes, ...doc.items].some((x) => x.tagIds.includes(change.id)),
            'INVESTIGATION_TAG_IN_USE',
            '请先解除笔记及调查条目上的该标签',
          );
          return { ...doc, tags: doc.tags.filter((t) => t.id !== change.id) };
        case 'view':
          return doc.view.tab === change.view.tab ? doc : { ...doc, view: change.view };
      }
    });
  }
  /** Only trusted application services may freeze derived observations into the basket. */
  async addRecords(caseId: string, targets: InvestigationSource[], signal?: AbortSignal) {
    invariant(this.cases.getCase(caseId), 'CASE_NOT_FOUND', '案件不存在');
    const captures: InvestigationCapture[] = [];
    for (const target of targets) {
      signal?.throwIfAborted();
      captures.push((await this.resolve(caseId, target, false)).capture);
    }
    return this.store.update(caseId, (doc) => {
      signal?.throwIfAborted();
      const now = this.now();
      return targets.reduce(
        (current, target, i) => this.append(current, target, captures[i]!, now),
        doc,
      );
    });
  }
  addSynthesis(
    caseId: string,
    target: Extract<InvestigationSource, { kind: 'synthesis' }>,
    capture: InvestigationCapture,
  ) {
    invariant(this.cases.getCase(caseId), 'CASE_NOT_FOUND', '案件不存在');
    return this.store.update(caseId, (doc) => this.append(doc, target, capture, this.now()));
  }
  private append(
    doc: InvestigationDocument,
    target: InvestigationSource,
    capture: InvestigationCapture,
    now: string,
  ): InvestigationDocument {
    const { caseId } = doc;
    const existing = doc.items.find((x) => JSON.stringify(x.target) === JSON.stringify(target));
    if (existing) {
      invariant(
        existing.sourceDigest === capture.sourceDigest,
        'INVESTIGATION_SOURCE_CHANGED',
        '同一引用的来源已变更，原有条目保留',
      );
      return doc;
    }
    invariant(doc.items.length < 2000, 'INVESTIGATION_LIMIT', '调查篮最多保存 2000 条引用');
    const retired = doc.retiredItems.find(
      (x) =>
        JSON.stringify(x.target) === JSON.stringify(target) &&
        x.sourceDigest === capture.sourceDigest,
    );
    return {
      ...doc,
      retiredItems: doc.retiredItems.filter((x) => x.id !== retired?.id),
      items: [
        ...doc.items,
        {
          ...capture,
          target: target,
          id: retired?.id ?? this.id(),
          caseId,
          addedAt: now,
          tagIds: [],
        },
      ],
    };
  }
  addReviewedNote(
    caseId: string,
    input: {
      title: string;
      text: string;
      itemIds: string[];
      stamps: [string, string][];
      assistant: AssistantProvenance;
    },
  ) {
    return this.store.update(caseId, (doc) => {
      const stamps = new Map(input.stamps);
      invariant(
        input.itemIds.length &&
          input.itemIds.every((id) =>
            doc.items.some((r) => r.id === id && stamps.get(id) === r.sourceDigest),
          ),
        'ASSISTANT_UNGROUNDED',
        '调查篮引用已移除或变化，不能写入笔记',
      );
      invariant(doc.notes.length < 500, 'INVESTIGATION_LIMIT', '最多保存 500 篇调查笔记');
      const now = input.assistant.reviewedAt;
      return {
        ...doc,
        notes: [
          ...doc.notes,
          {
            id: input.assistant.draftId,
            title: input.title,
            markdown: input.text,
            itemIds: input.itemIds,
            tagIds: [],
            createdAt: now,
            updatedAt: now,
            history: [],
            origin: 'assistant-reviewed',
            assistant: input.assistant,
          },
        ],
      };
    });
  }
  recordExport(
    receipt: ReportExportReceipt,
    published: InvestigationItem[],
  ): Promise<InvestigationDocument> {
    return this.store.update(receipt.caseId, (doc) => {
      const reports = [receipt, ...doc.reports].slice(0, 250);
      const cited = new Set(reports.flatMap((x) => x.itemIds));
      const retiredItems = doc.retiredItems.filter((x) => cited.has(x.id));
      const known = new Set([...doc.items, ...retiredItems].map((x) => x.id));
      for (const item of published)
        if (cited.has(item.id) && !known.has(item.id)) retiredItems.push({ ...item, tagIds: [] });
      return { ...doc, reports, retiredItems };
    });
  }
}
