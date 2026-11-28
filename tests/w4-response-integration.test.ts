import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createApplication, type Application } from '@application';
import type {
  AppResponse,
  WiResponseAuditRead,
  WiResponseExecution,
  WiResponsePreflight,
  WiResponseTarget,
} from '@contracts';
import { WorkspaceResponseAuditFile } from '@adapters/response-audit-file';
import { WinInspectResponseAdapter } from '@adapters/wininspect-response';
import { fixtureResponseHost, syntheticResponsePort } from './fixtures/w4-response-fixture';

let root: string;
let app: Application | undefined;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mailuo-w4-'));
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  await rm(root, { recursive: true, force: true });
});

function data<T>(response: AppResponse): T {
  if (!response.ok) throw new Error(response.error.code + ': ' + response.error.message);
  return response.data as T;
}
const denied = { ok: false, error: { code: 'WI_RESPONSE_MODE_FORBIDDEN' } };
const auditRequest = { operation: 'response.readAudit' };

it('persists JSONL and permits collection to read it without enabling target access', async () => {
  const audit = new WorkspaceResponseAuditFile(root);
  app = await createApplication({
    dataRoot: root,
    repoRoot: resolve('.'),
    responseAuditFile: audit,
    responseBackend: {
      port: syntheticResponsePort(),
      sha256: fixtureResponseHost.executableSha256,
    },
  });
  const invoke = app.invoke;
  expect(app.responseBoundary(auditRequest)).toMatchObject(denied);
  expect(await invoke(auditRequest)).toMatchObject(denied);
  const { sessionId } = data<{ sessionId: string }>(
    await invoke({ operation: 'wiMode.enter', confirmed: fixtureResponseHost }),
  );
  const [target] = data<WiResponseTarget[]>(
    await invoke({ operation: 'response.targets', sessionId }),
  );
  async function execute() {
    const snapshot = data<WiResponsePreflight>(
      await invoke({
        operation: 'response.preflight',
        sessionId,
        targetRef: target.targetRef,
        action: 'delete_task',
      }),
    );
    return data<WiResponseExecution>(
      await invoke({
        operation: 'response.execute',
        sessionId,
        snapshotId: snapshot.snapshotId,
        fingerprint: snapshot.fingerprint,
      }),
    );
  }
  const first = await execute();
  expect(first).toMatchObject({ auditPersisted: true, receipt: { status: 'partial' } });
  expect(JSON.parse(await readFile(audit.source, 'utf8'))).toMatchObject({
    mode: 'live-response',
    runId: first.receipt.runId,
    receipt: first.receipt,
  });
  await writeFile(audit.source, '{}', { flag: 'a' });
  expect(await execute()).toMatchObject({ auditPersisted: false, receipt: { status: 'partial' } });
  expect(await invoke(auditRequest)).toMatchObject({
    ok: false,
    error: { code: 'WI_RESPONSE_AUDIT_CORRUPT' },
  });
  const input = JSON.parse((await readFile(audit.source, 'utf8')).split('\n')[0]);
  await writeFile(audit.source, JSON.stringify(input) + '\n');
  data(await invoke({ operation: 'wiMode.select', mode: 'live-collection' }));
  const history = data<WiResponseAuditRead>(
    await invoke({ ...auditRequest, runId: first.receipt.runId }),
  );
  expect(history).toMatchObject({
    source: audit.source,
    integrity: 'structurally-verified',
    entries: [{ receipt: first.receipt }],
  });
  expect(await invoke({ operation: 'response.targets', sessionId })).toMatchObject(denied);
  data(await invoke({ operation: 'wiMode.enter', confirmed: fixtureResponseHost }));
  expect(await invoke({ operation: 'response.targets', sessionId })).toMatchObject({
    ok: false,
    error: { code: 'WI_RESPONSE_SESSION' },
  });
});

it('refuses a hard-linked audit file and leaves its bytes unchanged', async () => {
  const file = new WorkspaceResponseAuditFile(root);
  expect(await file.readText()).toBeNull();
  const original = join(root, 'source.jsonl');
  await writeFile(original, 'protected\n');
  await link(original, file.source);
  await expect(file.readText()).rejects.toMatchObject({ code: 'WI_RESPONSE_AUDIT_PATH' });
  await expect(file.appendLine('should-not-write\n')).rejects.toMatchObject({
    code: 'WI_RESPONSE_AUDIT_PATH',
  });
  expect(await readFile(original, 'utf8')).toBe('protected\n');
});

it.skipIf(process.platform !== 'win32')(
  'rejects wrong binary SHA and checks file paths before launch',
  async () => {
    const fake = join(root, 'not-executable.exe');
    await writeFile(fake, 'test bytes');
    const artifact = { path: fake, sha256: 'a'.repeat(64) };
    const check = vi.fn(async () => {});
    const adapter = new WinInspectResponseAdapter(artifact, () => [root], check);
    await expect(adapter.describe()).rejects.toMatchObject({ code: 'WI_WORKER_CHANGED' });
    await expect(adapter.hashFile(fake)).rejects.toMatchObject({ code: 'WI_RESPONSE_PATH' });
    await expect(adapter.hashFile(fake + ':secret')).rejects.toMatchObject({
      code: 'WI_RESPONSE_PATH',
    });
    const inaccessible = join(root, randomUUID());
    await mkdir(inaccessible);
    const reparse = new Error('reparse point');
    const guarded = new WinInspectResponseAdapter(
      artifact,
      () => [],
      async () => {
        throw reparse;
      },
    );
    await expect(guarded.hashFile(join(inaccessible, 'test.txt'))).rejects.toBe(reparse);
  },
);
