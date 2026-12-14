import { mkdtemp, mkdir, symlink, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApplication } from '@application';
import {
  caseSystemRequests,
  nativeLedger,
  requestSchema,
  type AppRequest,
  type EvidenceRecord,
  type CaseRecord,
} from '@contracts';
import { AppError } from '@domain/errors';
import type { NativeEvidencePort } from '@domain/ports';
import {
  runNativeSystem,
  workspacePath,
  sourceState,
  caseRegistry,
} from '@adapters/native-case-system';
import { createNativeCaseScope } from '../apps/desktop/src/features/native-case-scope';

const scratch: string[] = [];
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-e6a-test-'));
  scratch.push(root);
  return root;
}
afterEach(async () => {
  await Promise.all(scratch.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('E6-A contracts and dispatch', () => {
  it('dispatches exactly the eight scoped entries and rejects unconfirmed requests before the adapter', async () => {
    const root = await fixture();
    const native = {
      register: async (path: string) => ({
        root: path,
        name: 'E6-A',
        sourceFingerprint: {
          path,
          kind: 'file',
          device: '1',
          fileId: '2',
          size: '10',
          mtimeNs: '0',
          capturedAt: new Date().toISOString(),
          origin: 'registered',
        },
      }),
      open: async () => ({ id: 'test-session' }),
      close: vi.fn(async () => undefined),
      nativeCaseSystem: vi.fn(async (_record, request) => ({ operation: request.operation })),
      nativeSystem: vi.fn(async (request) => ({ operation: request.operation })),
    };
    const app = await createApplication({
      dataRoot: join(root, 'work'),
      repoRoot: resolve('.'),
      nativePort: native as unknown as NativeEvidencePort,
    });
    async function call<T>(req: AppRequest) {
      const result = await app.invoke(req);
      if (!result.ok) throw new Error(JSON.stringify(result));
      return result.data as T;
    }
    try {
      const c = await call<CaseRecord>({ operation: 'cases.create', name: 'E6-A' });
      const source = join(root, 'synthetic.img');
      await writeFile(source, Buffer.alloc(10));
      const { id: evidenceId } = await call<EvidenceRecord>({
        operation: 'evidence.addNative',
        caseId: c.id,
        path: source,
      });
      const messages = [
        { operation: 'evidence.nativeImages', evidenceId },
        { operation: 'cases.nativeList' },
        { operation: 'cases.nativeRemove', evidenceId, confirmed: true },
        { operation: 'cases.nativeRename', evidenceId, name: 'Renamed' },
        { operation: 'cases.nativeEvidenceList', evidenceId },
        {
          operation: 'cases.nativeEvidenceRemove',
          evidenceId,
          imageId: 'some-native-id',
          confirmed: true,
        },
        { operation: 'system.pathsGet', path: '' },
        { operation: 'system.pathsReveal', target: 'workspace' },
      ] as const satisfies readonly AppRequest[];
      expect(messages).toHaveLength(caseSystemRequests.length);
      for (const message of messages) {
        expect(requestSchema.safeParse(message).success).toBe(true);
        expect(await call(message)).toEqual({ operation: message.operation });
      }
      for (const message of [messages[2], messages[5]]) {
        expect(await app.invoke({ ...message, confirmed: false })).toMatchObject({
          ok: false,
          error: { code: 'INVALID_REQUEST' },
        });
      }
      expect(await app.invoke({ ...messages[7], path: source })).toMatchObject({
        ok: false,
        error: { code: 'INVALID_REQUEST' },
      });
      expect(native.nativeCaseSystem).toHaveBeenCalledTimes(5);
      expect(native.nativeSystem).toHaveBeenCalledTimes(3);
    } finally {
      await app.close();
    }
  });

  it('retains lossless u64 values and rejects unsafe numbers', () => {
    const value = {
      imageId: 'abc',
      path: '/root',
      sourceFormat: 'raw',
      sizeBytes: '18446744073709551615',
      addedAt: '',
    };
    expect(nativeLedger.parse([value])[0]?.sizeBytes).toEqual(value.sizeBytes);
    expect(nativeLedger.safeParse([{ ...value, sizeBytes: Number(value.sizeBytes) }]).success).toBe(
      false,
    );
  });

  it('keeps native not-open and lock errors, not empty rows', async () => {
    const root = await fixture();
    const native = {
      register: async (path: string) => ({
        root: path,
        name: 'E6-A',
        sourceFingerprint: {
          path,
          kind: 'file',
          device: '1',
          fileId: '2',
          size: '4',
          mtimeNs: '0',
          capturedAt: new Date().toISOString(),
          origin: 'registered',
        },
      }),
      open: async () => ({ id: 'test-session' }),
      close: async () => undefined,
      nativeCaseSystem: async () => {
        throw new AppError(code, 'fixed native precondition');
      },
    } as unknown as NativeEvidencePort;
    let code = 'CASE_NOT_OPEN';
    const app = await createApplication({
      dataRoot: join(root, 'work'),
      repoRoot: resolve('.'),
      nativePort: native,
    });
    try {
      const created = await app.invoke({ operation: 'cases.create', name: 'E6-A precondition' });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      const source = join(root, 'source.img');
      await writeFile(source, 'test');
      const evidence = await app.invoke({
        operation: 'evidence.addNative',
        caseId: (created.data as CaseRecord).id,
        path: source,
      });
      expect(evidence.ok).toBe(true);
      if (!evidence.ok) return;
      const evidenceId = (evidence.data as EvidenceRecord).id;
      expect(await app.invoke({ operation: 'cases.nativeEvidenceList', evidenceId })).toMatchObject(
        { ok: false, error: { code } },
      );
      code = 'CASE_LOCKED';
      expect(
        await app.invoke({ operation: 'cases.nativeRemove', evidenceId, confirmed: true }),
      ).toMatchObject({ ok: false, error: { code } });
    } finally {
      await app.close();
    }
  });
});

describe('controlled paths and session scope', () => {
  it('admits only workspace-relative metadata queries and never follows links to exit', async () => {
    const root = await fixture();
    const work = join(root, 'workspace');
    await mkdir(work);
    const entry = join(work, 'known');
    await writeFile(entry, 'test');
    await symlink(root, join(work, 'escape'), 'junction');
    const req = vi.fn(async () => ({
      exists: true,
      isFile: true,
      isDirectory: false,
      isSymlink: false,
    }));
    expect(
      await runNativeSystem(
        work,
        { request: req },
        { operation: 'system.pathsGet', path: 'known' },
        false,
      ),
    ).toEqual({ path: entry, exists: true, isFile: true, isDirectory: false, isSymlink: false });
    for (const path of [
      '../x',
      '/tmp',
      'C:/Windows',
      'C:\\Windows',
      'escape/other',
      'COM1.txt',
      'file:stream',
    ])
      await expect(workspacePath(work, path, { inspectLink: true })).rejects.toMatchObject({
        code: 'PATH_OUTSIDE_WORKSPACE',
      });
    expect(await workspacePath(work, 'escape', { inspectLink: true })).toBe(join(work, 'escape'));
    await expect(
      runNativeSystem(
        work,
        { request: req },
        { operation: 'system.pathsReveal', target: 'workspace' },
        false,
      ),
    ).rejects.toMatchObject({ code: 'REVEAL_UNSUPPORTED' });
    expect(req).toHaveBeenCalledTimes(1);
    expect(await sourceState(entry, [entry])).toBe('present');
    expect(await sourceState(join(work, 'absent'), [join(work, 'absent')])).toBe('missing');
    expect(await sourceState(join(work, 'escape'), [entry])).toBe('unverified');
  });

  it.runIf(process.platform === 'linux' || process.platform === 'win32')(
    'rejects a corrupt registry instead of accepting upstream empty output',
    async () => {
      const root = await fixture();
      const data = join(root, 'native-plugins/app.lovelycarve');
      await mkdir(data, { recursive: true });
      const send = { request: vi.fn(async () => []) };
      expect(await caseRegistry(root, send)).toEqual([]);
      await writeFile(join(data, 'case_index.json'), '{');
      await expect(caseRegistry(root, send)).rejects.toMatchObject({
        code: 'CASE_REGISTRY_INVALID',
      });
      expect(send.request).toHaveBeenCalledTimes(1);
    },
  );

  it('ignores a late reply after a switch, and after release of the same acquisition', async () => {
    let key = 'case-1/evidence-1/generation-1';
    const scope = createNativeCaseScope(() => key);
    const obsolete = scope.capture();
    await Promise.resolve();
    key = 'case-1/evidence-2/generation-2';
    expect(obsolete()).toBe(false);
    const released = scope.capture();
    scope.invalidate();
    expect(released()).toBe(false);
    expect(scope.capture()()).toBe(true);
  });
});
