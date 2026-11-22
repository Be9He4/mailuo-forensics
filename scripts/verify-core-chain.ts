/** Fixed CLI, production Electron and a read-only SQLite oracle for the core evidence chain. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, stat, utimes, writeFile } from 'node:fs/promises';
import { arch, release } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import type {
  AppRequest,
  CaseRecord,
  CaseRuntime,
  EvidenceRecord,
  FileOperationRecord,
  FilePage,
  FileRecord,
  Preview,
  SearchLocation,
  SearchPage,
  SearchRun,
  TaskRecord,
  Workspace,
} from '@contracts';
import { syntheticFat12 } from './synthetic-fat12';

assert.equal(process.platform, 'win32');
const repo = resolve('.');
const cliDir = 'third-party/LovelyCarve/src-tauri/target/debug';
const candidatePins = process.env.MAILUO_CORE_CHAIN_CANDIDATE_PINS;
const cli = `${cliDir}/lovelycarve-cli.exe`;
const dll = `${cliDir}/dokan2.dll`;
const pinsPath = candidatePins ?? 'artifacts/csv-0.10.0-baseline-hashes.json';
if (candidatePins) {
  assert.equal(process.env.MAILUO_LC_CLI, resolve(cli), 'Candidate requires an explicit CLI path');
}
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const digest = async (path: string) => sha(await readFile(path));
const pins: { Path: string; Hash: string }[] = JSON.parse(await readFile(pinsPath, 'utf8'));
for (const path of [cli, dll]) {
  assert.equal(
    await digest(path),
    pins.find((row) => row.Path.toLowerCase() === resolve(path).toLowerCase())?.Hash.toLowerCase(),
  );
}
const root = await mkdtemp(resolve('.work', 'core-chain-'));
const workspace = join(root, 'workspace');
const scratch = join(root, 'temp');
await mkdir(scratch);
const folder = join(root, 'source-directory');
await mkdir(folder);
const folderBytes = Buffer.from('FOLDER_CORE_CHAIN\r\n中文独立预期\r\n');
const folderFile = join(folder, 'known.txt');
const mtime = new Date('2023-05-20T12:34:56.000Z');
await writeFile(folderFile, folderBytes, { flag: 'wx' });
await utimes(folderFile, mtime, mtime);
const fat = join(root, 'source-fat12.img');
const fatBytes = Buffer.from('FAT12_CORE_CHAIN\r\n可核对的范围\r\n');
await writeFile(fat, syntheticFat12([fatBytes]), { flag: 'wx' });
const ntfsOriginal = 'third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1';
const ntfsRecipe = 'third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/create-testfs1.sh';
const iosOriginal = 'third-party/LovelyCarve/src-tauri/vendor/ios-backup/tests/data/plain-backup';
const ntfs = join(root, 'source-ntfs.img');
const ios = join(root, 'source-ios');
await cp(ntfsOriginal, ntfs, { force: false, errorOnExist: true });
await cp(iosOriginal, ios, { recursive: true, force: false, errorOnExist: true });
const iosFiles = (await readdir(ios, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name).slice(ios.length + 1))
  .sort();
assert(iosFiles.length > 0);
const iosOriginals = iosFiles.map((path) => join(iosOriginal, path));
const fixtures = [
  {
    label: 'DIRECTORY',
    source: folder,
    files: [folderFile],
    name: 'known.txt',
    bytes: folderBytes,
    query: 'FOLDER_CORE_CHAIN',
  },
  {
    label: 'FAT12',
    source: fat,
    files: [fat],
    name: 'known.txt',
    bytes: fatBytes,
    query: 'FAT12_CORE_CHAIN',
  },
  {
    label: 'NTFS-NONRESIDENT',
    source: ntfs,
    files: [ntfs],
    name: '1000-bytes-file',
    bytes: Buffer.from('12345'.repeat(200)),
    query: '1234512345',
  },
  {
    label: 'IOS-PLAINTEXT',
    source: ios,
    files: iosFiles.map((path) => join(ios, path)),
    name: 'com.apple.example.plist',
    bytes: Buffer.from('tiny'),
    query: 'tiny',
  },
];
const expected = await Promise.all(
  fixtures.map(async (item) => ({
    ...item,
    hashes: await Promise.all(item.files.map(digest)),
    mtimes: await Promise.all(
      item.files.map(async (path) => (await stat(path, { bigint: true })).mtimeNs),
    ),
  })),
);
assert.equal(await digest(ntfsOriginal), expected[2].hashes[0]);
assert.deepEqual(await Promise.all(iosOriginals.map(digest)), expected[3].hashes);
const ntfsTimes: { standardInformation: string; fileName: string } = JSON.parse(
  execFileSync(
    'python',
    [
      '-c',
      `
import datetime, json, struct, sys
import pytsk3
file = pytsk3.FS_Info(pytsk3.Img_Info(sys.argv[1])).open(path='/1000-bytes-file')
result = {}
for attr in file:
    if attr.info.type not in (0x10, 0x30):
        continue
    raw = file.read_random(0, attr.info.size, attr.info.type, attr.info.id)
    standard = attr.info.type == 0x10
    ticks = struct.unpack_from('<Q', raw, 8 if standard else 16)[0]
    seconds, fraction = divmod(ticks, 10_000_000)
    time = datetime.datetime.fromtimestamp(seconds - 11_644_473_600, datetime.timezone.utc)
    result['standardInformation' if standard else 'fileName'] = time.strftime('%Y-%m-%dT%H:%M:%S') + f'.{fraction * 100:09d}+00:00'
assert result['standardInformation'] != result['fileName']
print(json.dumps(result))
`,
      ntfs,
    ],
    { encoding: 'utf8', windowsHide: true, timeout: 15_000 },
  ),
);
const index = 'dist/renderer/index.html';
const entrypoints = [
  ...(await readFile(index, 'utf8')).matchAll(/(?:href|src)="\.\/(assets\/[^"]+)"/g),
].map((match) => `dist/renderer/${match[1]}`);
assert(entrypoints.length);
const paths = [
  cli,
  dll,
  pinsPath,
  'baseline.lock.json',
  'pnpm-lock.yaml',
  'dist/main.cjs',
  'dist/preload.cjs',
  index,
  ...entrypoints,
  ntfsOriginal,
  ntfsRecipe,
  ...iosOriginals,
  'scripts/synthetic-fat12.ts',
  'scripts/verify-core-chain.ts',
];
const inputs = await Promise.all(
  paths.map(async (file) => ({
    path: file.replaceAll('\\', '/'),
    sha256: await digest(file),
  })),
);

type DirectNode = { id: string; kind: string; name: string };
async function find<T extends { name: string; kind: string }>(
  parent: string,
  name: string,
  list: (parent: string) => Promise<T[]>,
  id: (node: T) => string,
) {
  const pending = [parent];
  for (let depth = 0; pending.length && depth < 80; depth++) {
    const nodes = await list(pending.shift()!);
    const match = nodes.find(
      (node) => node.kind === 'file' && node.name.toLowerCase() === name.toLowerCase(),
    );
    if (match) return match;
    for (const node of nodes)
      if (node.kind === 'directory' || node.kind === 'dir') pending.push(id(node));
  }
  throw new Error(`Core-chain fixture file not found: ${name}`);
}

const direct = new LovelyCarveSession(resolve(cli), {
  requireV3: true,
  timeoutMs: 30_000,
  cwd: root,
});
try {
  for (const item of expected) {
    const { id: imageId } = (await direct.request('images open', { path: item.source })) as {
      id: string;
    };
    const node = await find(
      '',
      item.name,
      async (parentId) => {
        const result = (await direct.request('files list', {
          imageId,
          parentId,
          pageSize: 100,
        })) as {
          items: DirectNode[];
          truncated: boolean;
          nextCursor?: string;
        };
        assert(!result.truncated && !result.nextCursor);
        return result.items;
      },
      (node) => node.id,
    );
    const { data } = (await direct.request('files read', {
      imageId,
      nodeId: node.id,
      offset: 0n,
      length: item.bytes.length,
    })) as { data: string };
    assert.deepEqual(Buffer.from(data, 'hex'), item.bytes);
  }
} finally {
  await direct.close();
}

const env: Record<string, string> = {
  ...process.env,
  MAILUO_DATA_ROOT: workspace,
  MAILUO_REPO_ROOT: repo,
  MAILUO_LC_CLI: resolve(cli),
  TEMP: scratch,
  TMP: scratch,
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const desktop = await electron.launch({
  args: [repo, `--user-data-dir=${join(root, 'profile')}`],
  env,
});
const page = await desktop.firstWindow();
const errors: string[] = [];
page.on('pageerror', (error) => errors.push(error.message));
const invoke = (body: AppRequest) =>
  page.evaluate((request) => window.mailuo!.invoke(request), body);
async function call<T>(body: AppRequest): Promise<T> {
  const response = await invoke(body);
  assert(response.ok, response.ok ? '' : `${response.error.code} ${response.error.message}`);
  return response.data as T;
}
async function finish(body: AppRequest, state: TaskRecord['state'] = 'succeeded') {
  const started = await call<TaskRecord>(body);
  const limit = Date.now() + 30_000;
  while (Date.now() < limit) {
    const task = (await call<Workspace>({ operation: 'workspace.get' })).tasks.find(
      (row) => row.id === started.id,
    );
    assert(task);
    if (!['running', 'cancelling'].includes(task.state)) {
      assert.equal(task.state, state, task.error);
      return task;
    }
    await page.waitForTimeout(30);
  }
  throw new Error(`Core-chain task timed out: ${body.operation}`);
}
const observations: {
  label: string;
  fileBytes: number;
  fileSha256: string;
  sourcesSha256: string;
  closed: boolean;
  searchDatabasePathLength: number;
}[] = [];
const history: {
  evidence: EvidenceRecord;
  search: TaskRecord;
  ops: TaskRecord[];
  modifiedAt: string;
  sha256: string;
}[] = [];
let electronVersion = '';
let searchStorageErrorVisible = false;
try {
  const mainPid = await desktop.evaluate(() => process.pid);
  const enginePids = () => {
    const raw = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `ConvertTo-Json -InputObject @(Get-CimInstance Win32_Process -Filter "ParentProcessId=${mainPid} AND Name='lovelycarve-cli.exe'" | ForEach-Object { $_.ProcessId }) -Compress`,
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 15_000 },
    );
    return JSON.parse(raw) as number[];
  };
  for (const item of expected) {
    const { id: caseId } = await call<CaseRecord>({
      operation: 'cases.create',
      name: `合成核心链路 ${item.label}`,
    });
    const evidence = await call<EvidenceRecord>({
      operation: 'evidence.addNative',
      caseId,
      path: item.source,
    });
    const evidenceId = evidence.id;
    const node = await find(
      '',
      item.name,
      async (path) => {
        const result = await call<FilePage>({
          operation: 'files.list',
          evidenceId,
          path,
          page: 0,
          pageSize: 100,
        });
        assert(!result.truncated && !result.nextCursor);
        return result.items;
      },
      (record: FileRecord) => record.path,
    );
    assert.equal(node.size, String(item.bytes.length));
    assert.equal(node.native?.evidenceId, evidenceId);
    if (item.label === 'DIRECTORY') assert.equal(Date.parse(node.modifiedAt), mtime.getTime());
    const offset = item.bytes.length - 3;
    const range = await call<Preview>({
      operation: 'files.preview',
      evidenceId,
      path: node.path,
      offset: String(offset),
      length: 10,
    });
    assert.deepEqual(Buffer.from(range.hex, 'hex'), item.bytes.subarray(offset));
    assert.equal(range.offset, String(offset));
    assert.equal(range.bytesRead, 3);
    assert.equal(range.truncated, false);
    assert.equal(range.native?.nodeId, node.path);
    assert.equal(range.native?.evidenceId, evidenceId);
    const search = await finish({
      operation: 'searches.start',
      evidenceId,
      mode: 'content',
      query: item.query,
      encoding: 'UTF-8',
    });
    let cursor: string | null = null;
    let match: SearchPage['items'][number] | undefined;
    for (let pageNumber = 0; pageNumber < 20; pageNumber++) {
      const matches: SearchPage = await call({
        operation: 'searches.page',
        searchId: search.id,
        cursor,
        pageSize: 100,
      });
      assert(!matches.partial);
      match = matches.items.find(
        (hit) => hit.name.toLowerCase() === item.name.toLowerCase() && hit.offset === '0',
      );
      if (match || !matches.nextCursor) break;
      cursor = matches.nextCursor;
    }
    assert(match, `Expected content match for ${item.label}`);
    const located = await call<SearchLocation>({
      operation: 'searches.locate',
      searchId: search.id,
      hit: match.id,
    });
    const activePath = located.node.path;
    assert(located.node.native?.imageId);
    const searchDatabase = join(
      workspace,
      'native-cases',
      caseId,
      evidenceId,
      'evidence',
      located.node.native.imageId,
      'search.db',
    );
    assert((await stat(searchDatabase)).isFile(), 'Search history must be persisted');
    assert.equal(located.matchOffset, '0');
    assert.equal(located.matchLength, String(Buffer.byteLength(item.query)));
    assert.equal(located.node.native?.evidenceId, evidenceId);
    if (item.label === 'NTFS-NONRESIDENT') {
      assert.equal(node.modifiedAt, ntfsTimes.standardInformation);
      assert.equal(located.node.modifiedAt, ntfsTimes.fileName);
    } else {
      assert.equal(located.node.modifiedAt, node.modifiedAt);
    }
    assert(
      Buffer.from(located.preview.hex, 'hex')
        .subarray(0, Buffer.byteLength(item.query))
        .equals(Buffer.from(item.query)),
    );
    const hash = await finish({ operation: 'files.hash', evidenceId, path: activePath });
    assert.equal(hash.result, sha(item.bytes));
    const destination = join(root, `export-${item.label}.bin`);
    const request = {
      operation: 'files.export',
      evidenceId,
      path: activePath,
      destination,
    } as const;
    const exportTask = await finish(request);
    assert.equal(exportTask.fileOperation?.result?.outputVerified, true);
    assert.deepEqual(await readFile(destination), item.bytes);
    const conflict = await finish(request, 'failed');
    assert.equal(conflict.fileOperation?.result, undefined);
    assert.deepEqual(await readFile(destination), item.bytes);

    if (item.label === 'DIRECTORY') {
      await page.reload();
      await page.getByRole('button', { name: '检材分析', exact: true }).click();
      await page.locator('.browser-sidebar .tree-item').first().click();
      const cell = page.getByRole('cell', { name: item.name, exact: true });
      for (let depth = 0; depth < 4 && !(await cell.count()); depth++) {
        await page.getByRole('cell', { name: '文件夹', exact: true }).first().click();
      }
      await cell.click();
      await page.locator('.preview-panel > pre').filter({ hasText: item.query }).waitFor();
    }
    assert.equal(enginePids().length, 1);
    await finish({ operation: 'cases.close', caseId });
    const closed = await call<CaseRuntime>({ operation: 'cases.runtime', caseId });
    assert.equal(closed.state, 'closed');
    assert(closed.resources.every((row) => row.released));
    assert.deepEqual(enginePids(), []);
    const stale = await invoke({
      operation: 'files.preview',
      evidenceId,
      path: activePath,
      offset: '0',
      length: 1,
    });
    assert(!stale.ok && stale.error.code === 'CASE_CLOSED');
    observations.push({
      label: item.label,
      fileBytes: item.bytes.length,
      fileSha256: sha(item.bytes),
      sourcesSha256: sha(JSON.stringify(item.hashes)),
      closed: true,
      searchDatabasePathLength: searchDatabase.length,
    });
    history.push({
      evidence,
      search,
      ops: [hash, exportTask, conflict],
      modifiedAt: located.node.modifiedAt,
      sha256: sha(item.bytes),
    });
  }
  if (candidatePins) {
    const { id: caseId } = await call<CaseRecord>({
      operation: 'cases.create',
      name: '合成搜索库不可创建',
    });
    const { id: evidenceId } = await call<EvidenceRecord>({
      operation: 'evidence.addNative',
      caseId,
      path: fat,
    });
    const node = await find(
      '',
      'known.txt',
      async (path) =>
        (
          await call<FilePage>({
            operation: 'files.list',
            evidenceId,
            path,
            page: 0,
            pageSize: 100,
          })
        ).items,
      (record: FileRecord) => record.path,
    );
    assert(node.native?.imageId);
    const database = join(
      workspace,
      'native-cases',
      caseId,
      evidenceId,
      'evidence',
      node.native.imageId,
      'search.db',
    );
    await mkdir(database, { recursive: true });
    const failed = await finish(
      {
        operation: 'searches.start',
        evidenceId,
        mode: 'content',
        query: 'FAT12_CORE_CHAIN',
        encoding: 'UTF-8',
      },
      'failed',
    );
    assert.match(failed.error ?? '', /创建搜索任务记录失败/);
    await page.reload();
    await page.getByRole('button', { name: '任务中心', exact: true }).click();
    await page.locator('.task-error').filter({ hasText: failed.error! }).waitFor();
    searchStorageErrorVisible = true;
    await finish({ operation: 'cases.close', caseId });
    assert.deepEqual(enginePids(), []);
  }
  assert.deepEqual(errors, []);
  electronVersion = await desktop.evaluate(() => process.versions.electron);
} finally {
  await desktop.close();
}
const db = new DatabaseSync(join(workspace, 'workspace.sqlite'), { readOnly: true });
try {
  assert.equal(db.prepare('PRAGMA user_version').get()!.user_version, 10);
  const evidenceRow = db.prepare('SELECT caseId, sourcePath FROM evidence WHERE id=?');
  const searchRow = db.prepare('SELECT evidenceId, record FROM search_runs WHERE id=?');
  const operationRow = db.prepare(
    'SELECT caseId, evidenceId, record FROM file_operations WHERE id=?',
  );
  for (const { evidence, search, ops, modifiedAt, sha256 } of history) {
    const row = evidenceRow.get(evidence.id);
    assert.equal(row?.caseId, evidence.caseId);
    assert.equal(row?.sourcePath, evidence.sourcePath);
    const savedSearch = searchRow.get(search.id);
    assert.equal(savedSearch?.evidenceId, evidence.id);
    const saved = JSON.parse(String(savedSearch?.record)) as SearchRun;
    assert.equal(saved.caseId, evidence.caseId);
    assert.equal(saved.state, 'succeeded');
    for (const op of ops) {
      const savedRow = operationRow.get(op.id);
      assert.equal(savedRow?.caseId, evidence.caseId);
      assert.equal(savedRow?.evidenceId, evidence.id);
      const operation = JSON.parse(String(savedRow?.record)) as FileOperationRecord;
      assert.equal(operation.state, op.state);
      if (op.state === 'succeeded') {
        assert.equal(operation.result?.sha256, sha256);
        assert.equal(operation.result?.node.modifiedAt, modifiedAt);
        assert.equal(operation.result?.source.evidenceId, evidence.id);
      } else {
        assert.equal(operation.result, undefined);
      }
    }
  }
} finally {
  db.close();
}
for (const item of expected) {
  assert.deepEqual(await Promise.all(item.files.map(digest)), item.hashes);
  assert.deepEqual(
    await Promise.all(item.files.map(async (path) => (await stat(path, { bigint: true })).mtimeNs)),
    item.mtimes,
  );
}
for (const item of inputs) assert.equal(await digest(item.path), item.sha256);
const target = {
  kind: candidatePins ? 'candidate' : 'baseline',
  id: candidatePins ? 'lc-search-long-path-electron' : 'mailuo-core-chain-fixed-cli-electron',
  sha256: sha(JSON.stringify(inputs)),
};
const environment = {
  platform: process.platform,
  build: release(),
  architecture: arch(),
  electron: electronVersion,
  mode: candidatePins
    ? 'owned-sources-candidate-cli-production-electron-sqlite'
    : 'owned-sources-fixed-cli-production-electron-sqlite',
};
const result = {
  format: 'scenario-receipt-v1',
  kind: 'windows-core-evidence-chain',
  passed: true,
  inputs,
  scenarios: observations.map(({ label, sourcesSha256 }) => ({
    id: `P0-05-CORE-${label}`,
    sampleSha256: sourcesSha256,
    environment,
    target,
    passed: true,
  })),
  observations,
  schemaVersion: 10,
  sourceBytesAndMtimesUnchanged: true,
  desktopDirectoryPreview: true,
  ...(candidatePins ? { searchStorageErrorVisible } : {}),
  ntfsModifiedTimeOracle: ntfsTimes,
};
await writeFile(join(root, 'receipt.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(
  JSON.stringify({
    passed: true,
    receipt: join(root, 'receipt.json'),
    formats: observations.map((item) => item.label),
  }),
);
