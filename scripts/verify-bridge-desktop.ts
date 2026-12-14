import { applicationInputs, nativeEvidenceInputs } from './architecture-inputs';
/** Production Electron caller checks and real CLI byte oracle over an owned workspace. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { version as systemVersion } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, type Page } from 'playwright';
import {
  protocolVersion,
  type AppRequest,
  type EngineStatus,
  type FilePage,
  type Workspace,
} from '@contracts';

const exe = 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe';
const pinFile = 'artifacts/csv-0.10.0-baseline-hashes.json';
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const digest = async (path: string) => hash(await readFile(path));
const cliSha = await digest(exe);
const pins = JSON.parse((await readFile(pinFile, 'utf8')).replace(/^\uFEFF/, '')) as {
  Path: string;
  Hash: string;
}[];
assert.equal(cliSha, pins.find((row) => row.Path === resolve(exe))?.Hash.toLowerCase());
const entry = 'dist/renderer/index.html';
const otherDocument = 'dist/renderer/rich-preview.html';
const preload = 'dist/preload.cjs';
const built = await Promise.all(
  ['dist/main.cjs', preload, entry, otherDocument].map(async (path) => ({
    path,
    sha256: await digest(path),
  })),
);
const root = await mkdtemp(resolve('.work/bridge-desktop-'));
const source = join(root, 'source');
await mkdir(source);
const known = Buffer.from('固定桥接样本\nBRIDGE_BYTE_ORACLE\r\n');
const original = join(source, 'known.txt');
await writeFile(original, known);
const env = {
  ...process.env,
  MAILUO_REPO_ROOT: resolve('.'),
  MAILUO_DATA_ROOT: join(root, 'workspace'),
  MAILUO_LC_CLI: resolve(exe),
};
for (const key of ['MAILUO_DEV_URL', 'ELECTRON_RUN_AS_NODE'])
  delete (env as NodeJS.ProcessEnv)[key];
const app = await electron.launch({ args: [resolve('.')], env });

async function invoke<T>(page: Page, request: AppRequest): Promise<T> {
  const result = await page.evaluate((value) => window.mailuo!.invoke(value), request);
  assert(result.ok, result.ok ? '' : `${result.error.code} ${result.error.message}`);
  return result.data as T;
}

async function rejectedChannels(page: Page) {
  return page.evaluate(async () => {
    const bridge = window.mailuo!;
    const responses = await Promise.allSettled([
      bridge.invoke({ operation: 'workspace.get' }),
      bridge.chooseDirectory(),
      bridge.chooseReport(),
      bridge.chooseEvidenceFile(),
      bridge.chooseExportFile('oracle.bin'),
    ]);
    return responses.map((result) =>
      result.status === 'rejected' ? String(result.reason) : 'unexpected success',
    );
  });
}

try {
  const page = await app.firstWindow();
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  const primary = await app.evaluate(({ BrowserWindow, dialog }) => {
    const window = BrowserWindow.getAllWindows()[0];
    const flags = (
      window.webContents as Electron.WebContents & {
        getLastWebPreferences(): Electron.WebPreferences;
      }
    ).getLastWebPreferences();
    // Instrument only dialogs, so an unexpected bridge admission cannot show a modal or write to a source.
    let dialogCalls = 0;
    dialog.showOpenDialog = (async () => {
      dialogCalls++;
      return { canceled: true, filePaths: [] };
    }) as typeof dialog.showOpenDialog;
    dialog.showSaveDialog = (async () => {
      dialogCalls++;
      return { canceled: true, filePath: '' };
    }) as typeof dialog.showSaveDialog;
    (globalThis as typeof globalThis & { bridgeTestCalls?: () => number }).bridgeTestCalls = () =>
      dialogCalls;
    return {
      id: window.id,
      contextIsolation: flags.contextIsolation,
      nodeIntegration: flags.nodeIntegration,
      sandbox: flags.sandbox,
    };
  });
  assert.deepEqual(
    [primary.contextIsolation, primary.nodeIntegration, primary.sandbox],
    [true, false, true],
  );
  const globals = await page.evaluate(() => ({
    bridge: Object.keys(window.mailuo ?? {}).sort(),
    node: ['process', 'require', 'Buffer', 'ipcRenderer'].map(
      (key) => typeof Reflect.get(window, key),
    ),
    subframe: (() => {
      const frame = document.createElement('iframe');
      document.body.append(frame);
      const exposed = typeof (frame.contentWindow as Window | null)?.mailuo;
      frame.remove();
      return exposed;
    })(),
  }));
  assert.deepEqual(globals.bridge, [
    'chooseDirectory',
    'chooseEvidenceFile',
    'chooseExportFile',
    'choosePluginArchive',
    'chooseReport',
    'initialTheme',
    'invoke',
    'onEvent',
    'saveTheme',
  ]);
  assert.deepEqual(globals.node, ['undefined', 'undefined', 'undefined', 'undefined']);
  assert.equal(globals.subframe, 'undefined');
  const initial = await invoke<Workspace>(page, { operation: 'workspace.get' });
  assert.equal(initial.protocolVersion, protocolVersion);
  assert.equal(initial.cases.length, 0);
  const malformed = await page.evaluate(async () => {
    const invoke = window.mailuo!.invoke.bind(window.mailuo!) as (
      value: unknown,
    ) => Promise<unknown>;
    return Promise.all(
      [
        null,
        { operation: 'shell.exec' },
        { operation: 'cases.create', name: 'x'.repeat(121) },
        { operation: 'files.list', evidenceId: 'invalid', pageSize: 501 },
      ].map(invoke),
    );
  });
  for (const result of malformed) {
    assert.equal((result as { ok: boolean }).ok, false);
    assert.equal((result as { error: { code: string } }).error.code, 'INVALID_REQUEST');
  }
  assert.equal((await invoke<Workspace>(page, { operation: 'workspace.get' })).cases.length, 0);

  const extraReady = app.waitForEvent('window');
  await app.evaluate(
    async ({ BrowserWindow }, paths) => {
      const foreign = new BrowserWindow({
        show: false,
        webPreferences: {
          preload: paths.preload,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      await foreign.loadFile(paths.entry);
    },
    { preload: resolve(preload), entry: resolve(entry) },
  );
  const extra = await extraReady;
  assert(
    (await rejectedChannels(extra)).every((error) => error.includes('Untrusted bridge caller')),
  );
  await app.evaluate(
    async ({ BrowserWindow }, args) => {
      await BrowserWindow.fromId(args.id)!.loadFile(args.path);
    },
    { id: primary.id, path: resolve(otherDocument) },
  );
  assert(
    (await rejectedChannels(page)).every((error) => error.includes('Untrusted bridge caller')),
    'The designated window must also reject callers from other built documents',
  );
  const dialogCalls = await app.evaluate(() =>
    (globalThis as typeof globalThis & { bridgeTestCalls?: () => number }).bridgeTestCalls!(),
  );
  assert.equal(dialogCalls, 0);
  await app.evaluate(
    async ({ BrowserWindow }, args) => {
      await BrowserWindow.fromId(args.id)!.loadFile(args.path);
    },
    { id: primary.id, path: resolve(entry) },
  );
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  assert.equal(await page.evaluate(() => window.mailuo!.chooseDirectory()), null);
  const engines = await invoke<EngineStatus[]>(page, { operation: 'engines.probe' });
  const native = engines.find((engine) => engine.id === 'lovelycarve')!;
  assert.equal(native.state, 'available');
  const session = (native.descriptor as { session: { protocol: string; protocolVersion: number } })
    .session;
  assert.deepEqual([session.protocol, session.protocolVersion], ['jsonl', 3]);
  const { id: caseId } = await invoke<{ id: string }>(page, {
    operation: 'cases.create',
    name: 'P1-02 synthetic',
  });
  const { id: evidenceId } = await invoke<{ id: string }>(page, {
    operation: 'evidence.addNative',
    caseId,
    path: source,
  });
  const list = (path: string) =>
    invoke<FilePage>(page, { operation: 'files.list', evidenceId, path, page: 0, pageSize: 100 });
  let listing = await list('');
  const directory = listing.items.find((item) => item.kind === 'directory');
  if (directory) listing = await list(directory.path);
  const node = listing.items.find((item) => item.name === 'known.txt');
  assert(node);
  const result = await invoke<{ hex: string; native: { evidenceId: string } }>(page, {
    operation: 'files.preview',
    evidenceId,
    path: node.path,
    offset: '3',
    length: 12,
  });
  assert.equal(result.native.evidenceId, evidenceId);
  assert.equal(result.hex, known.subarray(3, 15).toString('hex'));
  assert.deepEqual(await readFile(original), known);
} finally {
  await app.close();
}

assert.equal(await digest(exe), cliSha);
assert.deepEqual(
  await Promise.all(built.map((row) => digest(row.path))),
  built.map((row) => row.sha256),
);
const inputs = [
  exe,
  pinFile,
  'scripts/verify-bridge-desktop.ts',
  'apps/desktop/electron/main.ts',
  'apps/desktop/electron/preload.ts',
  'packages/contracts/src/index.ts',
  ...applicationInputs,
  'packages/adapters/src/lovelycarve.ts',
  ...nativeEvidenceInputs,
];
const target = {
  kind: 'baseline',
  id: 'mailuo-production-bridge',
  sha256: hash(JSON.stringify(built)),
};
const scenarios = [
  { id: 'P1-02-DESKTOP-CALLER', mode: 'production-electron-caller-and-contract' },
  { id: 'P1-02-REAL-CLI', mode: 'production-electron-fixed-cli-v3' },
].map(({ id, mode }) => ({
  id,
  environment: { platform: process.platform, build: systemVersion(), mode },
  sampleSha256: hash(known),
  target,
  passed: true,
}));
const receipt = {
  format: 'scenario-receipt-v1',
  passed: true,
  scenarios,
  engineSha256: cliSha,
  inputs: [
    ...built,
    ...(await Promise.all(inputs.map(async (path) => ({ path, sha256: await digest(path) })))),
  ],
  checks: {
    ipcMethods: 5,
    crossWindowRejected: 5,
    otherDocumentRejected: 5,
    invalidRequests: 4,
    isolatedRenderer: true,
    verifiedV3: true,
    nativeRangeMatches: true,
    sourceUnchanged: true,
  },
};
const receiptPath = process.env.MAILUO_GATE_RECEIPT;
await writeFile(
  receiptPath ?? 'artifacts/p1-02-bridge-desktop.json',
  JSON.stringify(receipt, null, 2),
  { flag: receiptPath ? 'wx' : 'w' },
);
console.log(JSON.stringify({ passed: true, ...receipt.checks }));
