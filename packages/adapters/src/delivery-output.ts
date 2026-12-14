import { jsonFieldText } from '@domain/json';
import { createReadStream } from 'node:fs';
import { mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import { join, dirname, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import type { DeliverySnapshot, EvidenceRecord } from '@contracts';
import type { DeliveryOutputPort } from '@domain/ports';
import { checkedOutputPath } from './output-path';
import { invariant } from '@domain/errors';

const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const htmlEscapes: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const escape = (s: string) =>
  /[&<>"']/.test(s) ? s.replace(/[&<>"']/g, (c) => htmlEscapes[c]!) : s;
// Most escaped bytes in a large report are JSON quotes. Emit UTF-8 directly,
// without a V8 substring/replacement object per quote.
const entities = new Map(
  Object.entries(htmlEscapes).map(([c, escaped]) => [c.charCodeAt(0), Buffer.from(escaped)]),
);
function escapedJson(value: unknown) {
  const input = Buffer.from(JSON.stringify(value, null, 2));
  let size = input.length;
  for (const byte of input) size += (entities.get(byte)?.length ?? 1) - 1;
  if (size === input.length) return input;
  const output = Buffer.allocUnsafe(size);
  let start = 0,
    offset = 0;
  for (let i = 0; i < input.length; i++) {
    const entity = entities.get(input[i]);
    if (!entity) continue;
    offset += input.copy(output, offset, start, i);
    offset += entity.copy(output, offset);
    start = i + 1;
  }
  input.copy(output, offset, start);
  return output;
}
const deliverySectionLabels: Record<string, string> = {
  case: '案件信息',
  evidence: '检材与元数据指纹',
  physicalHashes: '物理源文件哈希',
  logicalHashes: '原始逻辑磁盘哈希',
  fileOperations: '单文件操作与哈希',
  batches: '批次汇总',
  directoryExports: '目录导出',
  searches: '搜索任务摘要',
  reports: '采集报告元数据',
  collections: '采集运行',
  bundles: '附件包',
  attachments: '附件核验记录',
  gaps: '案件异常与未完成项',
};

async function hashFileStream(path: string): Promise<{ bytes: number; sha256: string }> {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  return { bytes, sha256: hash.digest('hex') };
}

function* snapshotBlocks(snapshot: DeliverySnapshot) {
  const { sections, ...header } = snapshot;
  yield JSON.stringify(header).slice(0, -1) + ',"sections":{';
  let first = true;
  for (const [key, entries] of Object.entries(sections)) {
    yield (first ? '' : ',') + JSON.stringify(key) + ':[';
    first = false;
    for (const [i, entry] of entries.entries()) yield (i ? ',' : '') + JSON.stringify(entry);
    yield ']';
  }
  yield '}}';
}

function* htmlBlocks(s: DeliverySnapshot) {
  const parts: string[] = [
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>案件交付摘要</title><style>body{font:14px system-ui,sans-serif;max-width:1100px;margin:32px auto;padding:16px;color:#172c35}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f3f6f7;padding:12px}article{break-inside:avoid;border-bottom:1px solid #ccc}h2{margin-top:32px}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:7px 12px;border-bottom:1px solid #ddd}header{border-top:5px solid #087f82}header p{overflow-wrap:anywhere}@media print{body{margin:0;max-width:none}pre{background:white}thead{display:table-header-group}}</style><header><h1>案件交付摘要</h1><h2>`,
    escape(jsonFieldText(s.sections.case[0]?.data.name ?? '')),
    `</h2><p>案件 ID `,
    escape(s.caseId),
    `</p><p>快照 `,
    escape(s.snapshotId),
    ` · `,
    escape(s.generatedAt),
    `</p><p>生成工具 `,
    escape(jsonFieldText(s.tool.application ?? '脉络智证')),
    ` `,
    escape(jsonFieldText(s.tool.version ?? '')),
    ` · 数据库 v`,
    escape(jsonFieldText(s.tool.databaseVersion ?? 'unknown')),
    `</p></header><table><thead><tr><th>分类</th><th>记录数量</th></tr></thead><tbody>`,
  ];
  for (const [k, n] of Object.entries(s.counts)) {
    parts.push(
      '<tr><td>',
      escape(deliverySectionLabels[k] ?? k),
      '</td><td>',
      escape(String(n)),
      '</td></tr>',
    );
  }
  parts.push(
    '</tbody></table><p>记录状态 ',
    escape(JSON.stringify(s.states)),
    '</p><h2>范围说明</h2>',
  );
  for (const n of s.notes) {
    parts.push('<p>', escape(n), '</p>');
  }
  for (const [section, entries] of Object.entries(s.sections)) {
    parts.push(
      '<section><h2>',
      escape(deliverySectionLabels[section] ?? section),
      ' (',
      String(entries.length),
      ')</h2>',
    );
    for (const e of entries) {
      if (parts.length) {
        yield parts.join('');
        parts.length = 0;
      }
      yield '<article><pre>';
      yield escapedJson(e);
      yield '</pre></article>';
    }
    parts.push('</section>');
  }
  parts.push(
    '<h2>项目能力待办（与案件缺口分列）</h2><pre>',
    escape(JSON.stringify(s.capabilityGaps, null, 2)),
    '</pre><h2>生成工具、固定提交与补丁身份</h2><pre>',
    escape(JSON.stringify(s.tool, null, 2)),
    '</pre></html>',
  );
  yield parts.join('');
}
export function deliveryHtml(snapshot: DeliverySnapshot) {
  return Array.from(htmlBlocks(snapshot)).join('');
}

// Bound each write by a small batch or a single record. Hash exactly what was
// written; readback and pre-commit verification remain independent.
function* encodedBlocks(blocks: Iterable<string | Buffer>, signal: AbortSignal) {
  let text = '';
  for (const block of blocks) {
    if (typeof block !== 'string') {
      signal.throwIfAborted();
      if (text) {
        yield Buffer.from(text);
        text = '';
      }
      yield block;
      continue;
    }
    text += block;
    if (text.length < 32768) continue;
    signal.throwIfAborted();
    yield Buffer.from(text);
    text = '';
  }
  if (text) yield Buffer.from(text);
}

export class DeliveryOutputAdapter implements DeliveryOutputPort {
  constructor(private readonly evidence: () => EvidenceRecord[]) {}
  async export(
    snapshot: DeliverySnapshot,
    destination: string,
    signal: AbortSignal,
    progress: (done: string, total: string) => void,
  ) {
    signal.throwIfAborted();
    const sources = [...this.evidence()];
    // Report/bundle/collection source directories and imported copies are protected too.
    for (const section of ['reports', 'bundles', 'collections', 'attachments'] as const) {
      for (const entry of snapshot.sections[section]) {
        for (const key of ['sourcePath', 'directory', 'destination', 'stdoutPath', 'stderrPath']) {
          const value = entry.data[key];
          if (typeof value !== 'string' || !isAbsolute(value)) continue;
          const root =
            key === 'directory' ||
            (section === 'bundles' && ['sourcePath', 'destination'].includes(key))
              ? value
              : dirname(value);
          sources.push({
            id: entry.reference.id,
            caseId: snapshot.caseId,
            name: '摘要引用来源',
            sourcePath: root,
            kind: 'directory',
            createdAt: snapshot.generatedAt,
          });
        }
      }
    }
    const root = await checkedOutputPath(
      join(destination, `mailuo-delivery-${snapshot.snapshotId}`),
      sources,
    );
    await mkdir(root); // exclusive directory, never overwrite/reuse
    const manifestPath = join(root, 'manifest.json');
    try {
      const files: { name: string; bytes: string; sha256: string }[] = [];
      for (const name of ['summary.json', 'summary.html'] as const) {
        signal.throwIfAborted();
        const blocks = name === 'summary.json' ? snapshotBlocks(snapshot) : htmlBlocks(snapshot);
        const hash = createHash('sha256');
        let expectedBytes = 0;
        function* content() {
          for (const bytes of encodedBlocks(blocks, signal)) {
            hash.update(bytes);
            expectedBytes += bytes.length;
            yield bytes;
          }
        }
        const path = await checkedOutputPath(join(root, name), sources);
        await writeFile(path, content(), { flag: 'wx' });
        const expectedSha = hash.digest('hex');
        const verified = await hashFileStream(path);
        invariant(
          verified.sha256 === expectedSha && verified.bytes === expectedBytes,
          'DELIVERY_VERIFY',
          '交付文件回读核验失败',
        );
        files.push({ name, bytes: String(verified.bytes), sha256: verified.sha256 });
        progress(String(files.length), '3');
      }
      signal.throwIfAborted();
      for (const file of files) {
        const verified = await hashFileStream(join(root, file.name));
        invariant(
          String(verified.bytes) === file.bytes && verified.sha256 === file.sha256,
          'DELIVERY_VERIFY',
          '提交清单前交付文件已变化',
        );
      }
      const manifest = JSON.stringify(
        {
          formatVersion: snapshot.formatVersion,
          state: 'complete',
          snapshotId: snapshot.snapshotId,
          caseId: snapshot.caseId,
          generatedAt: snapshot.generatedAt,
          files,
          references: Object.values(snapshot.sections)
            .flat()
            .filter((e) => e.state !== 'gap')
            .map((e) => e.reference),
        },
        null,
        2,
      );
      const expectedManifestSha = sha(manifest);
      const pending = await checkedOutputPath(join(root, 'manifest.pending'), sources);
      await writeFile(pending, manifest, { encoding: 'utf8', flag: 'wx' });
      invariant(
        (await hashFileStream(pending)).sha256 === expectedManifestSha,
        'DELIVERY_VERIFY',
        '交付清单回读核验失败',
      );
      signal.throwIfAborted();
      await rename(pending, manifestPath);
      invariant(
        (await hashFileStream(manifestPath)).sha256 === expectedManifestSha,
        'DELIVERY_VERIFY',
        '最终清单回读核验失败',
      );
      signal.throwIfAborted();
      progress('3', '3');
      signal.throwIfAborted();
      return JSON.stringify({
        state: 'complete',
        snapshotId: snapshot.snapshotId,
        directory: root,
        manifest: { bytes: String(Buffer.byteLength(manifest)), sha256: expectedManifestSha },
      });
    } catch (e) {
      await unlink(manifestPath).catch(() => {});
      await unlink(join(root, 'manifest.pending')).catch(() => {});
      await writeFile(
        join(root, 'incomplete.json'),
        JSON.stringify({
          state: signal.aborted ? 'cancelled' : 'failed',
          snapshotId: snapshot.snapshotId,
          error: e instanceof Error ? e.message : String(e),
        }),
        { flag: 'wx' },
      ).catch(() => {});
      throw e;
    }
  }
}
