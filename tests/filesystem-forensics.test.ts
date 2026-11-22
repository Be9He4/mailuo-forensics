import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  requestSchema,
  sourceRefSchema,
  streamPreviewLimit,
  type EvidenceRecord,
  type SourceRef,
} from '@contracts';
import { parseLosslessJson } from '@domain/json';
import { AppError } from '@domain/errors';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import type { LovelyCarveSession } from '@adapters/lovelycarve';
import {
  readDirStats,
  readExt4Journal,
  readExt4JournalBlocks,
  readStreams,
  readStreamPreview,
  readStreamExportBytes,
} from '@adapters/native-filesystem-forensics';
import { checkedStreamTarget, verifiedStreamOutput } from '@adapters/stream-output';
import { SqliteTaskJournal, taskRunTables } from '@adapters/task-journal';
import { TaskService } from '@modules/tasks/src/service';
import { forensicsView } from '../apps/desktop/src/features/evidence/forensics-view';

function deferredValue<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((ready) => {
    resolve = ready;
  });
  return { promise, resolve };
}
const evidenceId = '972af1c1-beee-4ad1-bb4d-1ed8ee51e22d';
const sourceRef = {
  basis: 'logical-only',
  evidenceId,
  nodeId: 'ntfs:part:0:65',
  streamName: 'note',
  limitation: 'logical ADS',
} satisfies SourceRef;

describe('filesystem forensics contracts', () => {
  it('defaults stream preview to 1 MiB with inclusive bounded integer checks', () => {
    const base = {
      operation: 'files.streamPreview',
      evidenceId,
      path: sourceRef.nodeId,
      streamName: 'note',
    };
    expect(requestSchema.parse(base)).toMatchObject({ maxBytes: streamPreviewLimit });
    for (const maxBytes of [0, streamPreviewLimit + 1, 1.1])
      expect(requestSchema.safeParse({ ...base, maxBytes }).success).toBe(false);
    expect(requestSchema.parse({ ...base, maxBytes: 1 })).toMatchObject({ maxBytes: 1 });
    expect(requestSchema.safeParse({ ...base, streamName: '' }).success).toBe(false);
  });

  it('bounds page size without interpreting native cursors', () => {
    const base = { operation: 'files.ext4JournalBlocks', evidenceId, path: '' };
    expect(requestSchema.parse({ ...base, pageSize: 500, cursor: 'native-token' })).toMatchObject({
      cursor: 'native-token',
    });
    expect(requestSchema.safeParse({ ...base, pageSize: 501 }).success).toBe(false);
    expect(requestSchema.safeParse({ ...base, cursor: '' }).success).toBe(false);
  });

  it('permits ADS SourceRef only on a logical host node without physical ranges or archive member', () => {
    expect(sourceRefSchema.parse(sourceRef).streamName).toBe('note');
    for (const bad of [
      { basis: 'physical-ranges', ranges: [{ offset: '0', length: '1', unit: 'bytes' }] },
      { evidenceId: undefined },
      { nodeId: undefined },
      { memberPath: 'member' },
      { ranges: [{ offset: '0', length: '1', unit: 'bytes' }] },
    ])
      expect(sourceRefSchema.safeParse({ ...sourceRef, ...bad }).success).toBe(false);
  });

  it('preserves exact u64 wire values and unknown fields', () => {
    const max = '18446744073709551615';
    expect(readStreamExportBytes(parseLosslessJson(max))).toBe(max);
    expect(
      readStreams(parseLosslessJson(`[{"name":"n","size":${max},"resident":false,"flag":"data"}]`)),
    ).toEqual([{ name: 'n', size: max, resident: false, flag: 'data' }]);
    expect(() => readStreamExportBytes(Number(max))).toThrow(/契约/);
    expect(() => readStreamExportBytes('18446744073709551616')).toThrow(/u64/);
    const journal = readExt4Journal(
      parseLosslessJson(
        `{"blockSize":4096,"transactions":1,"revoked":[${max}],"blocks":[{"fsBlock":${max},"journalOffset":9007199254741041,"sequence":4294967295,"hint":true}],"truncated":true,"warnings":["cap"]}`,
      ),
    );
    expect(journal.blocks).toEqual([
      { sequence: '4294967295', fsBlock: max, journalOffset: '9007199254741041', hint: true },
    ]);
    expect(journal.revoked).toEqual([max]);
    expect(journal.warnings).toEqual(['cap']);
    const page = readExt4JournalBlocks({
      blockSize: 4096,
      transactions: 1,
      revokedTotal: 1,
      items: journal.blocks,
      nextCursor: 'native',
      truncated: true,
    });
    expect(page).toMatchObject({ nextCursor: 'native', truncated: true });
    expect(page.total).toBeUndefined();
  });

  it('keeps truthful truncation and nested exact byte totals', () => {
    const counts = readDirStats(
      parseLosslessJson(
        '{"nodeId":"part:0","path":"/","fileCount":19999,"dirCount":0,"totalBytes":9007199254741001,"largestFiles":[{"path":"/great","node":{"size":9007199254741001,"inode":9007199254740999}}],"extensions":[{"extension":"bin","count":1,"bytes":9007199254741001}],"earliestTimestamp":null,"latestTimestamp":null,"truncated":true}',
      ),
    );
    expect(counts).toMatchObject({
      fileCount: '19999',
      totalBytes: '9007199254741001',
      truncated: true,
      largestFiles: [{ node: { size: '9007199254741001', inode: '9007199254740999' } }],
      extensions: [{ extension: 'bin', count: '1', bytes: '9007199254741001' }],
    });
  });

  it('decodes BOM and literal U+FFFD without a false warning, but marks invalid UTF-8', () => {
    const literal = readStreamPreview({ encoding: 'hex', data: 'efbbbfefbfbd' }, 6, sourceRef);
    expect(literal).toMatchObject({
      text: '\uFEFF\uFFFD',
      utf8Replaced: false,
      bytesRead: '6',
      reachedLimit: true,
    });
    expect(readStreamPreview({ encoding: 'hex', data: '4100ff' }, 12, sourceRef)).toMatchObject({
      text: 'A\0\uFFFD',
      utf8Replaced: true,
      bytesRead: '3',
      reachedLimit: false,
    });
  });

  it('rejects odd, non-hex, whitespace, wrong encoding and oversized ADS replies', () => {
    for (const data of ['0', 'zz', 'aa\n', '0000'])
      expect(() => readStreamPreview({ encoding: 'hex', data }, 1, sourceRef)).toThrow();
    expect(() => readStreamPreview({ encoding: 'base64', data: '00' }, 1, sourceRef)).toThrow();
  });

  it('discards earlier selection and disposed view replies', async () => {
    const view = forensicsView();
    const got: string[] = [];
    const deferred = deferredValue<string>();
    const first = view.begin();
    const old = deferred.promise.then((value) => {
      if (first()) got.push(value);
    });
    const second = view.begin();
    if (second()) got.push('selected');
    view.close();
    if (second()) got.push('closed');
    deferred.resolve('late');
    await old;
    expect(got).toEqual(['selected']);
  });
});

