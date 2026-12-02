import {
  caseTagLabels,
  investigationReportSectionLabels,
  reportExportReceipt,
  reportTemplateLabels,
  templateSections,
  type CaseRecord,
  type EvidenceRecord,
  type AcquisitionRecord,
  type DeliveryInfo,
  type InvestigationDocument,
  type InvestigationItem,
  type ReportExportRequest,
  type ReportExportReceipt,
  type WiMarksDocument,
} from '@contracts';
import { AppError, invariant } from '@domain/errors';
import type { ReportArtifact, ReportOutputPort } from '@domain/ports';

type ReportSection = keyof typeof investigationReportSectionLabels;
type ReportInputs = {
  record: CaseRecord;
  evidence: EvidenceRecord[];
  workspace: InvestigationDocument;
  wi?: { record: AcquisitionRecord; marks: WiMarksDocument['marks'] }[];
  delivery?: { summary: DeliveryInfo; gaps: string[] };
};
export function reportSectionsFor(request: ReportExportRequest): readonly ReportSection[] {
  return [...new Set(request.sections ?? templateSections[request.template])];
}
const warnings = [
  '检材及已导入原报告均为只读。本报告基于生成时已登记的记录与人工笔记，不重新扫描或验证原件。',
  '采集可能不完整。无记录、无报错或未提供日志缺口，不代表未发生事件或采集完整。',
  '显示时间是派生值；原始时间、角色和来源依据独立保存。未提供的时区不推定为 UTC。',
];
const quote = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const json = (value: unknown) => JSON.stringify(value, null, 2);
const code = (value: unknown) => `<pre>${quote(json(value))}</pre>`;
// Report citations never interpolate arbitrary targets into href.
const anchor = (id: string) => 'ref-' + id;
export const citationCode = (caseId: string, itemId: string) => `mailuo-ref:${caseId}/${itemId}`;

export function makeReport(
  request: ReportExportRequest,
  input: ReportInputs,
  id: string,
  generatedAt: string,
) {
  const selected = request.itemIds === undefined ? undefined : new Set(request.itemIds);
  const items = input.workspace.items.filter((item) => !selected || selected.has(item.id));
  invariant(
    !selected || items.length === selected.size,
    'REPORT_SELECTION_CHANGED',
    '所选调查条目已变动，请刷新后重选',
  );
  const itemIds = new Set(items.map((x) => x.id));
  const sections = [...reportSectionsFor(request)];
  const notes = input.workspace.notes
    .filter(
      (note) =>
        !selected || !note.itemIds.length || note.itemIds.some((itemId) => itemIds.has(itemId)),
    )
    .map((n) => ({
      ...n,
      itemIds: n.itemIds.filter((itemId) => itemIds.has(itemId)),
      omittedReferences: n.itemIds.filter((itemId) => !itemIds.has(itemId)).length,
    }));
  // A note's selected references always have a destination, even if the user excluded the general ledger.
  const references = items.filter(
    (item) =>
      sections.includes('references') ||
      (sections.includes('notes') && notes.some((n) => n.itemIds.includes(item.id))),
  );
  if (references.length && !sections.includes('references')) sections.push('references');
  const tagName = (tagId: string) =>
    input.workspace.tags.find((tag) => tag.id === tagId)?.name ?? tagId;
  const data = {
    version: 1,
    id,
    generatedAt,
    template: request.template,
    title: reportTemplateLabels[request.template],
    case: input.record,
    warnings,
    sections,
    evidence: sections.includes('evidence')
      ? input.evidence.map((x) => ({ ...x, readOnly: true }))
      : undefined,
    references: sections.includes('references')
      ? references.map((x) => ({
          ...x,
          tags: x.tagIds.map(tagName),
          citation: citationCode(request.caseId, x.id),
        }))
      : undefined,
    notes: sections.includes('notes')
      ? notes.map((x) => ({ ...x, tags: x.tagIds.map(tagName) }))
      : undefined,
    tags: sections.includes('tags') ? input.workspace.tags : undefined,
    wi: sections.includes('wi') ? input.wi : undefined,
    delivery: sections.includes('delivery') ? input.delivery : undefined,
  };
  return data;
}
type Report = ReturnType<typeof makeReport>;

