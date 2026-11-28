import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApplication, type Application } from '@application';
import {
  wiResponseRequestSchema,
  type WiMode,
  type WiResponseActionReceipt,
  type WiResponsePreflight,
} from '@contracts';
import { responseModeRejection } from '@modules/response/src/mode-policy';
import { ResponseApproval } from '@modules/response/src/approval';

const id = '11223344-1234-4567-8123-112233445566';
const preflight = {
  operation: 'response.preflight',
  sessionId: id,
  targetRef: id,
  action: 'kill_process',
};
const execute = {
  operation: 'response.execute',
  sessionId: id,
  snapshotId: id,
  fingerprint: 'a'.repeat(64),
};
const audit = { operation: 'response.readAudit', runId: id };
const denied = { ok: false, error: { code: 'WI_RESPONSE_MODE_FORBIDDEN' } };

function approvalFixture() {
  const fixtureHost = {
    machineId: 'fixture-machine',
    hostname: 'fixture-host',
    userSid: 'S-1-5-21-1001',
    integrityRid: '8192',
    elevated: false,
    executableSha256: 'b'.repeat(64),
  };
  const snapshot: WiResponsePreflight = {
    runId: '21223344-1234-4567-8123-112233445566',
    snapshotId: id,
    fingerprint: execute.fingerprint,
    targetRef: id,
    host: fixtureHost,
    action: 'kill_process',
    observedAt: '2026-11-28T03:00:00.000Z',
    expiresAt: '2026-11-28T03:01:00.000Z',
    sourceTime: null,
    before: [{ name: 'startTimeFiletime', value: '18446744073709551615' }],
    impact: 'Fixture',
    permissions: ['Fixture'],
    reversibility: 'No',
    plannedBackups: [],
  };
  const native = {
    inspect: vi.fn(async () => fixtureHost),
    preflight: vi.fn(async () => snapshot),
    execute: vi.fn(
      async (): Promise<WiResponseActionReceipt> => ({
        runId: snapshot.runId,
        snapshotId: snapshot.snapshotId,
        fingerprint: snapshot.fingerprint,
        action: snapshot.action,
        targetRef: snapshot.targetRef,
        host: fixtureHost,
        executedAt: snapshot.observedAt,
        status: 'partial',
        after: [],
        backups: [],
        residuals: ['fixture residue'],
        detail: 'Fixture',
      }),
    ),
  };
  const append = vi.fn(async () => {});
  const clock = vi.fn(() => new Date(snapshot.observedAt));
  const service = new ResponseApproval(
    native,
    { append },
    fixtureHost.executableSha256,
    () => id,
    clock,
  );
  return {
    fixtureHost,
    native,
    append,
    clock,
    service,
    snapshot,
    approve: () =>
      service.preflight({ ...preflight, operation: 'response.preflight', action: 'kill_process' }),
    execute: (fingerprint = execute.fingerprint) =>
      service.execute({ ...execute, operation: 'response.execute', fingerprint }),
  };
}

