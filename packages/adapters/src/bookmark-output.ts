import { open, unlink } from 'node:fs/promises';
import { extname } from 'node:path';
import type { BookmarkExportResult, CaseBookmark, EvidenceRecord } from '@contracts';
import { AppError, invariant } from '@domain/errors';
import { checkedOutputPath } from './output-path';

type BookmarkSelection = {
  caseId: string;
  caseName: string;
  generatedAt: string;
  items: CaseBookmark[];
};
const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

function bookmarkListHtml({ caseId, caseName, generatedAt, items }: BookmarkSelection) {
  const rows = items
    .map(
      (item) => `
    <tr>
      <th scope="row">${escape(item.file.name)}<small>${escape(item.file.displayPath)}</small></th>
      <td>${escape(item.evidenceName)}<small>检材 ID：${escape(item.evidenceId)}</small>${
        item.detached ? '<strong class="status">已移除登记 · 历史引用</strong>' : ''
      }</td>
      <td class="note">${escape(item.note || '—')}</td>
      <td><small>书签 ID：${escape(item.id)}</small><small>创建：${escape(item.createdAt)}</small><small>更新：${escape(item.updatedAt)}</small></td>
    </tr>`,
    )
    .join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>案件书签清单</title>
<style>
  body{margin:0 auto;max-width:1160px;padding:40px 24px;font:15px/1.6 system-ui,sans-serif;color:#172c35}
  header{border-top:5px solid #087f82;padding-top:16px;margin-bottom:24px;overflow-wrap:anywhere}
  h1{font-size:30px;margin:4px 0} h2{font-size:19px;margin:4px 0}
  p,small{color:#4c5d64} p{margin:4px 0} small{display:block}
  table{border-collapse:collapse;width:100%;overflow-wrap:anywhere}
  th,td{border-bottom:1px solid #ccd6d9;text-align:left;padding:10px 12px;vertical-align:top}
  thead{background:#eef5f5} tbody th{width:27%} .note{white-space:pre-wrap;min-width:20ch}
  .status{display:block;color:#795014;font-size:13px}
  @media print{body{padding:0} thead{display:table-header-group} tr{break-inside:avoid}}
  @media(max-width:680px){body{padding:24px 16px}.table-wrap{overflow-x:auto}table{min-width:620px}}
</style>
</head>
<body>
<header>
  <p>脉络智证 · 调查交接</p>
  <h1>案件书签清单</h1>
  <h2>${escape(caseName)}</h2>
  <p>案件 ID：${escape(caseId)}</p>
  <p>生成时间：${escape(generatedAt)} · 共 ${items.length} 项</p>
  <p>仅包含所选书签的引用和备注；未重新核验原文件。</p>
</header>
<div class="table-wrap"><table aria-label="所选案件书签">
<thead><tr><th scope="col">文件与来源路径</th><th scope="col">检材</th><th scope="col">备注</th><th scope="col">书签记录</th></tr></thead>
<tbody>${rows}</tbody>
</table></div>
</body>
</html>
`;
}

export async function exportBookmarkList(
  selection: BookmarkSelection,
  destination: string,
  sources: EvidenceRecord[],
): Promise<BookmarkExportResult> {
  invariant(
    extname(destination).toLowerCase() === '.html',
    'BOOKMARK_EXPORT_FORMAT',
    '请使用 .html 文件名',
  );
  const path = await checkedOutputPath(destination, sources);
  const html = bookmarkListHtml(selection);
  const handle = await open(path, 'wx').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST')
      throw new AppError('BOOKMARK_EXPORT_EXISTS', '目标文件已存在，请选择新文件名');
    throw error;
  });
  try {
    await handle.writeFile(html, 'utf8');
    await handle.close();
  } catch (error) {
    await handle.close().catch(() => {});
    await unlink(path).catch(() => {});
    throw error;
  }
  return { path, count: selection.items.length };
}
