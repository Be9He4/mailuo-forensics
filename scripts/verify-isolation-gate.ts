/** Production Electron case isolation with reordered, genuine IPC responses. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, open, readFile, readdir, writeFile } from 'node:fs/promises';
import { arch, release as osRelease } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright';
import { createApplication } from '@application';
import type {
  AcquisitionRecord,
  AppRequest,
  CaseRecord,
  CaseRuntime,
  DeliveryInfo,
  EvidenceRecord,
  FilePage,
  TaskRecord,
  Workspace,
} from '@contracts';
import { syntheticReport } from '../tests/report-fixture';
import { observeReportIpc, hold, release, waitHeld } from '../tests/report-ipc-timing';

assert.equal(process.platform, 'win32');
const cli = 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe';
const pin = 'artifacts/csv-0.10.0-baseline-hashes.json';
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
async function digest(path: string) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}
const pins: { Path: string; Hash: string }[] = JSON.parse(await readFile(pin, 'utf8'));
assert.equal(
  await digest(cli),
  pins.find((row) => row.Path.toLowerCase() === resolve(cli).toLowerCase())?.Hash.toLowerCase(),
);
const assets = (await readdir('dist/renderer/assets'))
  .sort()
  .map((name) => `dist/renderer/assets/${name}`);
assert(assets.length);
const paths = [
  cli,
  pin,
  'package.json',
  'pnpm-lock.yaml',
  'dist/main.cjs',
  'dist/preload.cjs',
  'dist/renderer/index.html',
  ...assets,
  'scripts/verify-isolation-gate.ts',
  'tests/report-ipc-timing.ts',
  'tests/report-fixture.ts',
];
const inputs = await Promise.all(paths.map(async (path) => ({ path, sha256: await digest(path) })));
const root = await mkdtemp(resolve('.work', 'isolation-gate-'));
const workspace = join(root, 'workspace');
const sameName = '合成同名案件';
const sourceHashes: Record<string, string> = {};
const seed = await createApplication({
  dataRoot: workspace,
  repoRoot: resolve('.'),
  cliPath: resolve(cli),
});
async function seedCall<T>(request: AppRequest): Promise<T> {
  const response = await seed.invoke(request);
  assert(response.ok, response.ok ? '' : response.error.message);
  return response.data as T;
}
async function makeCase(label: 'alpha' | 'bravo') {
  const dir = join(root, `source-${label}`);
  await mkdir(dir);
  const file = join(dir, 'known.bin');
  const handle = await open(file, 'wx');
  try {
    await handle.writeFile(`OWNED ISOLATION ${label}\n`);
    if (label === 'alpha') await handle.truncate(1024 ** 3);
  } finally {
    await handle.close();
  }
  const sourceReport = join(root, `report-${label}.json`);
  const body = syntheticReport();
  body.host.hostname = `OWNED-HOST-${label.toUpperCase()}`;
  await writeFile(sourceReport, JSON.stringify(body), { flag: 'wx' });
  for (const path of [file, sourceReport]) sourceHashes[path] = await digest(path);
  const { id: caseId } = await seedCall<CaseRecord>({ operation: 'cases.create', name: sameName });
  const { id: evidenceId } = await seedCall<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId,
    path: dir,
  });
  const { id: reportId } = await seedCall<AcquisitionRecord>({
    operation: 'acquisition.import',
    caseId,
    path: sourceReport,
  });
  return { caseId, evidenceId, reportId, file, label };
}
const [a, b] = await (async () => {
  try {
    return [await makeCase('alpha'), await makeCase('bravo')];
  } finally {
    await seed.close();
  }
})();
const env: Record<string, string> = {
  ...process.env,
  MAILUO_DATA_ROOT: workspace,
  MAILUO_REPO_ROOT: resolve('.'),
  MAILUO_LC_CLI: resolve(cli),
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const desktop = await electron.launch({
  args: [resolve('.'), `--user-data-dir=${join(root, 'profile')}`],
  env,
});
const page = await desktop.firstWindow();
const errors: string[] = [];
page.on('pageerror', (error) => errors.push(error.message));
const request = (body: AppRequest) => page.evaluate((body) => window.mailuo!.invoke(body), body);
async function call<T>(body: AppRequest): Promise<T> {
  const response = await request(body);
  assert(response.ok, response.ok ? '' : response.error.message);
  return response.data as T;
}
async function reject(body: AppRequest, code: string) {
  const response = await request(body);
  assert(!response.ok);
  assert.equal(response.error.code, code);
  assert(!('data' in response));
}
async function waitForHeld(count: number) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const pending = await desktop.evaluate(() => (globalThis as any).reportTest.held.length);
    if (pending === count) return;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error(`Expected ${count} pending IPC responses`);
}
const preview = page.locator('.delivery-preview');
const snapshots = page.locator('.delivery-snapshot');
const generate = page.getByRole('button', { name: '生成交付摘要', exact: true });
const evidenceSection = page.getByRole('button', { name: '检材与元数据指纹 1', exact: true });
const reportSection = page.getByRole('button', { name: '采集报告元数据 1', exact: true });
const panel = page.locator('.case-runtime');
let electronVersion = '';
let platformTaskState = '';
try {
  const initial = await call<Workspace>({ operation: 'workspace.get' });
  assert.equal(initial.cases.length, 2);
  assert(initial.cases.every((row) => row.name === sameName));
  const choose = async (id: string) => {
    await page.locator('.case-switch').click();
    const label = a.caseId.slice(0, 8) === b.caseId.slice(0, 8) ? id : id.slice(0, 8);
    await page
      .locator('.case-picker')
      .getByRole('button', { name: `${sameName} ID ${label}`, exact: true })
      .click();
  };
  await choose(a.caseId);
  await panel.locator(`[data-evidence-id="${a.evidenceId}"]`).waitFor();
  const previous = await call<DeliveryInfo>({ operation: 'delivery.prepare', caseId: a.caseId });
  await reject(
    {
      operation: 'delivery.page',
      caseId: b.caseId,
      snapshotId: previous.snapshotId,
      section: 'case',
      page: 0,
      pageSize: 50,
    },
    'DELIVERY_EXPIRED',
  );
  await reject(
    { operation: 'acquisition.raw', caseId: b.caseId, reportId: a.reportId },
    'REPORT_NOT_FOUND',
  );
  await reject(
    { operation: 'cases.nativeOpen', caseId: b.caseId, evidenceId: a.evidenceId },
    'CASE_EVIDENCE',
  );
  assert.equal(
    (
      await call<{ record: AcquisitionRecord }>({
        operation: 'acquisition.get',
        caseId: a.caseId,
        reportId: a.reportId,
      })
    ).record.hostname,
    'OWNED-HOST-ALPHA',
  );

  await observeReportIpc(desktop);
  await hold(desktop, 'delivery.prepare');
  await generate.click();
  await waitHeld(desktop);
  await choose(b.caseId);
  await generate.click();
  await waitForHeld(2);
  await desktop.evaluate(() => (globalThis as any).reportTest.held.pop()());
  await snapshots.waitFor();
  const currentSnapshot = await snapshots.innerText();
  await evidenceSection.click();
  await preview.getByText(/source-bravo/).waitFor();
  await release(desktop);
  await page.waitForTimeout(100);
  assert.equal(await snapshots.innerText(), currentSnapshot);
  assert(!(await preview.innerText()).includes('source-alpha'));

  await hold(desktop, 'delivery.page');
  await reportSection.click();
  await waitHeld(desktop);
  await evidenceSection.click();
  await waitForHeld(2);
  await desktop.evaluate(() => (globalThis as any).reportTest.held.pop()());
  await preview.getByText(/source-bravo/).waitFor();
  await release(desktop);
  await page.waitForTimeout(100);
  assert(!(await preview.innerText()).includes('OWNED-HOST-BRAVO'));

  await choose(a.caseId);
  const list = await call<FilePage>({
    operation: 'files.list',
    evidenceId: a.evidenceId,
    path: '',
    page: 0,
    pageSize: 50,
  });
  const folder = list.items.find((node) => node.kind === 'directory');
  const files = list.items.some((node) => node.name === 'known.bin')
    ? list
    : await call<FilePage>({
        operation: 'files.list',
        evidenceId: a.evidenceId,
        path: folder!.path,
        page: 0,
        pageSize: 50,
      });
  const file = files.items.find((node) => node.name === 'known.bin');
  assert(file);
  const started = await call<TaskRecord>({
    operation: 'files.hash',
    evidenceId: a.evidenceId,
    path: file.path,
  });
  assert.equal(started.state, 'running');
  await choose(b.caseId);
  const afterSelection = (await call<Workspace>({ operation: 'workspace.get' })).tasks.find(
    (row) => row.id === started.id,
  );
  assert.equal(afterSelection?.caseId, a.caseId);
  assert.equal(
    afterSelection?.state,
    'running',
    'observe an in-progress hash after case selection',
  );
  await panel.locator(`[data-evidence-id="${b.evidenceId}"]`).waitFor();
  let task: TaskRecord | undefined;
  for (let attempt = 0; attempt < 300; attempt++) {
    task = (await call<Workspace>({ operation: 'workspace.get' })).tasks.find(
      (row) => row.id === started.id,
    );
    assert.equal(task?.caseId, a.caseId);
    assert.equal(task?.evidenceId, a.evidenceId);
    if (task.state !== 'running') break;
    await page.waitForTimeout(30);
  }
  assert.equal(task?.state, 'succeeded');
  assert.equal(task.result, sourceHashes[a.file]);
  platformTaskState = task.state;

  await choose(a.caseId);
  await panel.locator(`[data-evidence-id="${a.evidenceId}"]`).waitFor();
  await hold(desktop, 'cases.close');
  await panel.getByRole('button', { name: '关闭案件', exact: true }).click();
  await waitHeld(desktop);
  await choose(b.caseId);
  await generate.click();
  await evidenceSection.click();
  await preview.getByText(/source-bravo/).waitFor();
  const afterSwitch = await snapshots.innerText();
  await release(desktop);
  await page.waitForTimeout(100);
  assert.equal(await snapshots.innerText(), afterSwitch);
  assert.equal(
    (await call<CaseRuntime>({ operation: 'cases.runtime', caseId: b.caseId })).state,
    'open',
  );
  assert.equal(
    (await call<CaseRuntime>({ operation: 'cases.runtime', caseId: a.caseId })).state,
    'closed',
  );
  assert.equal(await panel.locator(`[data-evidence-id="${a.evidenceId}"]`).count(), 0);
  assert.deepEqual(errors, []);
  electronVersion = await desktop.evaluate(() => process.versions.electron);
  const db = new DatabaseSync(join(workspace, 'workspace.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, 10);
    const saved = db
      .prepare('SELECT caseId, evidenceId, record FROM file_operations WHERE id=?')
      .get(started.id);
    assert.equal(saved?.caseId, a.caseId);
    assert.equal(saved?.evidenceId, a.evidenceId);
    assert.equal(JSON.parse(String(saved?.record)).result.sha256, sourceHashes[a.file]);
  } finally {
    db.close();
  }
} finally {
  await release(desktop).catch(() => undefined);
  await desktop.close();
}

for (const [file, expected] of Object.entries(sourceHashes))
  assert.equal(await digest(file), expected);
for (const { path, sha256 } of inputs) assert.equal(await digest(path), sha256);
const sampleSha256 = sha(JSON.stringify(Object.values(sourceHashes)));
const environment = {
  platform: process.platform,
  build: osRelease(),
  architecture: arch(),
  electron: electronVersion,
  mode: 'owned-same-name-cases-production-electron',
};
const target = {
  kind: 'baseline',
  id: 'mailuo-production-case-isolation',
  sha256: sha(JSON.stringify(inputs)),
};
const scenarios = [
  'EXPLICIT-CASE-OWNERSHIP',
  'REVERSED-SNAPSHOT-REPLIES',
  'SWITCH-AND-LATE-CLOSE',
].map((label) => ({ id: `P1-10-${label}`, sampleSha256, environment, target, passed: true }));
const receipt = {
  format: 'scenario-receipt-v1',
  kind: 'production-case-isolation',
  passed: true,
  inputs,
  scenarios,
  observations: {
    sameNameCases: 2,
    rejectedMismatches: 3,
    reversedPrepareAndPage: true,
    lateClosePreservedOtherCase: true,
    originalHashRunningAfterSwitch: true,
    originalCaseHash: platformTaskState,
    sourceHashesUnchanged: true,
    schemaVersion: 10,
  },
};
await writeFile(join(root, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n', {
  flag: 'wx',
});
console.log(JSON.stringify({ passed: true, receipt: join(root, 'receipt.json') }));