function plainMarkdown(content: string) {
  // Deliberately small offline subset: no raw HTML, links, images or plugins.
  return content
    .split(/\r?\n/)
    .map((line) => {
      const heading = /^(#{1,6})\s+(.+)$/.exec(line);
      if (heading) {
        const level = Math.min(6, heading[1].length + 3);
        return `<h${level}>${quote(heading[2])}</h${level}>`;
      }
      return line ? `<div>${quote(line)}</div>` : '<br>';
    })
    .join('');
}
function fields(entries: [string, string | null | undefined][]) {
  return (
    '<dl>' +
    entries
      .map(([key, value]) => `<dt>${quote(key)}</dt><dd>${quote(value || '—')}</dd>`)
      .join('') +
    '</dl>'
  );
}
const list = (entries: string[]) =>
  '<ul>' + entries.map((value) => `<li>${quote(value)}</li>`).join('') + '</ul>';
const deliveryLabels: Record<string, string> = {
  case: '案件',
  evidence: '检材',
  physicalHashes: '物理源哈希',
  logicalHashes: '逻辑磁盘哈希',
  fileOperations: '单文件操作',
  batches: '批次',
  directoryExports: '目录导出',
  searches: '搜索',
  reports: '采集报告',
  collections: '采集运行',
  bundles: '证据包',
  attachments: '附件',
  gaps: '缺口',
};
const wiLabels: Record<string, string> = {
  Malicious: '恶意',
  Suspicious: '可疑',
  FalsePositive: '误报',
  Handled: '已处理',
};
export function reportHtml(report: Report) {
  const parts = [
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${quote(report.title)}</title>
<style>body{font:16px/1.6 system-ui,sans-serif;color:#182630;max-width:60rem;margin:auto;padding:clamp(1rem,5vw,4rem);overflow-wrap:anywhere}header{border-top:5px solid #176a73;padding-top:1rem}a{color:#105e6c}small{color:#485b64}.source-summary{white-space:pre-wrap}nav ul{padding-left:1.25rem}dl{display:grid;grid-template-columns:minmax(6rem,13rem) minmax(0,1fr);gap:.3rem 1rem}dt{font-weight:650}dd{margin:0}article{border-top:1px solid #c6d4d7;margin-top:1rem;padding-top:1rem}pre{font-size:.85rem;background:#f2f6f6;padding:1rem;white-space:pre-wrap}table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{border-bottom:1px solid #c6d4d7;padding:.4rem;text-align:left;vertical-align:top}h1,h2,h3{break-after:avoid}.limitation{padding-left:1rem;border-left:3px solid #ad782b}@media print{body{padding:0;font-size:11pt}pre{background:white;padding:0}thead{display:table-header-group}tr{break-inside:avoid}a{color:inherit}}</style></head><body>
<header><small>脉络智证 · 离线调查报告 · v${report.version}</small><h1>${quote(report.title)}</h1><p>${quote(report.case.name)} · <code>${quote(report.case.id)}</code><br>生成时间 ${quote(report.generatedAt)} · 报告 ${quote(report.id)}</p></header>
<div class="limitation">${report.warnings.map((x) => `<p>${quote(x)}</p>`).join('')}</div>
<nav aria-label="目录"><h2>目录</h2><ul>${report.sections.map((s) => `<li><a href="#${s}">${investigationReportSectionLabels[s]}</a></li>`).join('')}</ul></nav>`,
  ];
  for (const section of report.sections) {
    parts.push(`<section id="${section}"><h2>${investigationReportSectionLabels[section]}</h2>`);
    switch (section) {
      case 'evidence':
        for (const e of report.evidence ?? []) {
          parts.push(
            `<article><h3>${quote(e.name)}</h3>`,
            fields([
              ['检材编号', e.id],
              ['源路径', e.sourcePath],
              ['类型', e.kind === 'directory' ? '逻辑目录' : '原生检材'],
              ['登记时间', e.createdAt],
              ['登记状态', e.detachedAt ? '已移除登记 · ' + e.detachedAt : '已登记 · 只读'],
              ['源大小（字节）', e.sourceFingerprint?.size],
            ]),
          );
          if (e.sourceFingerprint)
            parts.push(
              '<details><summary>源元数据指纹（非内容校验）</summary>',
              code(e.sourceFingerprint),
              '</details>',
            );
          parts.push('</article>');
        }
        if (!report.evidence?.length) parts.push('<p>没有已登记的检材。</p>');
        break;
      case 'tags':
        for (const t of report.tags ?? [])
          parts.push(
            `<article><h3>${quote(t.name)}</h3><p>${quote(caseTagLabels[t.category])} · ${quote(t.description || '无说明')}</p></article>`,
          );
        if (!report.tags?.length) parts.push('<p>没有案件标签。</p>');
        break;
      case 'wi':
        for (const { record, marks } of report.wi ?? []) {
          parts.push(
            `<article><h3>${quote(record.hostname || record.sourceName)}</h3>`,
            fields([
              ['原报告', record.sourceName],
              ['报告编号', record.id],
              ['原报告 SHA-256', record.sha256],
              ['采集工具', record.tool],
              ['采集开始（源时间）', record.started],
              ['采集结束（源时间）', record.finished],
              ['导入时间', record.importedAt],
              ['已报告错误', String(record.errorCount)],
              ['已报告日志缺口', String(record.logGaps)],
            ]),
          );
          if (!marks.length) parts.push('<p>没有本案标注。</p>');
          for (const mark of marks)
            parts.push(
              `<h4>${quote(mark.object)} · ${quote(mark.category)}</h4>`,
              fields([
                ['标注来源', mark.key],
                ['标注标签', mark.tag ? wiLabels[mark.tag] : null],
                ['标注时间', mark.time],
                ['备注', mark.note],
              ]),
            );
          parts.push('</article>');
        }
        if (!report.wi?.length) parts.push('<p>没有已导入的 WI 报告。</p>');
        break;
      case 'delivery': {
        const delivery = report.delivery;
        if (!delivery) break;
        parts.push(
          `<p>快照 ${quote(delivery.summary.snapshotId)} · ${quote(delivery.summary.generatedAt)}</p>`,
          '<table><thead><tr><th scope="col">类别</th><th scope="col">已保存</th></tr></thead><tbody>',
          ...Object.entries(delivery.summary.counts).map(
            ([key, count]) =>
              `<tr><th scope="row">${quote(deliveryLabels[key] ?? key)}</th><td>${count}</td></tr>`,
          ),
          '</tbody></table>',
        );
        parts.push(
          '<h3>本案记录缺口</h3>',
          delivery.gaps.length ? list(delivery.gaps) : '<p>无已保存的缺口记录。</p>',
          '<details><summary>工具能力与统计口径</summary>',
          list([...delivery.summary.notes, ...delivery.summary.capabilityGaps]),
          '</details>',
        );
        break;
      }
      case 'references':
        parts.push('<p>回到原记录：将定位码带回原案件的「调查与报告 → 报告生成与历史」。</p>');
        for (const ref of report.references ?? []) {
          parts.push(
            `<article id="${anchor(ref.id)}"><h3>${quote(ref.title)}</h3>${ref.summary === ref.title ? '' : `<p class="source-summary">${quote(ref.summary)}</p>`}<p>${quote([ref.evidenceLabel, ref.volumeLabel ?? ref.volumeId, ref.tags.join('、')].filter(Boolean).join(' · '))}</p><p>定位码：<code>${quote(ref.citation)}</code></p>`,
          );
          if (ref.times.length)
            parts.push(
              '<table><thead><tr><th>角色</th><th>原始时间</th><th>显示时间</th><th>依据</th></tr></thead><tbody>',
              ...ref.times.map(
                (t) =>
                  `<tr><th scope="row">${quote(t.role)}</th><td>${quote(t.original ?? '未记录')}</td><td>${quote(t.display ?? '未转换')}</td><td>${quote(t.basis + (t.unit === 'unix-seconds' ? ' · Unix 秒' : ''))}</td></tr>`,
              ),
              '</tbody></table>',
            );
          const { times: _times, ...metadata } = ref;
          parts.push(
            fields([
              ['来源路径／节点', ref.ref.displayPath ?? ref.ref.nodeId ?? ref.ref.table],
              ['文件大小（字节）', ref.size],
              ['命中偏移（文件内字节）', ref.matchOffset],
              ['命中长度（字节）', ref.matchLength],
              ['定位依据', ref.ref.limitation],
            ]),
            '<details><summary>完整引用与来源摘要</summary>',
            code(metadata),
            '</details></article>',
          );
        }
        if (!report.references?.length) parts.push('<p>未选入调查引用。</p>');
        break;
      case 'notes':
        for (const note of report.notes ?? []) {
          parts.push(
            `<article><h3>${quote(note.title)}</h3><small>创建 ${quote(note.createdAt)} · 更新 ${quote(note.updatedAt)} · ${quote(note.tags.join('、'))}</small><div>${plainMarkdown(note.markdown)}</div>`,
          );
          if (note.assistant)
            parts.push(
              '<details><summary>智能辅助 · 人工复核来源</summary>',
              fields([
                ['提供方', note.assistant.provider],
                ['模型', note.assistant.model],
                ['提供方版本', note.assistant.providerVersion],
                ['输入快照 SHA-256', note.assistant.snapshotDigest],
                ['复核时间', note.assistant.reviewedAt],
              ]),
              '</details>',
            );
          if (note.itemIds.length)
            parts.push(
              '<ul>',
              ...note.itemIds.map(
                (id) =>
                  `<li><a href="#${anchor(id)}">${quote(report.references?.find((x) => x.id === id)?.title ?? id)}</a></li>`,
              ),
              '</ul>',
            );
          if (note.omittedReferences)
            parts.push(`<p>另有 ${note.omittedReferences} 条引用未选入报告。</p>`);
          if (note.history.length)
            parts.push('<details><summary>修改记录</summary>', code(note.history), '</details>');
          parts.push('</article>');
        }
        if (!report.notes?.length) parts.push('<p>未选入调查笔记。</p>');
        break;
    }
    parts.push('</section>');
  }
  return parts.join('') + '</body></html>';
}

const mdText = (value: string) =>
  value
    .replace(/[&<>]/g, quote)
    .replace(/[\\`*_{}\[\]()#+\-.!|~]/g, '\\$&')
    .replace(/[\r\n]+/g, ' ');
function literal(value: string, language = '') {
  const fence = '~'.repeat(
    Math.max(3, ...Array.from(value.matchAll(/^\s*(~+)/gm), (m) => m[1].length + 1)),
  );
  return `${fence}${language}\n${value}\n${fence}`;
}
export function reportMarkdown(report: Report) {
  const lines = [
    `# ${report.title}`,
    mdText(report.case.name),
    `案件：${report.case.id} · 报告：${report.id} · 生成时间：${report.generatedAt}`,
    ...report.warnings,
    '## 目录',
    ...report.sections.map((s) => `- [${investigationReportSectionLabels[s]}](#${s})`),
  ];
  for (const section of report.sections) {
    lines.push(`<a id="${section}"></a>\n\n## ${investigationReportSectionLabels[section]}`);
    if (section === 'notes') {
      for (const note of report.notes ?? []) {
        lines.push(
          `### ${mdText(note.title)}`,
          literal(note.markdown, 'markdown'),
          ...note.itemIds.map(
            (id) =>
              `- [${mdText(report.references?.find((x) => x.id === id)?.title ?? id)}](#${anchor(id)})`,
          ),
        );
        if (note.omittedReferences) lines.push(`另有 ${note.omittedReferences} 条引用未选入报告。`);
        const { markdown: _body, ...metadata } = note;
        lines.push(literal(json(metadata), 'json'));
      }
    } else if (section === 'references') {
      lines.push('将定位码带回原案件的「调查与报告 → 报告生成与历史」可回跳原记录。');
      for (const ref of report.references ?? []) {
        lines.push(
          `<a id="${anchor(ref.id)}"></a>\n\n### ${mdText(ref.title)}`,
          literal(json(ref), 'json'),
        );
      }
    } else lines.push(literal(json(report[section] ?? []), 'json'));
  }
  return lines.join('\n\n') + '\n';
}

export class InvestigationReportService {
  constructor(
    private readonly output: ReportOutputPort,
    private readonly collect: (request: ReportExportRequest) => Promise<ReportInputs>,
    private readonly save: (
      receipt: ReportExportReceipt,
      published: InvestigationItem[],
    ) => Promise<unknown>,
    private readonly id: () => string,
    private readonly now: () => string,
  ) {}
  async export(request: ReportExportRequest) {
    const id = this.id(),
      generatedAt = this.now();
    const inputs = await this.collect(request);
    const report = makeReport(request, inputs, id, generatedAt);
    const files: ReportArtifact[] = [];
    if (['html', 'all'].includes(request.format))
      files.push({ name: 'report.html', content: reportHtml(report) });
    if (['markdown', 'all'].includes(request.format))
      files.push({ name: 'report.md', content: reportMarkdown(report) });
    if (['json', 'all'].includes(request.format))
      files.push({ name: 'report.json', content: json(report) + '\n' });
    const receipt = reportExportReceipt.parse({
      id,
      generatedAt,
      caseId: request.caseId,
      template: request.template,
      itemIds: report.references?.map((item) => item.id) ?? [],
      ...(await this.output.write(request.destination, id, files)),
    });
    try {
      await this.save(receipt, inputs.workspace.items);
    } catch (error) {
      throw new AppError(
        'REPORT_HISTORY_WRITE',
        `报告已导出到 ${receipt.directory}，写入案件报告历史失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return receipt;
  }
}
