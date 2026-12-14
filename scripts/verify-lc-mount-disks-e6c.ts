/** Safe, fixed Release CLI only. No disk handles, actual mount or SMB changes. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { runMountDisk } from '@adapters/native-mount-disks';
import { pluginSessionEnv } from '@adapters/native-plugins-analysis';
import { createApplication } from '@application';
import type { AppRequest, CaseRecord, EvidenceRecord } from '@contracts';
import { AppError } from '@domain/errors';
import { e6cEnvironment, e6cRepo } from './lc-e6c-environment';
import { syntheticFat12 } from './synthetic-fat12';

const { root, log, cliPath, cliSha256 } = await e6cEnvironment('native');
const dataRoot = join(root, 'workspace');
const directRoot = join(root, 'cli');
const mountRoot = join(root, 'isolated-targets');
const sourceRoot = join(root, 'evidence-root');
const source = join(sourceRoot, 'fixture.img');
await Promise.all([directRoot, mountRoot, sourceRoot].map((p) => mkdir(p)));
const original = syntheticFat12([Buffer.from('E6-C isolated FAT12 fixture')]);
await writeFile(source, original, { flag: 'wx' });
const direct = new LovelyCarveSession(cliPath, {
  cwd: directRoot,
  env: pluginSessionEnv(directRoot),
  privateTempRoot: directRoot,
  requireV3: true,
});
const app = await createApplication({ dataRoot, repoRoot: e6cRepo, cliPath });
const checks: Record<string, unknown> = {};
let passed = false;
let failure: unknown;
let cleanupFailure: PromiseRejectedResult | undefined;
async function call<T>(request: AppRequest): Promise<T> {
  const result = await app.invoke(request);
  assert(result.ok, JSON.stringify(result));
  return result.data as T;
}
async function refusal(work: () => Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    assert(error instanceof AppError);
    return { code: error.code, message: error.message };
  }
  assert.fail('Expected native rejection before any state change');
}
async function appReject(request: AppRequest, code: string) {
  const result = await app.invoke(request);
  assert(!result.ok, JSON.stringify(result));
  assert.equal(result.error.code, code);
  return result.error;
}
try {
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'E6-C 安全差分',
  });
  await call({ operation: 'evidence.addDirectory', caseId, path: sourceRoot });
  const { id: evidenceId } = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId,
    path: source,
  });
  const { id: imageId } = (await direct.request('images open', { path: source })) as { id: string };
  assert(imageId);

  const referenceMounts = await direct.request('mounts list');
  assert.deepEqual(referenceMounts, []);
  assert.deepEqual(await call({ operation: 'mounts.list', evidenceId }), referenceMounts);
  checks['LC-092'] = referenceMounts;

  const points = (await direct.request('mounts points list')) as string[];
  assert(Array.isArray(points) && points.every((value) => /^[A-Z]:\\$/.test(value)));
  assert.deepEqual(await call({ operation: 'mounts.pointsList', evidenceId }), points);
  checks['LC-096'] = points;
  const recommended = await direct.request('mounts points get');
  assert.equal(recommended, points[0]);
  assert.equal(await call({ operation: 'mounts.pointsGet', evidenceId }), recommended);
  checks['LC-095'] = recommended;

  const referenceRoot = join(mountRoot, 'reference');
  await mkdir(referenceRoot);
  const name = 'E6-C 空目录';
  const reference = (await direct.request('mounts points create', {
    root: referenceRoot,
    imageId,
    name,
  })) as string;
  const folder = await call<string>({
    operation: 'mounts.pointsCreate',
    evidenceId,
    root: mountRoot,
    name,
    confirmed: true,
  });
  assert.equal(dirname(dirname(reference)), referenceRoot);
  assert.equal(dirname(dirname(dirname(folder))), mountRoot);
  assert.deepEqual(relative(referenceRoot, reference).split('\\').slice(1), [name]);
  assert.deepEqual(relative(mountRoot, folder).split('\\').slice(2), [name]);
  for (const path of [reference, folder]) {
    assert((await lstat(path)).isDirectory());
    assert.deepEqual(await readdir(path), []);
  }
  const pointRequest = {
    operation: 'mounts.pointsCreate',
    evidenceId,
    name,
    confirmed: true,
  } as const;
  const boundaries = [
    await appReject({ ...pointRequest, root: sourceRoot }, 'EVIDENCE_WRITE'),
    await appReject({ ...pointRequest, root: dataRoot }, 'MOUNT_WORKSPACE_OVERLAP'),
  ];
  assert.deepEqual(await readdir(sourceRoot), ['fixture.img']);
  checks['LC-097'] = { reference, folder, boundaries };

  // A nonexistent *folder* is rejected in Rust before Dokany starts. No mount
  // can be created, even if this machine happens to have the driver.
  const mountPoint = join(mountRoot, 'nonexistent-' + randomUUID());
  const args = { imageId, nodeId: 'root', mountPoint };
  await assert.rejects(lstat(mountPoint), { code: 'ENOENT' });
  const invalid = await refusal(() => direct.request('mounts create', args));
  assert.match(invalid.message, /挂载文件夹不存在/);
  assert.deepEqual(await refusal(() => runMountDisk(direct, 'mounts.create', args)), invalid);
  checks['LC-090'] = {
    native: invalid,
    application: await appReject(
      {
        operation: 'mounts.create',
        evidenceId,
        nodeId: 'root',
        mountPoint,
        confirmed: true,
      },
      'MOUNT_POINT_UNOWNED',
    ),
  };

  // An ID cannot name any mount in this fresh CLI process. Upstream resolves it
  // only against in-memory tables; no net.exe or Dokany stop call can be reached.
  const mountId = randomUUID();
  assert.deepEqual(await direct.request('mounts list'), []);
  const missing = await refusal(() => direct.request('mounts share', { mountId }));
  assert.equal(missing.code, 'notFound');
  assert.deepEqual(await refusal(() => runMountDisk(direct, 'mounts.share', { mountId })), missing);
  for (const [id, op, cmd] of [
    ['LC-091', 'mounts.delete', 'mounts delete'],
    ['LC-093', 'mounts.share', 'mounts share'],
    ['LC-094', 'mounts.unshare', 'mounts unshare'],
  ] as const) {
    const application = await appReject(
      { operation: op, evidenceId, mountId, confirmed: true },
      'MOUNT_NOT_OWNED',
    );
    if (op === 'mounts.share') {
      checks[id] = { native: missing, application };
    } else {
      const raw = await direct.request(cmd, { mountId }, undefined, {
        force: op === 'mounts.delete',
      });
      assert.equal(raw, null);
      assert.equal(await runMountDisk(direct, op, { mountId }), null);
      checks[id] = { native: 'unknown ID is an idempotent no-op (null)', application };
    }
  }
  assert.deepEqual(await direct.request('mounts list'), []);
  const unconfirmedDisks = await app.invoke({ operation: 'disks.list', confirmed: false });
  assert(!unconfirmedDisks.ok && unconfirmedDisks.error.code === 'INVALID_REQUEST');
  checks['LC-011'] = {
    status:
      'not run: fixed CLI opens PhysicalDrive handles to query geometry; forbidden on this host',
    guardedApplication: unconfirmedDisks.error.code,
  };
  assert.deepEqual(await readFile(source), original);
  passed = true;
} catch (error) {
  failure = String(error);
  throw error;
} finally {
  const outcomes = await Promise.allSettled([app.close(), direct.close()]);
  await writeFile(
    join(log, 'result.json'),
    JSON.stringify(
      {
        passed: passed && outcomes.every(({ status }) => status === 'fulfilled'),
        cliSha256,
        checks,
        failure,
        cleanup: outcomes.map((outcome) =>
          outcome.status === 'fulfilled' ? 'closed' : String(outcome.reason),
        ),
      },
      null,
      2,
    ) + '\n',
  );
  cleanupFailure = outcomes.find((outcome) => outcome.status === 'rejected');
}
if (cleanupFailure) throw cleanupFailure.reason;
