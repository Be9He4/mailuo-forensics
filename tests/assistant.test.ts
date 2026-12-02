import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import * as tls from 'node:tls';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApplication } from '@application';
import { OpenAIAssistant } from '@adapters/assistant-openai';
import { WorkspaceAssistantStore } from '@adapters/assistant-store';
import {
  assistantKinds,
  type AssistantBatch,
  type AssistantPreview,
  type AssistantRow,
  type AppRequest,
  type CaseRecord,
  type EvidenceRecord,
  type AcquisitionRecord,
  type InvestigationDocument,
  type ReportExportReceipt,
} from '@contracts';
import { assistantPeer } from './assistant-peer';
import { syntheticReport } from './report-fixture';

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const hash = async (p: string) => sha(await readFile(p));
let dir: string,
  workspace: string,
  app: Awaited<ReturnType<typeof createApplication>> | undefined,
  peer: Awaited<ReturnType<typeof assistantPeer>> | undefined;
const open = async () =>
  (app = await createApplication({ dataRoot: workspace, repoRoot: resolve('.') }));
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ex06-test-'));
  workspace = join(dir, 'workspace');
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  await peer?.close();
  peer = undefined;
  await rm(dir, { force: true, recursive: true });
});
async function call<T>(request: AppRequest) {
  const result = await app!.invoke(request);
  if (!result.ok) throw Error(result.error.code);
  return result.data as T;
}
async function setup() {
  const folder = join(dir, 'source'),
    report = join(dir, 'inbox', 'synthetic-report.json');
  await mkdir(join(dir, 'inbox'));
  await mkdir(folder);
  const file = join(folder, 'selected.txt');
  await writeFile(file, 'Private raw bytes: NEVER-SEND-RAW');
  await writeFile(report, JSON.stringify(syntheticReport()));
  const before = await Promise.all([file, report].map(hash));
  await open();
  const { id: caseId } = await call<CaseRecord>({ operation: 'cases.create', name: 'EX06' });
  const { id: evidenceId } = await call<EvidenceRecord>({
    operation: 'evidence.addDirectory',
    caseId,
    path: folder,
  });
  const { id: reportId } = await call<AcquisitionRecord>({
    operation: 'acquisition.import',
    caseId,
    path: report,
  });
  for (const target of [
    { kind: 'file', evidenceId, nodeId: 'selected.txt' },
    { kind: 'wi-record', reportId, section: 'processes', index: 1 },
  ] as const)
    await call({ operation: 'investigation.change', caseId, change: { kind: 'add', target } });
  const get = () => call<InvestigationDocument>({ operation: 'investigation.get', caseId });
  const { items } = await get();
  const keys = items.map((r) => 'item:' + r.id);
  const preview = (kind: (typeof assistantKinds)[number], redact = false, selected = keys) =>
    call<AssistantPreview>({
      operation: 'assistant.preview',
      caseId,
      kind,
      redact,
      keys: selected,
    });
  const generate = (p: AssistantPreview, token?: string) =>
    call<AssistantBatch>({ operation: 'assistant.generate', caseId, previewId: p.id, token });
  const review = (id: string, decision: 'accepted' | 'rejected', text = '人工复核正文') =>
    call({ operation: 'assistant.review', caseId, draftId: id, decision, text });
  return { caseId, before, report, file, items, keys, preview, generate, review, get };
}
describe('EX06 固定输入、外发确认和复核', () => {
  it('离线三类结果分别复核；重启后保留笔记来源、草稿和原件', async () => {
    const f = await setup();
    for (const kind of assistantKinds) {
      const p = await f.preview(kind);
      expect(p).toMatchObject({
        endpoint: '',
        provider: 'offline-deterministic',
        bytes: Buffer.byteLength(p.payload),
        sha256: sha(p.payload),
      });
      const b = await f.generate(p);
      expect(b.items).toHaveLength(2);
      expect(b.items.every((r) => r.status === 'draft' && r.grounding === 'grounded')).toBe(true);
      expect((await f.get()).notes.length).toBe(assistantKinds.indexOf(kind));
      await f.review(b.items[0].id, 'accepted', kind + ' 人工修订');
      await f.review(b.items[1].id, 'rejected');
      await expect(f.review(b.items[0].id, 'accepted')).rejects.toThrow('ASSISTANT_REVIEW');
    }
    await app!.close();
    await open();
    const doc = await f.get();
    expect(doc.notes).toHaveLength(3);
    expect(doc.notes[2]).toMatchObject({
      origin: 'assistant-reviewed',
      markdown: 'report 人工修订',
      itemIds: [f.items[0].id],
      assistant: {
        provider: 'offline-deterministic',
        model: 'offline-local',
        providerVersion: 'rules/1',
        reviewedAt: expect.any(String),
        snapshotDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
    });
    const stored = await new WorkspaceAssistantStore(workspace).read(f.caseId);
    expect(stored.batches.map((b) => b.items.map((i) => i.status))).toEqual(
      Array(3).fill(['accepted', 'rejected']),
    );
    expect(stored.transmissions).toEqual([]);
    expect(await Promise.all([f.file, f.report].map(hash))).toEqual(f.before);
  });
  it('回环只发送预览原字节；混合伪造引用不可采纳；密钥不进入审计或导出', async () => {
    const f = await setup();
    peer = await assistantPeer();
    const secret = 'TEST-ONLY-SECRET';
    await call({
      operation: 'assistant.configure',
      config: { provider: 'local-loopback-openai', endpoint: peer.endpoint, model: 'fixture' },
      apiKey: secret,
    });
    for (const status of ['ok', 'hallucination', 'wrong-source']) {
      peer.control.mode = status;
      const p = await f.preview('report', false, [f.keys[0]]);
      expect(p.payload).not.toMatch(/NEVER-SEND-RAW|合成进程|TEST-ONLY-SECRET/);
      const b = await f.generate(p);
      expect(peer.requests.at(-1)).toEqual({
        body: p.payload,
        authorized: true,
        path: '/v1/chat/completions',
      });
      if (status === 'ok') await f.review(b.items[0].id, 'accepted');
      else {
        expect(b.items[0].grounding).toBe('ungrounded');
        await expect(f.review(b.items[0].id, 'accepted')).rejects.toThrow('ASSISTANT_UNGROUNDED');
        await f.review(b.items[0].id, 'rejected');
      }
    }
    expect((await f.get()).notes).toHaveLength(1);
    const stored = await new WorkspaceAssistantStore(workspace).read(f.caseId);
    expect(stored.transmissions.map((t) => t.state)).toEqual([
      'completed',
      'completed',
      'completed',
    ]);
    expect(JSON.stringify(stored)).not.toContain(secret);
    const destination = join(dir, 'exports');
    await mkdir(destination);
    const receipt = await call<ReportExportReceipt>({
      operation: 'reports.export',
      caseId: f.caseId,
      destination,
      template: 'standard-case',
      format: 'all',
    });
    for (const { name } of receipt.files)
      expect(await readFile(join(receipt.directory, name), 'utf8')).not.toContain(secret);
    expect(
      (
        await f.preview('report', false, [
          'report:' + receipt.id,
          'note:' + (await f.get()).notes[0].id,
        ])
      ).payload,
    ).toContain('报告历史摘要');
  });
  it('远端须 opt-in；确认绑定本案、摘要和一次性载荷，未确认不拨号', async () => {
    const f = await setup();
    await expect(
      call({
        operation: 'assistant.configure',
        config: {
          provider: 'local-loopback-openai',
          endpoint: 'https://example.invalid/v1',
          model: 'test',
        },
      }),
    ).rejects.toThrow('ASSISTANT_ENDPOINT');
    expect(
      await app!.invoke({
        operation: 'assistant.configure',
        config: {
          provider: 'remote-openai-optin',
          endpoint: 'https://example.invalid',
          model: 'test',
          remoteEnabled: false,
        },
      }),
    ).toMatchObject({ ok: false });
    await call({
      operation: 'assistant.configure',
      config: {
        provider: 'remote-openai-optin',
        endpoint: 'https://example.invalid/v1',
        remoteEnabled: true,
        model: 'test',
      },
    });
    const p = await f.preview('report');
    await expect(f.generate(p)).rejects.toThrow('ASSISTANT_CONFIRMATION');
    await expect(
      call({
        operation: 'assistant.confirm',
        caseId: f.caseId,
        previewId: p.id,
        sha256: sha('bad'),
      }),
    ).rejects.toThrow('ASSISTANT_CONFIRMATION');
  });
  it('回环 TLS 验证远端模式一次性确认与实际字节（需要 OpenSSL）', async (ctx) => {
    ctx.skip(
      spawnSync('openssl', ['version']).status !== 0 ||
        typeof tls.setDefaultCACertificates !== 'function',
      '本机缺少 OpenSSL 命令或 Node 可设置测试 CA 的接口',
    );
    const f = await setup();
    const cert = join(dir, 'ca.pem'),
      key = join(dir, 'key.pem');
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=EX06-test',
        '-addext',
        'subjectAltName=IP:127.0.0.1',
        '-keyout',
        key,
        '-out',
        cert,
      ],
      { stdio: 'ignore' },
    );
    const pem = await readFile(cert, 'utf8');
    peer = await assistantPeer({ key: await readFile(key), cert: pem });
    const roots = tls.getCACertificates();
    tls.setDefaultCACertificates([...roots, pem]);
    try {
      await call({
        operation: 'assistant.configure',
        config: {
          provider: 'remote-openai-optin',
          endpoint: peer.endpoint,
          model: 'test',
          remoteEnabled: true,
        },
      });
      const p = await f.preview('candidates', true, [f.keys[0]]);
      expect(p.payload).not.toMatch(/selected.txt|合成进程|NEVER-SEND-RAW/);
      const confirm = (p: AssistantPreview, sha256 = p.sha256) =>
        call<{ token: string }>({
          operation: 'assistant.confirm',
          caseId: f.caseId,
          previewId: p.id,
          sha256,
        });
      await expect(f.generate(p)).rejects.toThrow('ASSISTANT_CONFIRMATION');
      await expect(confirm(p, sha('wrong'))).rejects.toThrow('ASSISTANT_CONFIRMATION');
      const old = await confirm(p);
      const p2 = await f.preview('tasks', true, [f.keys[0]]);
      await expect(f.generate(p, old.token)).rejects.toThrow('ASSISTANT_CONFIRMATION');
      await expect(f.generate(p2, old.token)).rejects.toThrow('ASSISTANT_CONFIRMATION');
      expect(peer.requests).toHaveLength(0);
      const { token } = await confirm(p2);
      await f.generate(p2, token);
      await expect(f.generate(p2, token)).rejects.toThrow('ASSISTANT_CONFIRMATION');
      expect(peer.requests.map((r) => r.body)).toEqual([p2.payload]);
      const p3 = await f.preview('report');
      const approval = await confirm(p3);
      await call({
        operation: 'assistant.configure',
        config: { provider: 'offline-deterministic' },
      });
      await expect(f.generate(p3, approval.token)).rejects.toThrow('ASSISTANT_CONFIRMATION');
    } finally {
      tls.setDefaultCACertificates(roots);
    }
  });
  it('草稿与来源同案；丢失引用、重解析路径和损坏文件不降级为空', async () => {
    const f = await setup();
    const p = await f.preview('report', false, [f.keys[0]]);
    const b = await f.generate(p);
    await call({
      operation: 'investigation.change',
      caseId: f.caseId,
      change: { kind: 'remove-item', id: f.items[0].id },
    });
    await expect(f.review(b.items[0].id, 'accepted')).rejects.toThrow('ASSISTANT_UNGROUNDED');
    const other = await call<CaseRecord>({ operation: 'cases.create', name: 'other' });
    await expect(
      call({
        operation: 'assistant.preview',
        caseId: other.id,
        kind: 'report',
        keys: [f.keys[1]],
        redact: false,
      }),
    ).rejects.toThrow('ASSISTANT_SCOPE');
    const path = join(workspace, 'assistant-' + other.id + '.json');
    if (process.platform === 'win32') {
      // A directory junction is a reparse fixture and needs neither elevation nor Developer Mode.
      await symlink(dirname(f.file), path, 'junction');
    } else {
      await symlink(f.file, path);
    }
    await expect(call({ operation: 'assistant.get', caseId: other.id })).rejects.toThrow(
      'ASSISTANT_PATH',
    );
    await rm(path);
    await writeFile(path, 'broken');
    await expect(call({ operation: 'assistant.get', caseId: other.id })).rejects.toThrow(
      'ASSISTANT_CORRUPT',
    );
  });
  it('选中笔记只使用预览时的正文；空引用不能采纳，远端拒绝未脱敏笔记', async () => {
    const f = await setup();
    const change = (id: string | undefined, markdown: string, itemIds: string[]) =>
      call<InvestigationDocument>({
        operation: 'investigation.change',
        caseId: f.caseId,
        change: {
          kind: 'save-note',
          id,
          note: { title: '核查指标', markdown, tagIds: [], itemIds },
        },
      });
    const n = (await change(undefined, '同一行记录 192.0.2.99 与 999.0.0.1', [f.items[0].id]))
      .notes[0];
    const keys = ['note:' + n.id];
    const p = await f.preview('candidates', false, keys);
    await change(n.id, '另一份笔记内容', []);
    const b = await f.generate(p);
    expect(b.items[0].text).toContain('文本中出现：192.0.2.99。');
    expect(b.items[0].text).not.toContain('另一份');
    const empty = await f.generate(await f.preview('tasks', false, keys));
    expect(empty.items[0].grounding).toBe('ungrounded');
    await expect(f.review(empty.items[0].id, 'accepted')).rejects.toThrow('ASSISTANT_UNGROUNDED');
    await call({
      operation: 'assistant.configure',
      config: {
        provider: 'remote-openai-optin',
        endpoint: 'https://example.invalid/v1',
        model: 'test',
        remoteEnabled: true,
      },
    });
    await expect(f.preview('report', false, keys)).rejects.toThrow('ASSISTANT_SCOPE');
    const redacted = await f.preview('report', true, keys);
    expect(redacted.payload).not.toContain('另一份');
    expect(redacted.rows[0].label).not.toContain('核查指标');
  });
  it('取消实际回环请求不发布草稿，跨案取消无效，失败请求仍有无密钥审计', async () => {
    const f = await setup();
    peer = await assistantPeer();
    peer.control.mode = 'slow';
    await call({
      operation: 'assistant.configure',
      config: { provider: 'local-loopback-openai', endpoint: peer.endpoint, model: 'test' },
    });
    const p = await f.preview('tasks');
    const generation = expect(f.generate(p)).rejects.toThrow('ASSISTANT_CANCELLED');
    await expect.poll(() => peer!.requests.length).toBe(1);
    await call({ operation: 'assistant.cancel', caseId: randomUUID(), previewId: p.id });
    await call({ operation: 'assistant.cancel', caseId: f.caseId, previewId: p.id });
    await generation;
    peer.control.mode = 'malformed';
    await expect(f.generate(await f.preview('report'))).rejects.toThrow('ASSISTANT_JSON');
    const stored = await new WorkspaceAssistantStore(workspace).read(f.caseId);
    expect(stored.transmissions.map((t) => t.state)).toEqual(['cancelled', 'failed']);
    expect(stored.batches).toEqual([]);
  });
  it('HTTP 拒绝重定向、超限、非 JSON、额外指令，区分超时、取消与连接失败', async () => {
    peer = await assistantPeer();
    const config = {
      provider: 'local-loopback-openai',
      model: 'stub',
      endpoint: peer.endpoint,
    } as const;
    const client = new OpenAIAssistant(config);
    const row: AssistantRow = {
      key: 'test',
      category: 'basket',
      label: 'label',
      snippet: 'hello',
      itemIds: [randomUUID()],
      caveat: '',
    };
    const body = client.prepare('tasks', [row]);
    for (const [mode, code] of [
      ['invalid-envelope', 'ASSISTANT_JSON'],
      ['malformed', 'ASSISTANT_JSON'],
      ['action', 'ASSISTANT_SCHEMA'],
      ['redirect', 'ASSISTANT_CONNECTION'],
      ['large', 'ASSISTANT_SIZE'],
    ]) {
      peer.control.mode = mode;
      await expect(client.generate(body, new AbortController().signal)).rejects.toMatchObject({
        code,
      });
    }
    peer.control.mode = 'slow';
    await expect(
      new OpenAIAssistant(config, '', 50).generate(body, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'ASSISTANT_TIMEOUT' });
    const controller = new AbortController();
    const interrupted = expect(client.generate(body, controller.signal)).rejects.toMatchObject({
      code: 'ASSISTANT_CANCELLED',
    });
    await expect.poll(() => peer!.requests.length).toBe(7);
    controller.abort();
    await interrupted;
    await peer.close();
    peer = undefined;
    await expect(client.generate(body, new AbortController().signal)).rejects.toMatchObject({
      code: 'ASSISTANT_CONNECTION',
    });
  });
});
