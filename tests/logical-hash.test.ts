/** Controlled native outcomes, real task lifecycle and SQLite. Actual decoding is tested by scripts. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createApplication, type Application } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { AppError, EvidenceHashError } from '@domain/errors';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import type { EvidenceRecord, FileProgress } from '@contracts';
class Controlled extends NativeEvidenceAdapter {
  behavior?: (signal: AbortSignal) => Promise<void>;
  calls = 0;
  override async open() {}
  override async hashLogical(_e: EvidenceRecord, signal: AbortSignal, progress: FileProgress) {
    this.calls++;
    progress('0', '1048576', 'controlled logical read');
    await this.behavior?.(signal);
    progress('1048576', '1048576', 'controlled logical read');
    return {
      sha256: 'ab'.repeat(32),
      bytes: '1048576',
      total: '1048576',
      readFaults: { read_faults_detected: false, synthetic_bytes: '0', bad_regions: [] },
      engine: { fixture: 'controlled' },
    };
  }
}
let root: string, app: Application, e: EvidenceRecord, native: Controlled;
const invoke = async (operation: string, args: any = {}): Promise<any> => {
  const r = await app.invoke({ operation, ...args } as any);
  if (!r.ok) throw new Error(r.error.message);
  return r.data;
};
async function wait(id: string) {
  let t: any;
  await expect
    .poll(async () => {
      t = (await invoke('workspace.get')).tasks.find((t: any) => t.id === id);
      return t.state;
    })
    .toMatch(/^(succeeded|failed|cancelled)$/);
  return t;
}
const start = () => invoke('evidence.hash', { evidenceId: e.id, scope: 'logical-disk' });
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mailuo-logical-unit-'));
  await writeFile(join(root, 'source.vhdx'), 'PHYSICAL_FIXTURE');
  native = new Controlled(join(root, 'workspace'), 'controlled-only');
  app = await createApplication({
    dataRoot: join(root, 'workspace'),
    repoRoot: resolve('.'),
    nativePort: native,
  });
  const c = await invoke('cases.create', { name: 'Logical hash outcome unit' });
  e = await invoke('evidence.addNative', { caseId: c.id, path: join(root, 'source.vhdx') });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await app.close();
  await rm(root, { recursive: true, force: true });
});
it('uses the logical port and virtual size, then persists scope and native audit after restart', async () => {
  const t = await wait((await start()).id);
  expect(t.state).toBe('succeeded');
  expect(native.calls).toBe(1);
  expect(t.total).toBe('1048576');
  expect(t.evidenceOperation.sourceFingerprint.size).toBe('16');
  expect(t.evidenceOperation.scope).toBe('logical-disk');
  await app.close();
  app = await createApplication({
    dataRoot: join(root, 'workspace'),
    repoRoot: resolve('.'),
    nativePort: native,
  });
  const record = (await invoke('evidence.operations', { evidenceId: e.id })).items[0];
  expect(record.result.sha256).toBe('ab'.repeat(32));
  expect(record.result.readFaults.synthetic_bytes).toBe('0');
  expect(record.finishedAt).toBe(t.evidenceOperation.finishedAt);
});
it('persists strict read/audit failure with no digest and retains native diagnostics', async () => {
  native.behavior = async () => {
    throw new EvidenceHashError(
      'INCOMPLETE_RESULT',
      'controlled audited read failure',
      {
        read_faults_detected: true,
        synthetic_bytes: '512',
        bad_regions: [{ offset: '4096', len: '512' }],
      },
      { nativeError: { code: 'corruptData' } },
    );
  };
  const t = await wait((await start()).id);
  expect(t.state).toBe('failed');
  expect(t.result).toBeUndefined();
  const record = (await invoke('evidence.operations', { evidenceId: e.id })).items[0];
  expect(record.result.readFaults.synthetic_bytes).toBe('512');
  expect(record.result.engine.nativeError.code).toBe('corruptData');
});
it('release cancels the owned logical task and retains its cancelled record', async () => {
  let entered!: () => void;
  const ready = new Promise<void>((r) => {
    entered = r;
  });
  native.behavior = async (signal) => {
    entered();
    await new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }));
    throw new AppError('TASK_CANCELLED', 'cancelled');
  };
  const t = await start();
  await ready;
  await expect(start()).rejects.toThrow(/长任务/);
  await invoke('evidence.closeNative', { evidenceId: e.id });
  expect((await wait(t.id)).state).toBe('cancelled');
  expect(
    (await invoke('evidence.operations', { evidenceId: e.id })).items[0].result.sha256,
  ).toBeUndefined();
});
it('a confirmed native success wins a late cancel', async () => {
  let entered!: () => void;
  const ready = new Promise<void>((r) => {
    entered = r;
  });
  native.behavior = async (signal) => {
    entered();
    await new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }));
  };
  const t = await start();
  await ready;
  await invoke('tasks.cancel', { taskId: t.id });
  expect((await wait(t.id)).state).toBe('succeeded');
});
it('SOURCE_CHANGED retains the saved fingerprint and never emits a complete hash', async () => {
  native.behavior = async () => {
    throw new AppError('SOURCE_CHANGED', 'controlled source change');
  };
  const t = await wait((await start()).id);
  expect(t.evidenceOperation.result.errorCode).toBe('SOURCE_CHANGED');
  expect(t.result).toBeUndefined();
  expect((await invoke('workspace.get')).evidence[0].sourceFingerprint).toEqual(
    e.sourceFingerprint,
  );
});
it('terminal save failure retains computed output but explicitly marks history unsaved', async () => {
  vi.spyOn(SqliteWorkspaceRepository.prototype, 'insertEvidenceOperation').mockImplementation(
    () => {
      throw new Error('controlled SQLite failure');
    },
  );
  const t = await wait((await start()).id);
  expect(t.state).toBe('failed');
  expect(t.evidenceOperation.historySaved).toBe(false);
  expect(t.result).toBe('ab'.repeat(32));
  expect(t.evidenceOperation.result.errorCode).toBe('RESULT_SAVE_FAILED');
});
