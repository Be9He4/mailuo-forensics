import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { createApplication } from '@application';
import { WinInspectLiveAdapter } from '@adapters/wininspect-live-inspect';
import { WinInspectOfflineAdapter } from '@adapters/wininspect-offline';
import { wiLiveRequest, wiLiveResult, wiMarksDocument, type AppRequest } from '@contracts';

import { syntheticReport } from './report-fixture';

const loc = process.cwd();
const host = 'SYNTHETIC-LIVE';
const time = '2026-11-30T09:00:00.1234567+08:00';
const sha = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');
const fixture = () =>
  JSON.stringify({
    ...syntheticReport(),
    host: { hostname: 'OFFLINE-SNAPSHOT' },
    processes: [{ pid: 42, name: 'offline.exe', start_time: time }],
    marks: [
      {
        key: 'original-key',
        object: 'from original',
        category: '进程',
        tag: 'Handled',
        note: '原报告',
        time,
      },
    ],
  });
type App = Awaited<ReturnType<typeof createApplication>>;
let sandbox: string;
let workspace: string;
let app: App | undefined;
const peerPath = resolve('tests/fixtures/wininspect-live-peer.mjs');
const execute = promisify(execFile);

beforeEach(async () => {
  sandbox = await mkdtemp(join(tmpdir(), 'wi-interactive-'));
  workspace = join(sandbox, 'workspace');
  await mkdir(workspace);
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  await rm(sandbox, { recursive: true, force: true });
});

describe('WI02/WI11', () => {
  it('validates strict requests and rejects numeric or overflowing wide results', () => {
    expect(
      wiLiveRequest.safeParse({
        kind: 'process-modules',
        host,
        pid: 42,
        startTime: time,
        path: 'C:\\a',
      }).success,
    ).toBe(false);
    const response = {
      kind: 'process-modules',
      version: '1.0.0',
      pid: 42,
      startTime: time,
      host,
      limitReached: false,
      modules: [
        { path: 'x', baseAddress: '18446744073709551615', imageBytes: '42', fileBytes: null },
      ],
    };
    expect(wiLiveResult.safeParse(response).success).toBe(true);
    response.modules[0].baseAddress = '18446744073709551616';
    expect(wiLiveResult.safeParse(response).success).toBe(false);
    expect(
      wiLiveResult.safeParse({
        ...response,
        modules: [{ ...response.modules[0], baseAddress: 42 }],
      }).success,
    ).toBe(false);
  });

  it('gates both boundaries and protects roots, reparses and PID identity before returning results', async () => {
    const evidence = join(sandbox, 'evidence');
    const ordinary = join(sandbox, 'ordinary');
    await mkdir(evidence);
    await mkdir(ordinary);
    const alias = join(ordinary, 'reparse');
    await symlink(evidence, alias, 'junction');
    const helperAlias = join(ordinary, 'helper-reparse');
    await mkdir(helperAlias);
    let calls = 0;
    const adapter = new WinInspectLiveAdapter(
      loc,
      () => [workspace, evidence],
      async (args) => {
        calls++;
        const { stdout } = await execute(process.execPath, [peerPath, ...args]);
        return stdout;
      },
      async (_root, parts) => {
        if (parts.at(-1) === 'helper-reparse')
          throw new Error('GetFileAttributesW: FILE_ATTRIBUTE_REPARSE_POINT');
      },
    );
    const probe = { operation: 'acquisition.liveInspect', request: { kind: 'probe' } } as const;
    app = await createApplication({ dataRoot: workspace, repoRoot: loc, liveInspectPort: adapter });
    expect(app.acquisitionBoundary(probe)).toMatchObject({
      error: { code: 'WI_LIVE_MODE_FORBIDDEN' },
    });
    expect(await app.invoke(probe)).toMatchObject({ error: { code: 'WI_LIVE_MODE_FORBIDDEN' } });
    const dispatch = (request: Record<string, unknown>) =>
      app!.invoke({ operation: 'acquisition.liveInspect', request });
    await app.invoke({ operation: 'wiMode.select', mode: 'live-collection' });
    expect(
      await dispatch({ kind: 'process-modules', host, pid: 42, startTime: time }),
    ).toMatchObject({ error: { code: 'WI_LIVE_IDENTITY' } });
    expect(await app.invoke(probe)).toMatchObject({ ok: true, data: { host } });
    for (const dir of [evidence, workspace, alias, helperAlias])
      expect(await dispatch({ kind: 'fs-list', dir, showHidden: false })).toMatchObject({
        error: { code: 'WI_LIVE_PATH' },
      });
    expect(calls).toBe(1);
    expect(await dispatch({ kind: 'fs-list', dir: ordinary, showHidden: false })).toMatchObject({
      ok: true,
    });
    const file = join(ordinary, 'synthetic.exe');
    await writeFile(file, 'synthetic');
    expect(await dispatch({ kind: 'fs-preview', path: file })).toMatchObject({
      ok: true,
      data: { pe: { imageBase: '18446744073709551615', sections: [{ entropy: 7.674 }] } },
    });
    expect(
      await dispatch({ kind: 'process-modules', host, pid: 404, startTime: time }),
    ).toMatchObject({ error: { code: 'WI_LIVE_IDENTITY' } });
    expect(
      await dispatch({ kind: 'process-modules', host, pid: 42, startTime: time }),
    ).toMatchObject({
      ok: true,
      data: {
        modules: [
          {
            baseAddress: '18446744073709551615',
            imageBytes: '9007199254740993',
            fileBytes: '9007199254740995',
          },
        ],
      },
    });
  });

  it('drops a reply even when mode leaves and re-enters before the same peer replies', async () => {
    let finish!: () => void;
    const released = new Promise<void>((resolve) => {
      finish = resolve;
    });
    app = await createApplication({
      dataRoot: workspace,
      repoRoot: loc,
      liveInspectPort: {
        async run() {
          await released;
          return { kind: 'probe', available: true, detail: 'synthetic', host };
        },
      },
    });
    const select = (mode: 'live-collection' | 'read-only-case') =>
      app!.invoke({ operation: 'wiMode.select', mode });
    await select('live-collection');
    const pending = app.invoke({
      operation: 'acquisition.liveInspect',
      request: { kind: 'probe' },
    });
    await select('read-only-case');
    await select('live-collection');
    finish();
    expect(await pending).toMatchObject({ error: { code: 'WI_LIVE_STALE' } });
  });
});

