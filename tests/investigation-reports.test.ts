import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApplication } from '@application';
import { WorkspaceInvestigationStore } from '@adapters/investigation-store';
import { ReportOutputAdapter } from '@adapters/report-output';
import {
  investigationDocument,
  investigationItem,
  reportExportReceipt,
  type AppRequest,
  type AcquisitionRecord,
  type CaseRecord,
  type EvidenceRecord,
  type InvestigationDocument,
  type InvestigationLanding,
  type ReportExportReceipt,
} from '@contracts';
import { syntheticReport } from './report-fixture';

const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
let root: string, dataRoot: string;
let app: Awaited<ReturnType<typeof createApplication>> | undefined;
const open = async () => (app = await createApplication({ dataRoot, repoRoot: resolve('.') }));
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mailuo-ex03-test-'));
  dataRoot = join(root, 'workspace');
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  await rm(root, { recursive: true, force: true });
});
async function call<T>(request: AppRequest) {
  const result = await app!.invoke(request);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.data as T;
}
async function setup() {
  const fixture = join(root, 'evidence');
  const inbox = join(root, 'inbox');
  const output = join(root, 'output');
  await Promise.all([fixture, inbox, output].map((p) => mkdir(p)));
  await open();
  const source = join(fixture, 'payload.txt'),
    report = join(inbox, 'synthetic.json');
  const attack = '<img src="https://example.invalid/bad" onerror="alert(1)">';
  await writeFile(source, attack);
  const raw = syntheticReport();
  raw.files[0].name = attack;
  await writeFile(report, JSON.stringify(raw));
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: '合成 ' + attack,
  });
  const { id: other } = await call<CaseRecord>({ operation: 'cases.create', name: '另案' });
  const { id: evidenceId } = await call<EvidenceRecord>({
    operation: 'evidence.addDirectory',
    caseId,
    path: fixture,
  });
  const { id: reportId } = await call<AcquisitionRecord>({
    operation: 'acquisition.import',
    caseId,
    path: report,
  });
  return { caseId, other, evidenceId, reportId, source, report, fixture, output, inbox, attack };
}
const hash = async (file: string) => sha(await readFile(file));

