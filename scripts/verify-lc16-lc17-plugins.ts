import assert from 'node:assert/strict';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { createApplication } from '@application';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { pluginSessionEnv } from '@adapters/native-plugins-analysis';
import type {
  AnalysisAudit,
  AnalysisDetail,
  AnalysisNode,
  AnalysisPage,
  AnalysisTree,
  CaseRecord,
  DetectedOs,
  DetectedPlatform,
  EvidenceRecord,
  NativeCaseRuntime,
  NativePluginTask,
  PluginFunctions,
  PluginList,
  PluginSystems,
  PluginTaskCreate,
} from '@contracts';
import { sha256 } from './lc08-lc12-fixtures';
import {
  linuxAnalyzer,
  linuxinfoId,
  makePluginFixture,
  product,
  sampleUsers,
} from './lc16-lc17-fixtures';

const cli = process.env.MAILUO_LC_CLI;
assert(
  cli,
  'Set MAILUO_LC_CLI to the fixed CLI (production discovery build; see scripts/build-lc16-lc17-cli.sh)',
);
const f = await makePluginFixture('native');
console.log('Artifacts:', f.root);
const imageHash = await sha256(f.image);
const archiveHash = await sha256(f.archive);
const directCase = join(f.direct, 'case');
await mkdir(directCase);
const app = await createApplication({
  dataRoot: f.workspace,
  repoRoot: resolve('.'),
  cliPath: cli,
});
process.env.LOVELYCARVE_PLUGIN_HOST = f.host;
process.env.LOVELYCARVE_PLUGIN_DIR = f.discovery;
const directSession = () =>
  new LovelyCarveSession(cli, { cwd: f.direct, env: pluginSessionEnv(f.direct), requireV3: true });
let native = directSession();
let imageId: string;
const raw = <T>(command: string, args: Record<string, unknown> = {}, force?: boolean) =>
  native.request(command, args, undefined, { force }) as Promise<T>;
const direct = <T>(command: string, args: Record<string, unknown> = {}) =>
  raw<T>(command, { imageId, ...args });
let evidenceId: string;
let caseId: string;
const invoke = async <T>(
  operation: string,
  args: Record<string, unknown> = {},
  scope = true,
): Promise<T> => {
  const r = await app.invoke({ operation, ...(scope ? { evidenceId } : {}), ...args });
  assert(r.ok, r.ok ? '' : `${operation}: ${r.error.code}: ${r.error.message}`);
  return r.data as T;
};
async function denied(operation: string, code?: string, args = {}) {
  const r = await app.invoke({ operation, evidenceId, ...args });
  assert(!r.ok, operation);
  if (code) assert.equal(r.error.code, code, r.error.message);
  return r.error;
}
function leaves(nodes: AnalysisTree): AnalysisNode[] {
  return nodes.flatMap((n) => (n.kind === 'result' ? [n] : leaves(n.children)));
}
async function openedDirect() {
  ({ id: imageId } = await raw<{ id: string }>('images open', { path: f.image }));
}
const options = { items: ['users', 'groups', 'system_info', 'timezone', 'logins'] };
const taskArgs = (systemId: string) => ({ function: linuxAnalyzer, systemId, options });
type WireTask = { task: { id: number }; created: boolean };
const nativeGet = (id: number) =>
  raw<NativePluginTask | null>('tasks get', { taskId: `plugin:${id}` });
const appGet = (id: string) => invoke<NativePluginTask>('plugins.taskGet', { taskId: id });
async function waitTask(get: () => Promise<NativePluginTask | null>, status: 'success' | 'cancel') {
  for (let i = 0; i < 180; i++) {
    const t = await get();
    if (t?.status === status) return t;
    assert(
      !t || !['success', 'failed', 'cancel'].includes(t.status),
      `Expected ${status}, observed ${t?.status}: ${t?.error ?? JSON.stringify(t?.job.result)}`,
    );
    await sleep(100);
  }
  throw new Error(`Task did not reach ${status}`);
}
function pausedFixture(path: string, id: string | number) {
  // No upstream IPC pauses plugin tasks. Seed a paused historical job while
  // the synthetic case is closed, then exercise the public Start transition.
  const db = new DatabaseSync(join(path, 'case.db'));
  try {
    assert.equal(db.prepare("UPDATE task SET status = 'pause' WHERE id = ?").run(id).changes, 1);
  } finally {
    db.close();
  }
}

