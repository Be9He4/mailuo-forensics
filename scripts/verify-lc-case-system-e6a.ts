/** Native/app differential on isolated synthetic FAT12; never opens a host file manager. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rename, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { AppError } from '@domain/errors';
import { pluginSessionEnv } from '@adapters/native-plugins-analysis';
import { createApplication } from '@application';
import {
  controlledPathInfo,
  nativeCaseProfile,
  nativeCaseRegistry,
  nativeLedger,
  sessionImages,
  type AppRequest,
  type CaseRecord,
  type EvidenceRecord,
  type NativeCaseRuntime,
} from '@contracts';
import { syntheticFat12 } from './synthetic-fat12';

const repoRoot = resolve('.');
const cliPath = resolve(
  process.env.MAILUO_LC_CLI ?? 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli',
);
await mkdir('.work', { recursive: true });
const root = await mkdtemp(resolve('.work/lc-e6a-native-'));
console.log(root);
const dataRoot = join(root, 'workspace');
const controlRoot = join(root, 'direct');
const directCase = join(controlRoot, 'case');
const source = join(root, 'synthetic.img');
await mkdir(controlRoot);
await writeFile(source, syntheticFat12([Buffer.from('LC E6-A source remains unchanged\n')]));
const hash = async () =>
  createHash('sha256')
    .update(await readFile(source))
    .digest('hex');
const before = await hash();
const app = await createApplication({ dataRoot, repoRoot, cliPath });
const direct = new LovelyCarveSession(cliPath, {
  cwd: root,
  repoRoot,
  requireV3: true,
  env: pluginSessionEnv(controlRoot),
});
const registry = new LovelyCarveSession(cliPath, {
  cwd: root,
  repoRoot,
  requireV3: true,
  env: pluginSessionEnv(dataRoot),
});
const entries: Record<string, unknown> = {};
async function call<T>(message: AppRequest): Promise<T> {
  const r = await app.invoke(message);
  assert(r.ok, `${message.operation}: ${JSON.stringify(r)}`);
  return r.data as T;
}
async function reject(message: unknown, code: string) {
  const result = await app.invoke(message);
  assert(!result.ok, JSON.stringify(result));
  assert.equal(result.error.code, code, JSON.stringify(result));
  return result.error;
}
async function lock(caseId: string, evidenceId: string, locked: boolean) {
  for (let attempt = 0; attempt < 120; attempt++) {
    const r = await app.invoke({ operation: 'cases.nativeLock', caseId, evidenceId, locked });
    if (r.ok) return r.data as NativeCaseRuntime;
    assert.equal(r.error.code, 'CASE_BUSY', JSON.stringify(r));
    await delay(50);
  }
  throw new Error('automatic snapshot did not settle');
}
let passed = false;
try {
  const workspaceCase = await call<CaseRecord>({ operation: 'cases.create', name: 'E6-A' });
  const { id: evidenceId } = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId: workspaceCase.id,
    path: source,
  });
  const images = () => call<unknown[]>({ operation: 'evidence.nativeImages', evidenceId });
  await call({ operation: 'evidence.closeNative', evidenceId });
  assert.deepEqual(await images(), sessionImages.parse(await direct.request('images list')));
  await reject({ operation: 'cases.nativeEvidenceList', evidenceId }, 'CASE_NOT_OPEN');
  await reject({ operation: 'cases.nativeRename', evidenceId, name: 'forbidden' }, 'CASE_NOT_OPEN');
  assert.deepEqual(await direct.request('cases evidence list'), []);
  await direct.request('images open', { path: source });
  await call({ operation: 'files.list', evidenceId, path: '', page: 0, pageSize: 20 });
  const observedImages = sessionImages.parse(await images());
  const referenceImages = sessionImages.parse(await direct.request('images list'));
  const comparable = (rows: typeof referenceImages) => rows.map(({ id: _id, ...row }) => row);
  assert.equal(observedImages.length, 1);
  assert.deepEqual(comparable(observedImages), comparable(referenceImages));
  entries['LC-007'] = { before: 0, after: observedImages };

  const runtime = await call<NativeCaseRuntime>({
    operation: 'cases.nativeOpen',
    caseId: workspaceCase.id,
    evidenceId,
  });
  await direct.request('cases create', { dir: directCase, name: runtime.record?.name });
  const appRegistry = async () =>
    nativeCaseRegistry.parse(await call({ operation: 'cases.nativeList' }));
  const registered = await appRegistry();
  assert.deepEqual(registered, nativeCaseRegistry.parse(await registry.request('cases list')));
  assert.equal(registered.find((row) => row.dir === runtime.directory)?.id, runtime.nativeCaseId);
  entries['LC-142'] = registered;

  const name = 'E6-A 原生改名';
  const renamed = nativeCaseProfile.parse(
    await call({ operation: 'cases.nativeRename', evidenceId, name }),
  );
  const renamedDirect = nativeCaseProfile.parse(await direct.request('cases edit', { name }));
  assert.equal(renamed.id, runtime.nativeCaseId);
  for (const key of ['name', 'examiner', 'description', 'locked', 'schemaVersion'] as const)
    assert.equal(renamed[key], renamedDirect[key]);
  assert.deepEqual(
    await appRegistry(),
    nativeCaseRegistry.parse(await registry.request('cases list')),
  );
  entries['LC-146'] = renamed;

  const ledgerRequest = { operation: 'cases.nativeEvidenceList', evidenceId } as const;
  const [ledger] =
    await call<(Record<string, unknown> & { imageId: string; sourceState: string })[]>(
      ledgerRequest,
    );
  const [directLedger] = nativeLedger.parse(await direct.request('cases evidence list'));
  assert(ledger && directLedger);
  assert.deepEqual(nativeLedger.element.parse(ledger), {
    ...directLedger,
    imageId: ledger.imageId,
    addedAt: ledger.addedAt,
    sourceState: 'present',
  });
  await rename(source, source + '.missing');
  try {
    const [missing] = await call<(typeof ledger)[]>(ledgerRequest);
    assert.equal(missing?.sourceState, 'missing');
  } finally {
    await rename(source + '.missing', source);
  }
  entries['LC-149'] = { present: ledger, missing: 'missing', cliFields: directLedger };

  const deleteEvidence = {
    operation: 'cases.nativeEvidenceRemove',
    evidenceId,
    imageId: ledger.imageId,
    confirmed: true,
  } as const;
  const deleteCase = { operation: 'cases.nativeRemove', evidenceId, confirmed: true } as const;
  await reject({ ...deleteEvidence, confirmed: false }, 'INVALID_REQUEST');
  await reject({ ...deleteCase, confirmed: false }, 'INVALID_REQUEST');
  assert.equal((await lock(workspaceCase.id, evidenceId, true)).locked, true);
  await direct.request('cases lock');
  for (const request of [
    { operation: 'cases.nativeRename', evidenceId, name },
    deleteCase,
    deleteEvidence,
  ] as const)
    await reject(request, 'CASE_LOCKED');
  await assert.rejects(direct.request('cases edit', { name: 'rejected' }), /locked/);
  await assert.rejects(
    direct.request('cases evidence delete', { imageId: directLedger.imageId }, undefined, {
      force: true,
    }),
    /locked/,
  );
  assert.equal((await lock(workspaceCase.id, evidenceId, false)).locked, false);
  await direct.request('cases unlock');
  const removed = nativeCaseProfile.parse(await call(deleteEvidence));
  const removedDirect = nativeCaseProfile.parse(
    await direct.request('cases evidence delete', { imageId: directLedger.imageId }, undefined, {
      force: true,
    }),
  );
  assert.deepEqual(removed.evidence, []);
  assert.deepEqual(removed.evidence, removedDirect.evidence);
  assert.deepEqual(removed.snapshots, removedDirect.snapshots);
  entries['LC-150'] = {
    removed: ledger.imageId,
    remaining: removed.evidence,
    sourceSha256: await hash(),
  };

  // The fixed upstream can delete an active logically locked case. Do not run
  // that destructive counterexample: the source and app refusal give the boundary.
  const nativeRemoved = await direct.request('cases delete', { dir: directCase }, undefined, {
    force: true,
  });
  assert.equal(nativeRemoved, null);
  assert.deepEqual(await call(deleteCase), { dir: runtime.directory, removed: true });
  assert.deepEqual(await direct.request('cases list'), []);
  assert.deepEqual(
    await appRegistry(),
    nativeCaseRegistry.parse(await registry.request('cases list')),
  );
  assert.deepEqual(await images(), []);
  entries['LC-143'] = { removed: runtime.directory, lockedGuard: true, sourceSha256: await hash() };

  const out = await Promise.all(
    ['', 'nonexistent'].map(async (path) => {
      const result = await call<{ path: string }>({ operation: 'system.pathsGet', path });
      assert.deepEqual(
        controlledPathInfo.parse(result),
        await direct.request('system paths get', { path: result.path }),
      );
      return result;
    }),
  );
  await symlink(
    root,
    join(dataRoot, 'link-outside'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const link = await call<{ isSymlink: boolean }>({
    operation: 'system.pathsGet',
    path: 'link-outside',
  });
  assert.equal(link.isSymlink, true);
  for (const path of [source, '../synthetic.img', 'link-outside/synthetic.img'])
    await reject({ operation: 'system.pathsGet', path }, 'PATH_OUTSIDE_WORKSPACE');
  entries['LC-136'] = out;
  const missing = await direct
    .request('system paths reveal', { path: join(root, 'absent-target'), select: false })
    .then(
      () => assert.fail('missing target unexpectedly revealed'),
      (error: AppError) => ({ code: error.code, message: error.message }),
    );
  assert.equal(missing.code, 'notFound');
  let noFileManager;
  if (process.platform === 'linux') {
    const emptyPath = join(root, 'empty-path');
    await mkdir(emptyPath);
    const headless = new LovelyCarveSession(cliPath, {
      cwd: root,
      repoRoot,
      requireV3: true,
      env: { ...pluginSessionEnv(controlRoot), PATH: emptyPath, DISPLAY: '', WAYLAND_DISPLAY: '' },
    });
    try {
      noFileManager = await headless
        .request('system paths reveal', { path: root, select: false })
        .then(
          () => assert.fail('file manager unexpectedly available'),
          (error: AppError) => ({ code: error.code, message: error.message }),
        );
      assert.match(noFileManager.message, /No such file or directory/);
    } finally {
      await headless.close();
    }
  }
  if (process.getuid && process.getuid() !== 0) {
    const forbiddenDirectory = join(dataRoot, 'permission-test');
    await mkdir(forbiddenDirectory);
    await chmod(forbiddenDirectory, 0o000);
    try {
      await reject(
        { operation: 'system.pathsGet', path: 'permission-test/child' },
        'PATH_PERMISSION',
      );
    } finally {
      await chmod(forbiddenDirectory, 0o700);
    }
  }
  await reject(
    { operation: 'system.pathsReveal', target: 'workspace', path: source },
    'INVALID_REQUEST',
  );
  const reveal = await reject(
    { operation: 'system.pathsReveal', target: 'workspace' },
    'REVEAL_UNSUPPORTED',
  );
  entries['LC-137'] = {
    reveal,
    directMissing: missing,
    // Empty PATH hides xdg-open but not Windows' system explorer.exe.
    ...(noFileManager ? { directNoFileManager: noFileManager } : {}),
    noExternalShellOpened: true,
  };

  assert.equal(await hash(), before);
  passed = true;
} finally {
  await Promise.all([app.close(), direct.close(), registry.close()]);
  await writeFile(
    join(root, 'result.json'),
    JSON.stringify({ passed, cliPath, entries, sha256: { before, after: await hash() } }, null, 2),
  );
}