describe('WI14 approval state machine (fixture ports)', () => {
  it('rejects a changed host and requires a separate, one-use confirmation', async () => {
    const f = approvalFixture();
    await expect(f.approve()).rejects.toMatchObject({ code: 'WI_RESPONSE_SESSION' });
    await expect(f.service.enter({ ...f.fixtureHost, hostname: 'other' })).rejects.toMatchObject({
      code: 'WI_RESPONSE_HOST_CHANGED',
    });
    await f.service.enter(f.fixtureHost);
    await expect(f.execute()).rejects.toMatchObject({ code: 'WI_RESPONSE_CONFIRMATION' });
    expect((await f.approve()).before[0].value).toBe('18446744073709551615');
    await expect(f.execute('9'.repeat(64))).rejects.toMatchObject({
      code: 'WI_RESPONSE_CONFIRMATION',
    });
    expect(f.native.execute).not.toHaveBeenCalled();
    const first = f.execute();
    await expect(f.execute()).rejects.toMatchObject({ code: 'WI_RESPONSE_BUSY' });
    await expect(first).resolves.toMatchObject({
      auditPersisted: true,
      receipt: { status: 'partial' },
    });
    await expect(f.execute()).rejects.toMatchObject({ code: 'WI_RESPONSE_CONFIRMATION' });
    expect(f.native.execute).toHaveBeenCalledTimes(1);
  });

  it('separates audit failure, expiration, and loss of a trusted action receipt', async () => {
    const f = approvalFixture();
    await f.service.enter(f.fixtureHost);
    await f.approve();
    f.clock.mockReturnValueOnce(new Date(f.snapshot.expiresAt));
    await expect(f.execute()).rejects.toMatchObject({ code: 'WI_RESPONSE_CONFIRMATION' });
    expect(f.native.execute).not.toHaveBeenCalled();
    await f.approve();
    f.append.mockRejectedValueOnce(new Error('disk full'));
    await expect(f.execute()).resolves.toMatchObject({
      receipt: { status: 'partial', residuals: ['fixture residue'] },
      auditPersisted: false,
      auditError: 'disk full',
    });
    await f.approve();
    f.native.execute.mockRejectedValueOnce(new Error('worker disconnected'));
    await expect(f.execute()).resolves.toMatchObject({
      receipt: { status: 'unconfirmed' },
      auditPersisted: true,
    });
  });
});

describe('WI14 response boundary', () => {
  it('rejects unknown fields and raw target values in response requests', () => {
    for (const request of [preflight, execute, audit]) {
      expect(wiResponseRequestSchema.safeParse(request).success).toBe(true);
      for (const field of [
        { pid: '42' },
        { path: 'C:\\test\\dummy.txt' },
        { location: 'HKCU\\test' },
        { serviceName: 'dummy' },
        { ip: '192.0.2.1' },
        { taskName: 'dummy' },
        { command: 'anything' },
        { mode: 'live-response' },
      ]) {
        expect(wiResponseRequestSchema.safeParse({ ...request, ...field }).success).toBe(false);
      }
    }
    expect(wiResponseRequestSchema.safeParse({ ...preflight, targetRef: '42' }).success).toBe(
      false,
    );
    expect(wiResponseRequestSchema.safeParse({ ...execute, fingerprint: 'abc' }).success).toBe(
      false,
    );
  });

  it.each<WiMode>(['read-only-case', 'live-collection'])(
    '%s rejects confirmation routes and unrecognized response routes',
    (mode) => {
      for (const request of [preflight, execute, { operation: 'response.shell' }]) {
        expect(responseModeRejection(request, mode)).toMatchObject(denied);
      }
      expect(
        responseModeRejection({ operation: 'acquisition.analyzeOffline' }, mode),
      ).toBeUndefined();
    },
  );

  it('permits only the explicit audit read in collection and ignores caller-supplied mode', () => {
    expect(responseModeRejection(audit, 'read-only-case')).toMatchObject(denied);
    expect(responseModeRejection(audit, 'live-collection')).toBeUndefined();
    expect(responseModeRejection(execute, 'live-response')).toBeUndefined();
    expect(
      responseModeRejection({ ...execute, mode: 'live-response' }, 'read-only-case'),
    ).toMatchObject(denied);
  });
});

describe('application WI14 entry without a live-response session', () => {
  let root: string;
  let app: Application;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'mailuo-response-mode-'));
    app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
  });
  afterAll(async () => {
    await app?.close();
    if (root) await rm(root, { recursive: true, force: true });
  });
  it('refuses WI14 requests before case lookup and still serves workspace reads', async () => {
    for (const request of [
      { ...preflight, mode: 'live-response', path: 'C:\\test\\dummy.txt' },
      execute,
      audit,
    ]) {
      expect(await app.invoke(request)).toMatchObject(denied);
    }
    expect(await app.invoke({ operation: 'workspace.get' })).toMatchObject({ ok: true });
  });
});
