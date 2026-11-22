import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { effectScope, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { readStructuredResult } from '@adapters/native-structured-preview';
import { createApplication } from '@application';
import { parseLosslessJson } from '@domain/json';
import { AppError } from '@domain/errors';
import {
  binaryPreviewSchema,
  ggufPreviewSchema,
  requestSchema,
  sourceRefSchema,
  zipMemberReadLimit,
  type AppResponse,
  type CaseRecord,
  type EvidenceRecord,
  type FilePage,
  type NativeSource,
} from '@contracts';
import { usePreviewRead } from '../apps/desktop/src/features/usePreviewRead';

const member = {
  operation: 'files.zipMember',
  evidenceId: randomUUID(),
  path: 'opaque:archive.zip',
  memberPath: 'nested/文件.txt',
} as const;
const origin: NativeSource = {
  engine: 'lovelycarve',
  evidenceId: member.evidenceId,
  nodeId: member.path,
  imageId: 'native-image',
  sourcePath: '/synthetic/image',
};
const elf = {
  kind: 'elf',
  format: 'ELF64',
  endianness: 'LSB',
  machine: 62,
  machineLabel: 'x64',
  osAbi: 0,
  osAbiLabel: 'System V',
  elfType: 'DYN',
  isPie: false,
  entry: '0xffffffffffffffff',
  interpreter: null,
  soname: null,
  needed: [],
  rpaths: [],
  runpaths: [],
  buildId: null,
  securityFlags: [],
  programHeaders: [
    {
      ptype: 'LOAD',
      perms: 'r--',
      offset: '18446744073709551615',
      vaddr: '0xfedcba9876543210',
      filesz: 26,
      memsz: 40,
      unknown: false,
    },
  ],
  sections: [],
  symbolSummary: {
    dynsymCount: 0,
    symtabCount: 0,
    stripped: true,
    exported: [],
    imported: [],
    exportedTruncated: true,
    importedTruncated: false,
  },
  fileSize: 128,
  truncated: true,
  parseWarnings: ['native diagnostic'],
};
const gguf = {
  version: 3,
  tensorCount: 1,
  metadataKvCount: 1,
  fileSize: 200,
  alignment: 32,
  tensorDataOffset: 64,
  totalParameters: 1,
  architecture: null,
  name: 'synthetic',
  fileType: null,
  quantization: null,
  tensorTypes: [],
  metadata: [
    {
      key: 'synthetic.i64',
      typeName: 'i64',
      value: '-9223372036854775808',
      arrayLen: null,
      arrayPreview: null,
    },
  ],
  tensors: [],
  tensorsTruncated: true,
  parseWarnings: ['partial metadata'],
};
const failure = (code: string) => ({ ok: false, error: { code } });
function data<T>(response: AppResponse) {
  if (!response.ok) throw new Error(response.error.code + ': ' + response.error.message);
  return response.data as T;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe('LC10 structured preview', () => {
  it('exposes five operations and enforces ZIP byte and member-path boundaries', () => {
    for (const operation of ['files.binary', 'files.gguf', 'files.zip', 'files.vimSwap'])
      expect(requestSchema.safeParse({ ...member, operation }).success).toBe(true);
    expect(requestSchema.parse(member)).toMatchObject({ maxBytes: zipMemberReadLimit });
    for (const maxBytes of [1, zipMemberReadLimit])
      expect(requestSchema.safeParse({ ...member, maxBytes }).success).toBe(true);
    for (const maxBytes of [0, -1, 1.5, '1', zipMemberReadLimit + 1])
      expect(requestSchema.safeParse({ ...member, maxBytes }).success).toBe(false);
    for (const memberPath of ['', '/host', 'a\\b', 'a/../b', 'bad\0name'])
      expect(requestSchema.safeParse({ ...member, memberPath }).success).toBe(false);
  });

  it('keeps lossless file offsets, virtual addresses, diagnostics and unknown nested fields', () => {
    const raw = parseLosslessJson(
      JSON.stringify(elf).replace('"18446744073709551615"', '18446744073709551615'),
    );
    expect(binaryPreviewSchema.parse(raw)).toMatchObject({
      entry: '18446744073709551615',
      fileSize: '128',
      truncated: true,
      parseWarnings: elf.parseWarnings,
      programHeaders: [
        {
          offset: '18446744073709551615',
          vaddr: '18364758544493064720',
          filesz: '26',
          memsz: '40',
          unknown: false,
        },
      ],
      symbolSummary: { exportedTruncated: true },
    });
    expect(binaryPreviewSchema.safeParse({ ...elf, fileSize: 2 ** 53 }).success).toBe(false);
    expect(
      binaryPreviewSchema.safeParse({ ...elf, fileSize: '18446744073709551616' }).success,
    ).toBe(false);
  });

  it('rejects missing structure and keeps signed metadata as native text', () => {
    expect(binaryPreviewSchema.safeParse({ kind: 'elf', sections: [] }).success).toBe(false);
    expect(ggufPreviewSchema.parse(gguf)).toMatchObject({
      totalParameters: '1',
      tensorsTruncated: true,
      metadata: gguf.metadata,
      parseWarnings: gguf.parseWarnings,
    });
    expect(ggufPreviewSchema.safeParse({ ...gguf, metadata: null }).success).toBe(false);
  });

  it('rejects invalid encodings, malformed hex and oversized ZIP member responses', () => {
    for (const raw of [
      { encoding: 'base64', data: 'Zg==' },
      { encoding: 'hex', data: 'f' },
      { encoding: 'hex', data: '0z' },
      { encoding: 'hex', data: 'ff\n' },
      { encoding: 'hex', data: '1011' },
    ]) {
      expect(() =>
        readStructuredResult({ ...member, maxBytes: 1 }, raw, origin, '/archive.zip'),
      ).toThrow(expect.objectContaining({ code: 'ENGINE_SCHEMA' }));
    }
  });

  it('reports exact bytes, distinguishes decoding replacement from a literal �, and locates the member inside its archive', () => {
    const request = { ...member, maxBytes: 3 };
    const malformed = readStructuredResult(
      request,
      { encoding: 'hex', data: '41FF' },
      origin,
      '/archive.zip',
    );
    expect(malformed.data).toMatchObject({
      bytesRead: 2,
      text: 'A�',
      utf8Replaced: true,
      reachedLimit: false,
    });
    expect(sourceRefSchema.parse(malformed.sourceRef)).toMatchObject({
      basis: 'logical-only',
      evidenceId: member.evidenceId,
      nodeId: member.path,
      displayPath: '/archive.zip',
      memberPath: member.memberPath,
      limitation: expect.stringContaining('归档'),
    });
    expect(malformed.sourceRef.ranges).toBeUndefined();
    expect(
      readStructuredResult(
        request,
        { encoding: 'hex', data: 'efbfbd', next: null },
        origin,
        '/archive.zip',
      ).data,
    ).toMatchObject({
      bytesRead: 3,
      text: '�',
      utf8Replaced: false,
      reachedLimit: true,
      next: null,
    });
    expect(
      readStructuredResult(request, { encoding: 'hex', data: '' }, origin, '/archive.zip').data,
    ).toMatchObject({ bytesRead: 0, text: '', utf8Replaced: false });
  });

  it('discards old results, old errors and disposed reads without clearing the latest loading state', async () => {
    const evidence = ref('first'),
      file = ref('archive'),
      revision = ref(0),
      view = ref('zip');
    const scope = effectScope();
    const state = scope.run(() =>
      usePreviewRead<string>(() => [evidence.value, file.value, revision.value, view.value]),
    )!;
    const old = deferred<string>(),
      current = deferred<string>();
    const stale = state.read(() => old.promise);
    file.value = 'other';
    const active = state.read(() => current.promise);
    old.resolve('stale file');
    await stale;
    expect(state.busy.value).toBe(true);
    expect(state.result.value).toBeUndefined();
    current.resolve('current file');
    await active;
    expect(state.result.value).toBe('current file');
    for (const invalidate of [
      () => (view.value = 'elf'),
      () => revision.value++,
      () => (evidence.value = 'second'),
      () => scope.stop(),
    ]) {
      const pending = deferred<string>();
      const call = state.read(() => pending.promise);
      invalidate();
      pending.reject(new Error('stale error'));
      await call;
      expect(state.result.value).toBeUndefined();
      expect(state.busy.value).toBe(false);
      expect(state.error.value).toBe('');
    }
  });

  it('checks application input, preserves parser errors, and refuses a native reply delivered after release', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mailuo-structured-'));
    const source = join(root, 'evidence'),
      dataRoot = join(root, 'workspace');
    const logicalSource = join(root, 'logical');
    await mkdir(source);
    await mkdir(logicalSource);
    await writeFile(join(source, 'a.txt'), 'inert');
    await writeFile(join(source, 'b.txt'), 'inert');
    const arrived = deferred<void>(),
      reply = deferred<unknown>();
    const nativePort = new NativeEvidenceAdapter(dataRoot, process.execPath, (exe, cwd) => {
      const session = new LovelyCarveSession(exe, {
        cwd,
        prefixArgs: [resolve('tests/fixtures/native-evidence-peer.mjs')],
      });
      const request = session.request.bind(session);
      session.request = async (command, args, timeout) => {
        if (command === 'files gguf get')
          throw new AppError('internal', 'synthetic parser rejection');
        if (command === 'files binary get') {
          arrived.resolve();
          return reply.promise;
        }
        return request(command, args, timeout);
      };
      return session;
    });
    const app = await createApplication({ dataRoot, repoRoot: resolve('.'), nativePort });
    try {
      const { id: caseId } = data<CaseRecord>(
        await app.invoke({ operation: 'cases.create', name: 'LC10 unit' }),
      );
      const { id: logical } = data<EvidenceRecord>(
        await app.invoke({ operation: 'evidence.addDirectory', caseId, path: logicalSource }),
      );
      expect(
        await app.invoke({ operation: 'files.binary', evidenceId: logical, path: 'a.txt' }),
      ).toMatchObject(failure('UNSUPPORTED_OPERATION'));
      const { id: evidenceId } = data<EvidenceRecord>(
        await app.invoke({ operation: 'evidence.addNative', caseId, path: source }),
      );
      const { items } = data<FilePage>(await app.invoke({ operation: 'files.list', evidenceId }));
      const path = items[0].path;
      expect(
        await app.invoke({ ...member, evidenceId, path, maxBytes: zipMemberReadLimit + 1 }),
      ).toMatchObject(failure('INVALID_REQUEST'));
      expect(
        await app.invoke({ operation: 'files.binary', evidenceId, path: 'other-context' }),
      ).toMatchObject(failure('NODE_CONTEXT'));
      expect(await app.invoke({ operation: 'files.gguf', evidenceId, path })).toMatchObject({
        ok: false,
        error: { code: 'internal', message: 'synthetic parser rejection' },
      });
      const pending = app.invoke({ operation: 'files.binary', evidenceId, path });
      await arrived.promise;
      expect(await app.invoke({ operation: 'evidence.closeNative', evidenceId })).toMatchObject({
        ok: true,
      });
      reply.resolve(elf);
      expect(await pending).toMatchObject(failure('ENGINE_SESSION_CLOSED'));
      expect(await app.invoke({ operation: 'files.binary', evidenceId, path })).toMatchObject(
        failure('ENGINE_SESSION_CLOSED'),
      );
    } finally {
      reply.resolve(elf);
      await app.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