describe('EX03 案件调查工作区', () => {
  it('串行合并新增，校验跨案件/失效引用，保留笔记修改历史和重开视图', async () => {
    const { caseId, other, evidenceId, reportId, source } = await setup();
    const change = (change: Extract<AppRequest, { operation: 'investigation.change' }>['change']) =>
      call<InvestigationDocument>({ operation: 'investigation.change', caseId, change });
    const get = (caseId: string) =>
      call<InvestigationDocument>({ operation: 'investigation.get', caseId });
    const file = { kind: 'file', evidenceId, nodeId: 'payload.txt' } as const;
    const wi = { kind: 'wi-record', reportId, section: 'files', index: 0 } as const;
    await Promise.all([file, wi, file].map((target) => change({ kind: 'add', target })));
    const { items } = await get(caseId);
    expect(items).toHaveLength(2);
    const item = items.find(({ target }) => target.kind === 'file')!;
    expect(item.ref).toMatchObject({ basis: 'logical-only', evidenceId, nodeId: 'payload.txt' });
    expect(item.sourceDigest).toMatch(/^[0-9a-f]{64}$/);
    expect((await get(other)).items).toEqual([]);
    expect(
      await app!.invoke({
        operation: 'investigation.change',
        caseId: other,
        change: { kind: 'add', target: file },
      }),
    ).toMatchObject({ ok: false, error: { code: 'CASE_EVIDENCE' } });
    expect(
      await app!.invoke({
        operation: 'investigation.change',
        caseId: other,
        change: { kind: 'add', target: wi },
      }),
    ).toMatchObject({ ok: false });
    const newTag = { name: '交叉核查', category: 'verify', description: '对照来源' } as const;
    const [tag] = (await change({ kind: 'save-tag', tag: newTag })).tags;
    await expect(change({ kind: 'save-tag', tag: newTag })).rejects.toThrow(
      'INVESTIGATION_TAG_DUPLICATE',
    );
    await change({ kind: 'save-tag', id: tag.id, tag: { ...newTag, category: 'key-evidence' } });
    const note = { title: '核查', markdown: '## 事实', itemIds: [item.id], tagIds: [tag.id] };
    const [saved] = (await change({ kind: 'save-note', note })).notes;
    await change({ kind: 'item-tags', id: item.id, tagIds: [tag.id] });
    const [edited] = (
      await change({ kind: 'save-note', id: saved.id, note: { ...note, markdown: '## 待确认' } })
    ).notes;
    expect(edited.history).toMatchObject([{ fields: ['markdown'] }]);
    await expect(change({ kind: 'remove-item', id: item.id })).rejects.toThrow(
      'INVESTIGATION_ITEM_IN_USE',
    );
    await expect(change({ kind: 'remove-tag', id: tag.id })).rejects.toThrow(
      'INVESTIGATION_TAG_IN_USE',
    );
    await change({ kind: 'view', view: { tab: 'notes' } });
    await app!.close();
    await open();
    const doc = await get(caseId);
    expect(doc).toMatchObject({
      view: { tab: 'notes' },
      notes: [edited],
      tags: [{ category: 'key-evidence' }],
    });
    const landing = await call<InvestigationLanding>({
      operation: 'investigation.locate',
      caseId,
      itemId: item.id,
    });
    expect(landing).toMatchObject({ kind: 'file', node: { path: 'payload.txt' } });
    await writeFile(source, 'changed source');
    expect(
      await app!.invoke({ operation: 'investigation.locate', caseId, itemId: item.id }),
    ).toMatchObject({ ok: false, error: { code: 'INVESTIGATION_SOURCE_CHANGED' } });
    await change({ kind: 'remove-note', id: saved.id });
    await change({ kind: 'remove-item', id: item.id });
    expect((await change({ kind: 'remove-tag', id: tag.id })).tags).toEqual([]);
    const db = new DatabaseSync(join(dataRoot, 'workspace.sqlite'), { readOnly: true });
    try {
      expect(db.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 10 });
    } finally {
      db.close();
    }
  });

  it('拒绝损坏、超限、错案与重解析路径，不将异常当空工作区', async () => {
    await mkdir(dataRoot);
    const caseId = randomUUID(),
      store = new WorkspaceInvestigationStore(dataRoot);
    expect((await store.read(caseId)).items).toEqual([]);
    const path = join(dataRoot, 'investigation-' + caseId + '.json');
    const malformed = Buffer.from([0xc0, 0x80]);
    await writeFile(path, malformed);
    await expect(store.update(caseId, (doc) => doc)).rejects.toMatchObject({
      code: 'INVESTIGATION_CORRUPT',
    });
    expect(await readFile(path)).toEqual(malformed);
    await writeFile(path, JSON.stringify(await store.read(randomUUID())));
    await expect(store.read(caseId)).rejects.toMatchObject({ code: 'INVESTIGATION_CORRUPT' });
    await writeFile(path, Buffer.alloc(8 * 1024 * 1024 + 1));
    await expect(store.read(caseId)).rejects.toMatchObject({ code: 'INVESTIGATION_SIZE' });
    await rm(path);
    const target = join(root, 'other.json');
    await writeFile(target, '{}');
    if (process.platform !== 'win32') {
      await symlink(target, path);
      await expect(store.read(caseId)).rejects.toMatchObject({ code: 'INVESTIGATION_PATH' });
    }
    await expect(store.read('../escaped')).rejects.toMatchObject({ code: 'INVESTIGATION_PATH' });
  });

  it('严格区分逻辑范围、宽整数与跨层错误字段', () => {
    const caseId = randomUUID(),
      evidenceId = randomUUID();
    const item = {
      id: randomUUID(),
      caseId,
      target: { kind: 'search-hit', evidenceId, searchId: randomUUID(), hit: 'hit-1' },
      evidenceId,
      evidenceLabel: '样本',
      volumeId: null,
      volumeLabel: null,
      ref: { basis: 'logical-only', limitation: '逻辑', evidenceId, nodeId: 'n' },
      sourceDigest: 'a'.repeat(64),
      title: '记录',
      summary: '摘要',
      size: '18446744073709551615',
      matchOffset: '9007199254740993',
      matchLength: '1',
      times: [
        {
          role: '修改',
          original: '2026-11-30T13:00:01.123456789',
          display: null,
          basis: '原时区未知',
        },
      ],
      addedAt: '2026-11-30T13:00:00Z',
      tagIds: [],
    };
    expect(investigationItem.parse(item).matchOffset).toBe('9007199254740993');
    expect(investigationItem.safeParse({ ...item, size: 1 }).success).toBe(false);
    expect(
      investigationItem.safeParse({ ...item, ref: { ...item.ref, path: 'unknown field' } }).success,
    ).toBe(false);
    expect(
      investigationDocument.safeParse({
        version: 1,
        caseId: randomUUID(),
        items: [item],
        notes: [],
        tags: [],
        reports: [],
        view: { tab: 'notes' },
      }).success,
    ).toBe(false);
  });

  it('真实 IPC 契约后的导出、XSS 纯文本、清单、原文件不变及历史持久化', async () => {
    const { caseId, evidenceId, reportId, source, report, fixture, output, inbox, attack } =
      await setup();
    const original = [await hash(source), await hash(report)];
    const change = (change: Extract<AppRequest, { operation: 'investigation.change' }>['change']) =>
      call<InvestigationDocument>({ operation: 'investigation.change', caseId, change });
    await change({ kind: 'add', target: { kind: 'file', evidenceId, nodeId: 'payload.txt' } });
    const { items } = await change({
      kind: 'add',
      target: { kind: 'wi-record', reportId, section: 'files', index: 0 },
    });
    const wi = items.at(-1)!;
    await change({
      kind: 'save-note',
      note: {
        title: attack,
        markdown: '# 观察\n' + attack + '\n![external](https://example.invalid/bad)',
        itemIds: [wi.id],
        tagIds: [],
      },
    });
    await call({
      operation: 'acquisition.marks',
      caseId,
      reportId,
      action: { kind: 'save', section: 'files', index: 0, tag: 'Suspicious', note: attack },
    });
    expect(await call({ operation: 'investigation.locate', caseId, itemId: wi.id })).toMatchObject({
      kind: 'wi-record',
      reportId,
      section: 'files',
      index: 0,
    });
    const request = {
      operation: 'reports.export',
      caseId,
      template: 'standard-case',
      format: 'all',
      destination: output,
      itemIds: [wi.id],
    } as const;
    for (const destination of [fixture, dataRoot, inbox, resolve('.')]) {
      expect(await app!.invoke({ ...request, destination })).toMatchObject({
        ok: false,
        error: { code: 'EVIDENCE_WRITE' },
      });
    }
    expect(await app!.invoke({ ...request, unexpected: true })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_REQUEST' },
    });
    const receipt = reportExportReceipt.parse(
      await call<ReportExportReceipt>({ ...request, itemIds: [wi.id] }),
    );
    const manifest = (
      await readFile(join(receipt.directory, receipt.manifest.name), 'utf8')
    ).trimEnd();
    expect(manifest).toBe(receipt.files.map((f) => `${f.sha256}  ${f.name}`).join('\n'));
    for (const file of [...receipt.files, receipt.manifest]) {
      const bytes = await readFile(join(receipt.directory, file.name));
      expect(String(bytes.length)).toBe(file.bytes);
      expect(sha(bytes)).toBe(file.sha256);
    }
    const html = await readFile(join(receipt.directory, 'report.html'), 'utf8');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
    expect(html).toContain(`href="#ref-${wi.id}"`);
    expect([...html.matchAll(/href="([^"]*)"/g)].every((x) => x[1].startsWith('#'))).toBe(true);
    const json = JSON.parse(await readFile(join(receipt.directory, 'report.json'), 'utf8'));
    expect(json.references).toHaveLength(1);
    expect(json.references[0].summary).toContain('18446744073709551615');
    expect(json.references[0].size).toBe('18446744073709551615');
    expect(json.references[0].times[0].original).toBe('2026-10-28T00:01:02.123456789+08:00');
    expect(json.wi[0].marks[0].note).toBe(attack);
    expect(json.delivery.gaps).toEqual(
      expect.arrayContaining([expect.stringContaining('SYNTHETIC GAP')]),
    );
    const brief = await call<ReportExportReceipt>({
      ...request,
      template: 'executive-brief',
      sections: ['notes'],
      format: 'markdown',
      itemIds: [wi.id],
    });
    expect(brief.files.map((f) => f.name)).toEqual(['report.md']);
    const markdown = await readFile(join(brief.directory, 'report.md'), 'utf8');
    expect(markdown).toContain('研判简报');
    expect(markdown).toContain(`(#ref-${wi.id})`);
    expect(markdown).toContain(`<a id="ref-${wi.id}"></a>`);
    const ledger = await call<ReportExportReceipt>({
      ...request,
      template: 'evidence-ledger',
      format: 'json',
      itemIds: [wi.id],
    });
    const ledgerJSON = JSON.parse(await readFile(join(ledger.directory, 'report.json'), 'utf8'));
    expect(ledgerJSON.sections).toEqual(['evidence', 'references', 'tags']);
    expect(ledgerJSON.notes).toBeUndefined();
    const [note] = (await call<InvestigationDocument>({ operation: 'investigation.get', caseId }))
      .notes;
    await change({ kind: 'remove-note', id: note.id });
    const afterRemove = await change({ kind: 'remove-item', id: wi.id });
    expect(afterRemove.items.some(({ id }) => id === wi.id)).toBe(false);
    expect(afterRemove.retiredItems.map(({ id }) => id)).toEqual([wi.id]);
    expect([await hash(source), await hash(report)]).toEqual(original);
    await app!.close();
    await open();
    expect(
      (await call<InvestigationDocument>({ operation: 'investigation.get', caseId })).reports,
    ).toEqual([ledger, brief, receipt]);
    expect(await call({ operation: 'investigation.locate', caseId, itemId: wi.id })).toMatchObject({
      kind: 'wi-record',
      reportId,
      section: 'files',
      index: 0,
    });
  });

  it('在已有目标内不写入，且拒绝通向证据根的目录别名', async () => {
    await mkdir(dataRoot);
    const reportId = randomUUID();
    const parent = join(root, 'out'),
      target = join(parent, 'mailuo-report-' + reportId);
    await mkdir(target, { recursive: true });
    await writeFile(join(target, 'report.html'), 'sentinel');
    const adapter = new ReportOutputAdapter(
      () => [],
      () => [dataRoot],
    );
    const files = [{ name: 'report.html' as const, content: 'new' }];
    await expect(adapter.write(parent, reportId, files)).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await readFile(join(target, 'report.html'), 'utf8')).toBe('sentinel');
    if (process.platform !== 'win32') {
      const alias = join(root, 'alias');
      await symlink(dataRoot, alias, 'dir');
      await expect(adapter.write(alias, reportId, files)).rejects.toMatchObject({
        code: 'EVIDENCE_WRITE',
      });
    }
  });
});