describe('WI12', () => {
  async function setup() {
    app = await createApplication({ dataRoot: workspace, repoRoot: loc });
    async function ok(request: AppRequest) {
      const result = await app!.invoke(request);
      if (!result.ok) throw Error(JSON.stringify(result.error));
      return result.data as { id: string };
    }
    const { id: caseId } = await ok({ operation: 'cases.create', name: 'marks A' });
    const { id: other } = await ok({ operation: 'cases.create', name: 'marks B' });
    const original = join(sandbox, 'report.json');
    const raw = fixture();
    await writeFile(original, raw);
    const { id: reportId } = await ok({ operation: 'acquisition.import', caseId, path: original });
    return { caseId, other, reportId, original, raw };
  }

  it('creates, edits, deletes, reopens and rejects corrupted marks without touching the source', async () => {
    const { caseId, other, reportId, original, raw } = await setup();
    const invoke = (action: Record<string, unknown>, owner = caseId) =>
      app!.invoke({
        operation: 'acquisition.marks',
        caseId: owner,
        reportId,
        action,
      });
    const save = { kind: 'save', section: 'processes', index: 0, tag: 'Suspicious', note: 'check' };
    expect(await invoke({ kind: 'list' }, other)).toMatchObject({
      error: { code: 'REPORT_NOT_FOUND' },
    });
    await app!.invoke({ operation: 'wiMode.select', mode: 'live-collection' });
    expect(await invoke(save)).toMatchObject({ error: { code: 'WI_MARKS_MODE_FORBIDDEN' } });
    await app!.invoke({ operation: 'wiMode.select', mode: 'read-only-case' });
    expect(await invoke(save)).toMatchObject({
      ok: true,
      data: {
        sourceReportSha256: sha(raw),
        marks: [{ key: 'case:processes:0', object: 'offline.exe', note: 'check' }],
      },
    });
    expect(await invoke({ ...save, note: 'edited', tag: 'FalsePositive' })).toMatchObject({
      ok: true,
    });
    await app!.close();
    app = await createApplication({ dataRoot: workspace, repoRoot: loc });
    expect(await invoke({ kind: 'list' })).toMatchObject({
      ok: true,
      data: { marks: [{ note: 'edited', tag: 'FalsePositive' }] },
    });
    const name = (await readdir(workspace)).find((name) => name.startsWith('wi-marks-'))!;
    const path = join(workspace, name);
    const valid = await readFile(path);
    for (const corrupt of [
      Buffer.from('{'),
      Buffer.from([255]),
      Buffer.from(valid.toString().replace('offline.exe', 'forged.exe')),
    ]) {
      await writeFile(path, corrupt);
      expect(await invoke({ kind: 'list' })).toMatchObject({ error: { code: 'WI_MARKS_CORRUPT' } });
      expect(await invoke(save)).toMatchObject({ error: { code: 'WI_MARKS_CORRUPT' } });
      expect(await readFile(path)).toEqual(corrupt);
    }
    await writeFile(path, valid);
    expect(await invoke({ kind: 'delete', key: 'case:processes:0' })).toMatchObject({
      ok: true,
      data: { marks: [] },
    });
    expect(sha(await readFile(original))).toBe(sha(raw));
    expect(await app!.invoke({ operation: 'acquisition.raw', caseId, reportId })).toMatchObject({
      ok: true,
      data: { raw },
    });
  });

  it('strictly separates mark bytes, source bytes and verified derived receipt', async () => {
    const raw = fixture();
    const external = join(sandbox, 'out');
    await mkdir(external);
    const marks = wiMarksDocument.parse({
      version: '1.0.0',
      sourceReportSha256: sha(raw),
      marks: [
        {
          key: 'case:processes:0',
          category: '进程',
          object: 'offline.exe',
          tag: 'Suspicious',
          note: '本案',
          time,
        },
      ],
    });
    let corruptReceipt = false;
    const worker = new WinInspectOfflineAdapter(
      loc,
      workspace,
      () => [],
      undefined,
      async (args) => {
        const option = (value: string) => args[args.indexOf(value) + 1];
        expect(await readFile(option('--input'), 'utf8')).toEqual(raw);
        const marksFile = await readFile(option('--marks-file'));
        expect(JSON.parse(marksFile.toString())).toEqual(marks);
        const target = join(option('--out-dir'), 'snapshot-export');
        await mkdir(target, { recursive: true });
        const emit = async (relativePath: string, content: string) => {
          await writeFile(join(target, relativePath), content);
          return {
            relativePath,
            sizeBytes: Buffer.byteLength(content).toString(),
            sha256: sha(content),
          };
        };
        const report = await emit(
          'report-with-case-marks.json',
          JSON.stringify({ originalReport: JSON.parse(raw), caseMarks: marks.marks }),
        );
        const manifest = await emit(
          'manifest_sha256.txt',
          [
            'LovelyWinInspect 含本案标注的派生导出',
            '源报告 SHA-256: ' + sha(raw),
            '本案标注 SHA-256: ' + sha(marksFile),
            '',
            '文件\t大小\tSHA256',
            [report.relativePath, report.sizeBytes, report.sha256].join('\t'),
            '',
          ].join('\n'),
        );
        return (
          JSON.stringify({
            version: '1.0.0',
            kind: 'export',
            directory: 'snapshot-export',
            sourceReportSha256: sha(raw),
            marksSha256: corruptReceipt ? '2'.repeat(64) : sha(marksFile),
            artifacts: [report, manifest],
          }) + '\n'
        );
      },
    );
    const action = {
      kind: 'export',
      destination: external,
      format: 'json',
      caseMarks: marks,
    } as const;
    expect(await worker.run(raw, sha(raw), action)).toMatchObject({
      marksSha256: sha(JSON.stringify(marks)),
    });
    corruptReceipt = true;
    await expect(worker.run(raw, sha(raw), action)).rejects.toMatchObject({
      code: 'WI_OFFLINE_PROTOCOL',
    });
    expect(await readdir(workspace)).toEqual([]);
  });
});