describe('stream output', () => {
  let root: string;
  let workspace: string;
  let source: string;
  let output: string;
  const now = () => '2026-11-22T00:00:00.000Z';
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'mailuo-ads-'));
    workspace = join(root, 'workspace');
    source = join(root, 'source');
    output = join(root, 'output');
    await Promise.all([workspace, source, output].map((p) => mkdir(p)));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('rejects existing and relative targets, workspace and evidence including resolved parents', async () => {
    const sources = [{ sourcePath: source }] as EvidenceRecord[];
    const file = join(output, 'present');
    await writeFile(file, 'existing');
    await expect(checkedStreamTarget(file, workspace, sources)).rejects.toMatchObject({
      code: 'OUTPUT_EXISTS',
    });
    await expect(checkedStreamTarget('relative', workspace, sources)).rejects.toMatchObject({
      code: 'UNSAFE_PATH',
    });
    await expect(
      checkedStreamTarget(join(workspace, 'new'), workspace, sources),
    ).rejects.toMatchObject({ code: 'WORKSPACE_WRITE' });
    await expect(
      checkedStreamTarget(join(source, 'new'), workspace, sources),
    ).rejects.toMatchObject({ code: 'EVIDENCE_WRITE' });
    const alias = join(output, 'source-alias');
    await symlink(source, alias, 'junction');
    await expect(checkedStreamTarget(join(alias, 'new'), workspace, sources)).rejects.toMatchObject(
      { code: 'EVIDENCE_WRITE' },
    );
  });

  it('does not publish a partial output or replace a target created after admission', async () => {
    const target = join(output, 'export');
    await expect(
      verifiedStreamOutput(
        target,
        async (path) => {
          await writeFile(path, 'partial');
          return '100';
        },
        async () => {},
        now,
      ),
    ).rejects.toMatchObject({ code: 'OUTPUT_VERIFICATION' });
    expect(await readdir(output)).toEqual([]);
    await expect(
      verifiedStreamOutput(
        target,
        async (path) => {
          await writeFile(path, 'payload');
          await writeFile(target, 'keep');
          return '7';
        },
        async () => {},
        now,
      ),
    ).rejects.toMatchObject({ code: 'OUTPUT_EXISTS' });
    expect(await readdir(output)).toEqual(['export']);
    expect(await readFile(target, 'utf8')).toBe('keep');
  });

  it('admits and commits the verified receipt in task_runs without changing schema', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec(
      "PRAGMA user_version = 10; CREATE TABLE cases (id TEXT PRIMARY KEY); INSERT INTO cases VALUES ('case');" +
        taskRunTables,
    );
    const tasks = new TaskService(() => 'task', now, [], 200, {
      port: new SqliteTaskJournal(db),
      ownerPid: process.pid,
    });
    const target = join(output, 'receipt');
    const task = tasks.start(
      'ADS',
      async () =>
        JSON.stringify(
          await verifiedStreamOutput(
            target,
            async (path) => {
              const active = db.prepare("SELECT state FROM task_runs WHERE id='task'").get();
              expect(active?.state).toBe('running');
              await writeFile(path, 'verified bytes');
              return '14';
            },
            async () => {},
            now,
          ),
        ),
      'case',
      true,
      evidenceId,
      { journalKind: 'stream-export', cancellable: false },
    );
    try {
      expect(task.state).toBe('running');
      await tasks.close();
      const row = db.prepare('SELECT state, record FROM task_runs').get()!;
      expect(row.state).toBe('succeeded');
      const record = JSON.parse(String(row.record));
      expect(record.kind).toBe('stream-export');
      expect(JSON.parse(record.summary)).toEqual({
        destination: target,
        bytes: '14',
        verifiedAt: now(),
        sha256: createHash('sha256').update('verified bytes').digest('hex'),
      });
      expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(10);
    } finally {
      db.close();
    }
  });
});