try {
  const c = await invoke<CaseRecord>(
    'cases.create',
    { name: 'LC16 / LC17 synthetic differential' },
    false,
  );
  caseId = c.id;
  const e = await invoke<EvidenceRecord>('evidence.addNative', { caseId, path: f.image }, false);
  evidenceId = e.id;
  await invoke('files.list', { path: '', page: 0, pageSize: 100 });
  await denied('analysis.tree', 'CASE_NOT_OPEN');

  const list0 = await raw<PluginList>('plugins list');
  assert(
    !list0.packages.some((p) => p.id === linuxinfoId),
    'Use production plugin discovery: debug source discovery masks linuxinfo.lcpkg (scripts/build-lc16-lc17-cli.sh)',
  );
  assert(list0.rejected.some((p) => p.directory === join(f.discovery, 'rejected') && p.error));
  assert.deepEqual((await invoke<PluginList>('plugins.list')).rejected, list0.rejected);
  assert.equal(list0.installDirectory, join(f.direct, 'native-plugins/app.lovelycarve/plugins'));
  await assert.rejects(raw('plugins create', { archive: f.broken }));
  const bad = await denied('plugins.install', undefined, { archive: f.broken });
  assert.match(bad.message, /zip|archive|压缩/i);
  await denied('plugins.install', 'PLUGIN_ARCHIVE', { archive: './nonexistent.lcpkg' });
  await denied('plugins.install', 'PLUGIN_ARCHIVE', { archive: join(f.root, 'absent.lcpkg') });

  const installed = await raw('plugins create', { archive: f.archive });
  assert.deepEqual(await invoke('plugins.install', { archive: f.archive }), installed);
  const installedApp = await invoke<PluginList>('plugins.list');
  const installedDirect = await raw<PluginList>('plugins list');
  const appPkg = installedApp.packages.find((p) => p.id === linuxinfoId);
  const directPkg = installedDirect.packages.find((p) => p.id === linuxinfoId);
  assert(appPkg?.removable && appPkg.libraryPresent);
  assert.equal(appPkg.fingerprint, directPkg?.fingerprint);
  assert.equal(
    installedApp.installDirectory,
    join(f.workspace, 'native-plugins/app.lovelycarve/plugins'),
  );
  await access(appPkg.library);
  assert.deepEqual(
    await invoke('plugins.restart', { pluginId: linuxinfoId }),
    await raw('plugins restart', { pluginId: linuxinfoId }),
  );
  assert.deepEqual(
    await invoke<PluginFunctions>('plugins.functions'),
    await raw('plugins functions list'),
  );

  const runtime = await invoke<NativeCaseRuntime>('cases.nativeOpen', { caseId });
  await raw('cases create', { dir: directCase, name: 'LC17 direct case' });
  await openedDirect();
  const osA = await invoke<DetectedOs>('evidence.detectOs');
  const osD = await direct<DetectedOs>('images os detect');
  assert.deepEqual(osA.partitions, osD.partitions);
  assert(
    osA.partitions.some((p) =>
      p.detections.some(
        (d) => d.family === 'linux' && d.productName === product && d.version === '17',
      ),
    ),
  );
  const platformA = await invoke<DetectedPlatform>('evidence.detectPlatform');
  const platformD = await direct<DetectedPlatform>('images platform detect');
  assert.equal(platformA.platform, 'linux');
  assert.deepEqual(
    platformA.partitions,
    platformD.partitions.map((p) => ({ ...p, ftype: p.ftype === null ? null : String(p.ftype) })),
  );
  const systems = await invoke<PluginSystems>('plugins.systems');
  assert.deepEqual(systems, await direct('plugins systems list'));
  const system = systems.find((s) => s.family === 'linux');
  assert(system);
  assert(system.mounts.some((m) => m.path === 'data' && m.source === 'fstab'));
  const args = taskArgs(system.id);

  const created = await invoke<PluginTaskCreate>('plugins.taskCreate', args);
  assert(created.created);
  const duplicate = await invoke<PluginTaskCreate>('plugins.taskCreate', args);
  assert(!duplicate.created && duplicate.task.id === created.task.id);
  const taskD = await direct<WireTask>('plugins tasks create', args);
  const dupD = await direct<WireTask>('plugins tasks create', args);
  assert(taskD.created && !dupD.created && taskD.task.id === dupD.task.id);
  const id = created.task.id;
  const idD = taskD.task.id;
  assert((await invoke<NativePluginTask[]>('plugins.tasksList')).some((t) => t.job.id === id));
  assert((await direct<NativePluginTask[]>('tasks list')).some((t) => t.id === `plugin:${idD}`));
  await denied('plugins.taskGet', 'PLUGIN_TASK_NOT_FOUND', { taskId: '9223372036854775807' });

  const done = await waitTask(() => appGet(id), 'success');
  await waitTask(() => nativeGet(idD), 'success');
  await denied('plugins.taskStart', undefined, { taskId: id }); // New tasks dispatch themselves.
  await assert.rejects(raw('plugins tasks start', { taskId: idD }));
  const appLeaf = leaves(await invoke<AnalysisTree>('analysis.tree')).find(
    (node) => node.artifactType === 'linux.user',
  );
  const cliLeaf = leaves(await raw<AnalysisTree>('analysis tree get')).find(
    (node) => node.artifactType === 'linux.user',
  );
  assert(appLeaf && cliLeaf && !appLeaf.legacy);
  assert.equal(String(appLeaf.childCount), String(cliLeaf.childCount));
  const query = {
    recordType: 'linux.user',
    keyword: 'mailuo_',
    sort: 'uid',
    descending: true,
    skip: 1,
    limit: 1,
  };
  const pageA = await invoke<AnalysisPage>('analysis.records', { ...query, runId: appLeaf.runId });
  const pageD = await direct<AnalysisPage>('analysis records list', {
    ...query,
    runId: cliLeaf.runId,
  });
  assert.equal(String(pageD.total), '3');
  assert.equal(pageA.total, '3');
  assert.equal(pageA.items.length, 1);
  const value = pageA.items[0].values;
  assert.deepEqual(value, pageD.items[0].values);
  assert.equal(value.username, sampleUsers[1]);
  assert.equal(value.uid, 1002);
  assert.equal(value.home, '/home/mailuo_bob');
  const detail = await invoke<AnalysisDetail>('analysis.recordDetail', {
    recordId: pageA.items[0].recordId,
  });
  const detailD = await direct<AnalysisDetail>('analysis records get', {
    recordId: pageD.items[0].recordId,
  });
  assert.deepEqual(detail.record.values, detailD.record.values);
  assert(detail.record.sources.some((s) => s.path === 'etc/passwd'));
  const sysPage = await invoke<AnalysisPage>('analysis.records', {
    runId: appLeaf.runId,
    recordType: 'linux.systeminfo',
  });
  assert(
    sysPage.items.some(
      (item) =>
        JSON.stringify(item.values).includes(product) &&
        item.sources.some((s) => s.path === 'etc/os-release'),
    ),
  );
  const auditA = await invoke<AnalysisAudit>('analysis.runAudit', { runId: appLeaf.runId });
  const auditD = await direct<AnalysisAudit>('analysis runs get', { runId: cliLeaf.runId });
  assert.equal(auditA.runId, done.job.result?.runId);
  assert.equal(auditA.state, 'published');
  assert.deepEqual(auditA.target, auditD.target);
  assert.deepEqual(auditA.options, options);
  assert.deepEqual(auditA.options, auditD.options);
  assert.deepEqual(
    auditA.recordTypes,
    auditD.recordTypes.map((r) => ({ ...r, count: String(r.count) })),
  );
  assert.equal(auditA.syntheticBytes, '0');

  const lock = await invoke<NativeCaseRuntime>('cases.nativeLock', { caseId, locked: true });
  assert.equal(lock.locked, true);
  await denied('plugins.taskCreate', 'CASE_LOCKED', args);
  for (const operation of [
    'plugins.taskStart',
    'plugins.taskCancel',
    'plugins.taskRestart',
    'plugins.taskDelete',
  ])
    await denied(operation, 'CASE_LOCKED', { taskId: id, confirmed: true });
  await denied('plugins.setPostActions', 'CASE_LOCKED', { actionsJson: '[]' });
  assert(leaves(await invoke<AnalysisTree>('analysis.tree')).length > 0);
  await invoke('cases.nativeLock', { caseId, locked: false });

  await invoke('plugins.setPostActions', { actionsJson: '[]' });
  await direct('plugins post-actions update', { actionsJson: '[]' });
  for (const directory of [runtime.directory, directCase]) {
    const ledger = new DatabaseSync(join(directory, 'case.db'), { readOnly: true });
    try {
      assert.equal(ledger.prepare('SELECT actions FROM task_followup').get()?.actions, '[]');
    } finally {
      ledger.close();
    }
  }
  await invoke('plugins.setPostActions');
  await direct('plugins post-actions update');
  const restarted = await invoke<{ id: string }>('plugins.taskRestart', { taskId: id });
  const restartedD = await raw<{ id: number }>('plugins tasks restart', { taskId: idD });
  assert.notEqual(restarted.id, id);
  assert.notEqual(restartedD.id, idD);
  await waitTask(() => appGet(restarted.id), 'success');
  await waitTask(() => nativeGet(restartedD.id), 'success');

  await invoke('evidence.closeNative');
  await denied('plugins.list', 'ENGINE_SESSION_CLOSED');
  await native.close();
  pausedFixture(runtime.directory, restarted.id);
  pausedFixture(directCase, restartedD.id);
  native = directSession();
  await raw('cases open', { dir: directCase });
  await openedDirect();
  await invoke('files.list', { path: '', page: 0, pageSize: 100 });
  assert.equal((await appGet(restarted.id)).status, 'pause');
  assert.equal((await nativeGet(restartedD.id))?.status, 'pause');
  assert.equal(
    (await invoke<{ status: string }>('plugins.taskStart', { taskId: restarted.id })).status,
    'created',
  );
  assert.equal(
    (await raw<{ status: string }>('plugins tasks start', { taskId: restartedD.id })).status,
    'created',
  );
  await waitTask(() => appGet(restarted.id), 'success');
  await waitTask(() => nativeGet(restartedD.id), 'success');
  // Cancel and delete a known historical paused job without racing dispatch.
  await invoke('evidence.closeNative');
  await native.close();
  pausedFixture(runtime.directory, id);
  pausedFixture(directCase, idD);
  native = directSession();
  await raw('cases open', { dir: directCase });
  await openedDirect();
  await invoke('files.list', { path: '', page: 0, pageSize: 100 });
  assert.equal(
    (await invoke<{ status: string }>('plugins.taskCancel', { taskId: id })).status,
    'cancel',
  );
  assert.equal(
    (await raw<{ status: string }>('plugins tasks cancel', { taskId: idD })).status,
    'cancel',
  );
  await assert.rejects(raw('plugins tasks delete', { taskId: idD }));
  await invoke('plugins.taskDelete', { taskId: id, confirmed: true });
  await raw('plugins tasks delete', { taskId: idD }, true);
  await denied('plugins.taskGet', 'PLUGIN_TASK_NOT_FOUND', { taskId: id });
  assert.equal(await nativeGet(idD), null);

  const resultsBefore = leaves(await invoke<AnalysisTree>('analysis.tree'));
  assert(resultsBefore.length);
  await assert.rejects(raw('plugins delete', { pluginId: linuxinfoId }));
  await raw('plugins delete', { pluginId: linuxinfoId }, true);
  await invoke('plugins.uninstall', { pluginId: linuxinfoId, confirmed: true });
  assert(!(await invoke<PluginList>('plugins.list')).packages.some((p) => p.id === linuxinfoId));
  assert(!(await raw<PluginList>('plugins list')).packages.some((p) => p.id === linuxinfoId));
  assert.deepEqual(leaves(await invoke<AnalysisTree>('analysis.tree')), resultsBefore);
  await assert.rejects(access(appPkg.directory));

  const db = new DatabaseSync(join(f.workspace, 'workspace.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 10);
  } finally {
    db.close();
  }
  assert.equal(await sha256(f.image), imageHash);
  assert.equal(await sha256(f.archive), archiveHash);
  await writeFile(
    join(f.root, 'result.json'),
    JSON.stringify(
      {
        cli,
        host: f.host,
        image: f.image,
        imageHash,
        archiveHash,
        nativeEntries: 'LC-113–LC-130',
        taskQueries: ['tasks list', 'tasks get'],
        platform: platformA.platform,
        system,
        package: appPkg,
        page: { total: pageA.total, query, values: value },
        sampleSources: detail.record.sources,
        published: {
          count: auditA.recordCount,
          warnings: auditA.warningCount,
          syntheticBytes: auditA.syntheticBytes,
        },
        duplicateReused: !duplicate.created,
        persistedPostActions: true,
        workspaceSchema: 10,
        uninstallPreservedResults: true,
      },
      null,
      2,
    ) + '\n',
  );
  console.log(
    'LC16/LC17: 18 CLI entries + tasks list/get compared; real linuxinfo published results; lock, isolation, source/archive SHA-256 and workspace v10 verified.',
  );
} finally {
  await app.close();
  await native.close();
}
