import type { OperationReply as Reply } from '@contracts';
import {
  assistantBatch,
  assistantLabels,
  assistantResult,
  reportTemplateLabels,
  type AssistantRequest,
  type AssistantBatch,
  type AssistantConfig,
  type AssistantDocument,
  type AssistantKind,
  type AssistantPreview,
  type AssistantProvenance,
  type AssistantResult,
  type AssistantRow,
  type InvestigationDocument,
} from '@contracts';
import { assistantIndicators } from '@domain/assistant-indicators';
import { invariant } from '@domain/errors';
import type { AssistantProviderPort, AssistantStorePort } from '@domain/ports';

type Unit = AssistantResult['items'][number];
type Review = Extract<AssistantRequest, { operation: 'assistant.review' }>;
type Dependencies = {
  read: (caseId: string) => Promise<InvestigationDocument>;
  note: (
    caseId: string,
    note: {
      title: string;
      text: string;
      itemIds: string[];
      stamps: AssistantBatch['stamps'];
      assistant: AssistantProvenance;
    },
  ) => Promise<void>;
  store: AssistantStorePort;
  provider: (config: AssistantConfig, key?: string) => AssistantProviderPort;
  id: () => string;
  now: () => string;
  digest: (value: string) => string;
};
const kinds = { basket: '调查篮', correlation: '跨检材关联', note: '调查笔记', report: '报告摘要' };
const excerpt = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max - 1) + '…');
export function assistantSources(doc: InvestigationDocument): AssistantRow[] {
  return [
    ...doc.items.map(
      (r): AssistantRow => ({
        key: 'item:' + r.id,
        category:
          r.target.kind === 'synthesis' && !r.target.entry.startsWith('event:')
            ? 'correlation'
            : 'basket',
        label: excerpt(r.title, 200),
        snippet: excerpt(r.summary, 700),
        itemIds: [r.id],
        caveat: excerpt(r.synthesis?.flags.join('；') || r.ref.limitation || '', 240),
      }),
    ),
    ...doc.notes.map(
      (n): AssistantRow => ({
        key: 'note:' + n.id,
        category: 'note',
        label: excerpt(n.title, 200),
        snippet: excerpt(n.markdown, 700),
        itemIds: n.itemIds,
        caveat: '人工笔记，须核对所引原记录。',
      }),
    ),
    ...doc.reports.map(
      (r): AssistantRow => ({
        key: 'report:' + r.id,
        category: 'report',
        label: reportTemplateLabels[r.template],
        snippet: `生成于 ${r.generatedAt}，包含 ${r.itemIds.length} 条引用。`,
        itemIds: r.itemIds,
        caveat: '报告历史摘要，不含报告正文。',
      }),
    ),
  ];
}
export function groundingCheck(
  unit: Pick<Unit, 'sourceRefs' | 'evidenceItemIds'>,
  rows: AssistantRow[],
) {
  const cited = unit.sourceRefs.map((key) => rows.find((r) => r.key === key));
  const expected = new Set(cited.flatMap((r) => r?.itemIds ?? []));
  return cited.length > 0 &&
    cited.every((r) => r && r.itemIds.length > 0) &&
    expected.size > 0 &&
    unit.evidenceItemIds.every((id) => expected.has(id)) &&
    [...expected].every((id) => unit.evidenceItemIds.includes(id))
    ? 'grounded'
    : 'ungrounded';
}
const prose: Record<Unit['focus'], [string, string]> = {
  observation: ['记录线索', '可从以下已保存记录核对本条线索：'],
  indicator: ['指标线索', '所选摘要中的指标需要与原记录逐项核对：'],
  correlation: ['关联候选', '对照关联依据和限制，再判断各来源是否指向同一对象：'],
  'verify-source': ['核对原记录', '打开引用的原记录，核对对象、时间及定位依据：'],
  'compare-sources': ['对照关联来源', '分别打开关联中的来源，记录一致与冲突之处：'],
  'check-coverage': ['补查证据缺口', '检查所选记录能否提供独立佐证；将缺失来源列入调查笔记：'],
  observations: ['调查观察', '所选材料记录如下：'],
  limitations: ['依据与限制', '本段只涉及所选来源。复核时应保留以下记录的限制：'],
};
type Pending = {
  preview: AssistantPreview;
  rows: AssistantRow[];
  snapshotDigest: string;
  token?: string;
  client: AssistantProviderPort;
  stamps: AssistantBatch['stamps'];
};
export class AssistantService {
  private config: AssistantConfig = { provider: 'offline-deterministic' };
  private client: AssistantProviderPort;
  private previews = new Map<string, Pending>();
  private runs = new Map<string, { caseId: string; abort: AbortController }>();
  constructor(private readonly d: Dependencies) {
    this.client = d.provider(this.config);
  }
  private readonly active = new Set<Promise<unknown>>();
  invoke(request: AssistantRequest) {
    const job = this.dispatch(request);
    this.active.add(job);
    return job.finally(() => this.active.delete(job));
  }
  async close() {
    this.clear();
    await Promise.allSettled(this.active);
    this.previews.clear();
  }
  private async dispatch(r: AssistantRequest) {
    switch (r.operation) {
      case 'assistant.settings':
        return this.settings() satisfies Reply<typeof r.operation>;
      case 'assistant.configure':
        return this.configure(r.config, r.apiKey) satisfies Reply<typeof r.operation>;
      case 'assistant.get':
        return this.get(r.caseId) satisfies Reply<typeof r.operation>;
      case 'assistant.preview':
        return this.preview(r.caseId, r.kind, r.keys, r.redact) satisfies Reply<typeof r.operation>;
      case 'assistant.confirm':
        return this.confirm(r.caseId, r.previewId, r.sha256) satisfies Reply<typeof r.operation>;
      case 'assistant.generate':
        return this.generate(r.caseId, r.previewId, r.token) satisfies Reply<typeof r.operation>;
      case 'assistant.cancel':
        this.cancel(r.caseId, r.previewId);
        return {} satisfies Reply<typeof r.operation>;
      case 'assistant.review':
        return this.review(r) satisfies Reply<typeof r.operation>;
    }
  }
  settings() {
    return this.config;
  }
  configure(config: AssistantConfig, apiKey?: string) {
    const client = this.d.provider(config, apiKey);
    this.clear();
    this.client = client;
    this.config = config;
    return this.settings();
  }
  clear(caseId?: string) {
    if (caseId) this.previews.delete(caseId);
    else this.previews.clear();
    for (const run of this.runs.values()) if (!caseId || run.caseId === caseId) run.abort.abort();
  }
  async get(caseId: string) {
    const [investigation, doc] = await Promise.all([
      this.d.read(caseId),
      this.d.store.read(caseId),
    ]);
    return { rows: assistantSources(investigation), batches: doc.batches, config: this.settings() };
  }
  async preview(caseId: string, kind: AssistantKind, keys: string[], redact: boolean) {
    const config = this.config;
    const doc = await this.d.read(caseId);
    invariant(config === this.config, 'ASSISTANT_CONFIRMATION', '提供方已改变，请重新预览');
    const available = assistantSources(doc);
    const rows = keys.map((key) => available.find((r) => r.key === key));
    invariant(
      keys.length > 0 &&
        keys.length <= 24 &&
        new Set(keys).size === keys.length &&
        rows.every((r): r is AssistantRow => !!r && r.itemIds.length <= 48),
      'ASSISTANT_SCOPE',
      '请选择本案 1–24 条摘要；单条最多引用 48 个调查篮条目',
    );
    const remote = config.provider === 'remote-openai-optin';
    invariant(
      !remote ||
        rows.every((r) => r.category === 'basket' || r.category === 'correlation' || redact),
      'ASSISTANT_SCOPE',
      '远端仅可接收选中的调查篮摘要或脱敏片段',
    );
    const safe = rows.map((r, i) =>
      redact
        ? {
            ...r,
            label: kinds[r.category] + ' ' + (i + 1),
            snippet: '[已隐藏正文]',
            caveat: r.caveat ? '[有来源限制]' : '',
          }
        : r,
    );
    const payload = this.client.prepare(kind, safe);
    const sha256 = this.d.digest(payload);
    const preview = {
      id: this.d.id(),
      caseId,
      kind,
      provider: config.provider,
      endpoint: this.client.destination,
      rows: safe,
      payload,
      bytes: new TextEncoder().encode(payload).length,
      sha256,
      expiresAt: new Date(Date.parse(this.d.now()) + 300_000).toISOString(),
    };
    const referenced = new Set(rows.flatMap((r) => r.itemIds));
    const stamps = [...doc.items, ...doc.retiredItems]
      .filter((r) => referenced.has(r.id))
      .map((r): [string, string] => [r.id, r.sourceDigest]);
    this.previews.set(caseId, {
      preview,
      rows,
      snapshotDigest: this.d.digest(JSON.stringify({ caseId, kind, rows, stamps })),
      client: this.client,
      stamps,
    });
    return preview;
  }
  private pending(caseId: string, id: string) {
    const p = this.previews.get(caseId);
    invariant(
      p && p.preview.id === id && p.preview.expiresAt > this.d.now(),
      'ASSISTANT_CONFIRMATION',
      '预览已失效或已使用，请重新预览',
    );
    return p;
  }
  confirm(caseId: string, id: string, digest: string) {
    const p = this.pending(caseId, id);
    invariant(
      p.preview.provider === 'remote-openai-optin' && digest === p.preview.sha256,
      'ASSISTANT_CONFIRMATION',
      '外发内容与预览不符',
    );
    return { token: (p.token = this.d.id()) };
  }
  cancel(caseId: string, id: string) {
    const run = this.runs.get(id);
    if (run?.caseId === caseId) run.abort.abort();
    if (this.previews.get(caseId)?.preview.id === id) this.previews.delete(caseId);
  }
  async generate(caseId: string, id: string, token?: string) {
    const p = this.pending(caseId, id);
    invariant(
      p.preview.provider !== 'remote-openai-optin' || (!!token && token === p.token),
      'ASSISTANT_CONFIRMATION',
      '尚未确认本次外发',
    );
    this.previews.delete(caseId);
    const abort = new AbortController();
    this.runs.set(id, { caseId, abort });
    const provider = p.preview.provider;
    let audited = false;
    try {
      if (provider !== 'offline-deterministic') {
        await this.d.store.update(caseId, (doc) => {
          invariant(!abort.signal.aborted, 'ASSISTANT_CANCELLED', '已取消生成');
          invariant(doc.transmissions.length < 2000, 'ASSISTANT_SIZE', '本案模型请求记录已达上限');
          return {
            ...doc,
            transmissions: [
              ...doc.transmissions,
              {
                id,
                provider,
                origin: new URL(p.preview.endpoint).origin,
                sha256: p.preview.sha256,
                bytes: p.preview.bytes,
                at: this.d.now(),
                state: 'authorized',
              },
            ],
          };
        });
        audited = true;
      }
      const output = await p.client.generate(p.preview.payload, abort.signal, () => {
        const valid = !!token && p.token === token;
        p.token = undefined;
        return valid;
      });
      const parsed = assistantResult.safeParse(output.result);
      invariant(
        parsed.success && parsed.data.kind === p.preview.kind,
        'ASSISTANT_SCHEMA',
        '输出类型与请求不符',
      );
      const batch: AssistantBatch = assistantBatch.parse({
        id,
        kind: p.preview.kind,
        provider: p.preview.provider,
        model: output.model,
        providerVersion: output.providerVersion,
        snapshotDigest: p.snapshotDigest,
        payloadDigest: p.preview.sha256,
        stamps: p.stamps,
        createdAt: this.d.now(),
        rows: p.rows,
        items: parsed.data.items.map((unit) => {
          const grounding = groundingCheck(unit, p.rows);

          const sources = p.rows.filter((r) => unit.sourceRefs.includes(r.key));
          const indicators = sources.flatMap((r) => assistantIndicators(r.label + ' ' + r.snippet));
          // Model selects an extractive lens; it cannot invent an indicator, a relationship or an action.
          const focus =
            (unit.focus === 'indicator' && !indicators.length) ||
            (unit.focus === 'correlation' && !sources.some((r) => r.category === 'correlation'))
              ? 'observation'
              : unit.focus;
          const [title, lead] = prose[focus];
          const extracted =
            focus === 'indicator'
              ? '文本中出现：' + [...new Set(indicators)].join('、') + '。\n'
              : '';
          const text =
            grounding === 'ungrounded'
              ? '无法在所选材料中完整核对引用。'
              : extracted +
                lead +
                '\n' +
                sources
                  .map(
                    (r) =>
                      '「' +
                      r.label +
                      '」：' +
                      r.snippet +
                      (r.caveat ? '（' + r.caveat + '）' : ''),
                  )
                  .join('\n');
          return {
            id: this.d.id(),
            title,
            text: excerpt(text, 8192),
            sourceRefs: unit.sourceRefs,
            evidenceItemIds: unit.evidenceItemIds,
            status: 'draft',
            grounding,
          };
        }),
      });
      await this.d.store.update(caseId, (doc) => {
        invariant(!abort.signal.aborted, 'ASSISTANT_CANCELLED', '已取消生成');
        invariant(doc.batches.length < 250, 'ASSISTANT_SIZE', '本案已保存 250 批草稿');
        return {
          ...doc,
          batches: [batch, ...doc.batches],
          transmissions: doc.transmissions.map((t) =>
            t.id === id ? { ...t, state: 'completed' } : t,
          ),
        };
      });
      return batch;
    } catch (error) {
      if (audited)
        await this.d.store.update(caseId, (doc) => ({
          ...doc,
          transmissions: doc.transmissions.map((t) =>
            t.id === id ? { ...t, state: abort.signal.aborted ? 'cancelled' : 'failed' } : t,
          ),
        }));
      throw error;
    } finally {
      this.runs.delete(id);
    }
  }
  async review(request: Review) {
    const { caseId, draftId, decision, text } = request;
    return this.d.store.update(caseId, async (doc: AssistantDocument) => {
      const batch = doc.batches.find((b) => b.items.some((x) => x.id === draftId));
      const row = batch?.items.find((x) => x.id === draftId);
      invariant(batch && row?.status === 'draft', 'ASSISTANT_REVIEW', '仅可复核待审草稿');
      const { kind, rows, stamps } = batch;
      invariant(
        batch.snapshotDigest === this.d.digest(JSON.stringify({ caseId, kind, rows, stamps })),
        'ASSISTANT_CORRUPT',
        '固定输入与保存的快照摘要不符，不能复核',
      );
      let reviewedAt = this.d.now();
      // If note publication succeeded before an interrupted draft write, recover the same decision.
      const existing = (await this.d.read(caseId)).notes.find(
        (n) => n.assistant?.draftId === draftId,
      );
      if (existing) {
        invariant(
          decision === 'accepted',
          'ASSISTANT_REVIEW',
          '该草稿已写入笔记，请采纳以恢复复核状态',
        );
        reviewedAt = existing.assistant!.reviewedAt;
      } else if (decision === 'accepted') {
        invariant(
          row.grounding === 'grounded' && groundingCheck(row, batch.rows) === 'grounded',
          'ASSISTANT_UNGROUNDED',
          '引用不属于本次固定快照，不能采纳',
        );
        await this.d.note(caseId, {
          title: assistantLabels[batch.kind] + ' · ' + row.title,
          text,
          itemIds: [...new Set(row.evidenceItemIds)],
          stamps: batch.stamps,
          assistant: {
            draftId,
            provider: batch.provider,
            model: batch.model,
            providerVersion: batch.providerVersion,
            snapshotDigest: batch.snapshotDigest,
            reviewedAt,
          },
        });
      }
      row.reviewedText = existing ? excerpt(existing.markdown, 8192) : text;
      row.status = decision;
      row.reviewedAt = reviewedAt;
      return { ...doc };
    });
  }
}