it('preserves the native error and session, but rejects a reply from a released generation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-stream-generation-'));
  const image = join(root, 'sample.img');
  const workspace = join(root, 'workspace');
  await mkdir(workspace);
  await writeFile(image, 'synthetic protocol fixture');
  const info = await stat(image, { bigint: true });
  const node = {
    id: sourceRef.nodeId,
    name: 'host',
    kind: 'file',
    size: 5,
    deleted: false,
    path: '/host',
    timestamps: {},
  };
  const ready = deferredValue<void>();
  const late = deferredValue<unknown>();
  const session = {
    close: vi.fn(async () => {}),
    async request(command: string) {
      switch (command) {
        case 'system get':
          return {};
        case 'images open':
          return {
            id: 'image',
            sourceIdentity: { path: image, device: String(info.dev), fileId: String(info.ino) },
          };
        case 'files list':
          return { items: [node], nextCursor: null, truncated: false };
        case 'files get':
          return node;
        case 'files streams list':
          return [{ name: 'note', size: 5, resident: true }];
        case 'files streams get':
          throw new AppError('invalidInput', 'native stream missing');
        case 'files ext4-journal get':
          ready.resolve();
          return late.promise;
        default:
          throw new Error(command);
      }
    },
  };
  const adapter = new NativeEvidenceAdapter(
    workspace,
    'fixture',
    () => session as unknown as LovelyCarveSession,
  );
  try {
    const evidence = {
      ...(await adapter.register(image)),
      sourcePath: image,
      id: evidenceId,
      caseId: evidenceId,
      kind: 'native',
      createdAt: '',
    } satisfies EvidenceRecord;
    await adapter.open(evidence);
    await adapter.list(evidence, '', 0, 10);
    const file = { evidenceId, path: node.id };
    await expect(
      adapter.filesystemForensics(evidence, {
        ...file,
        operation: 'files.streamPreview',
        streamName: 'missing',
        maxBytes: 12,
      }),
    ).rejects.toMatchObject({ code: 'invalidInput', message: 'native stream missing' });
    expect(session.close).not.toHaveBeenCalled();
    await expect(
      adapter.filesystemForensics(evidence, { ...file, operation: 'files.streams' }),
    ).resolves.toEqual([{ name: 'note', size: '5', resident: true }]);
    const sessionToken = await adapter.sessionToken(evidenceId);
    const viewToken = await adapter.sessionToken(evidenceId, { bindView: true });
    await adapter.iosView(evidence, 'original');
    expect(await adapter.sessionToken(evidenceId)).toBe(sessionToken);
    expect(await adapter.sessionToken(evidenceId, { bindView: true })).not.toBe(viewToken);
    const response = adapter.filesystemForensics(evidence, {
      evidenceId,
      path: '',
      operation: 'files.ext4Journal',
    });
    const rejected = expect(response).rejects.toMatchObject({ code: 'NATIVE_VIEW_CHANGED' });
    await ready.promise;
    await adapter.release(evidenceId);
    late.resolve({ blockSize: 1024, blocks: [], transactions: 0, revoked: [] });
    await rejected;
    expect(session.close).toHaveBeenCalledTimes(1);
  } finally {
    await adapter.close();
    await rm(root, { recursive: true, force: true });
  }
});
