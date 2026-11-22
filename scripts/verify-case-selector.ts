/** Exercise case labels and actual selections through a built Electron renderer. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { arch, release } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright';
import { createApplication } from '@application';

assert(process.platform === 'win32' && process.argv.length <= 3);
const repo = await realpath('.');
const runtime = await realpath(process.argv[2] ?? repo);
if (runtime !== repo) {
  assert.equal(dirname(runtime), await realpath('.work'));
  assert.match(basename(runtime), /^case-selector-build-/);
}
const entry = join(runtime, 'dist/renderer/index.html');
const html = await readFile(entry, 'utf8');
const assets = [...html.matchAll(/(?:href|src)="\.\/(assets\/[^"]+)"/g)].map((match) =>
  join(runtime, 'dist/renderer', match[1]),
);
assert(assets.some((path) => path.endsWith('.js')));
assert(assets.some((path) => path.endsWith('.css')));
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const root = await mkdtemp(resolve('.work', 'case-selector-test-'));
const workspace = join(root, 'workspace');
const app = await createApplication({ dataRoot: workspace, repoRoot: repo });
await app.close();
const cases = [
  { name: '合成同名案件', id: '11501150-0000-4000-8000-000000000001', label: '11501150' },
  { name: '合成同名案件', id: '11502250-0000-4000-8000-000000000002', label: '11502250' },
  {
    name: '合成前缀重复案件',
    id: '11503350-0000-4000-8000-000000000003',
    label: '11503350-0000-4000-8000-000000000003',
  },
  {
    name: '合成前缀重复案件',
    id: '11503350-0000-4000-8000-000000000004',
    label: '11503350-0000-4000-8000-000000000004',
  },
  { name: '合成独立案件', id: '11504450-0000-4000-8000-000000000005', label: '' },
];
const inputs = await Promise.all(
  [
    entry,
    ...assets,
    join(runtime, 'dist/main.cjs'),
    join(runtime, 'dist/preload.cjs'),
    join(runtime, 'package.json'),
    join(runtime, 'baseline.lock.json'),
    join(runtime, 'docs/generated/capabilities.json'),
    'pnpm-lock.yaml',
    'scripts/verify-case-selector.ts',
  ].map(async (file) => ({
    path: relative(repo, resolve(file)).replaceAll('\\', '/'),
    sha256: sha(await readFile(file)),
  })),
);
const dbPath = join(workspace, 'workspace.sqlite');
const db = new DatabaseSync(dbPath);
try {
  const insert = db.prepare('INSERT INTO cases (id, name, createdAt) VALUES (?, ?, ?)');
  for (const item of cases) insert.run(item.id, item.name, '2026-11-11T00:00:00.000Z');
} finally {
  db.close();
}
const env: Record<string, string> = {
  ...process.env,
  MAILUO_DATA_ROOT: workspace,
  MAILUO_REPO_ROOT: runtime,
  MAILUO_LC_CLI: resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
const desktop = await electron.launch({
  args: [runtime, `--user-data-dir=${join(root, 'profile')}`],
  env,
});
let electronVersion = '';
try {
  const page = await desktop.firstWindow();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const switcher = page.locator('.case-switch');
  await page.locator('.case-runtime').waitFor();
  const options = page.locator('.case-picker');
  for (const item of cases) {
    await switcher.click();
    await options.waitFor();
    const label = item.label ? `${item.name} ID ${item.label}` : item.name;
    const option = options.getByRole('button', { name: label, exact: true });
    assert.equal(await option.count(), 1, `Case menu must visibly identify ${label}`);
    if (item.label)
      assert.equal(await option.locator('.case-option-id').getAttribute('title'), item.id);
    await option.click();
    assert.equal(await switcher.getAttribute('aria-expanded'), 'false');
    await page.getByRole('button', { name: '生成交付摘要', exact: true }).click();
    await page.getByRole('button', { name: '案件 1', exact: true }).click();
    await page.locator('.delivery-preview pre').filter({ hasText: item.id }).waitFor();
    await switcher.click();
    assert.equal(await option.getAttribute('aria-current'), 'true');
    assert.equal(await options.locator('[aria-current=true]').count(), 1);
    if (item.label) {
      assert.equal(
        (await switcher.locator('.case-option-id').innerText()).trim(),
        `ID ${item.label}`,
      );
    } else {
      assert.equal(await switcher.locator('.case-option-id').count(), 0);
    }
    await switcher.click();
  }
  assert.deepEqual(errors, []);
  electronVersion = await desktop.evaluate(() => process.versions.electron);
} finally {
  await desktop.close();
}
for (const input of inputs) assert.equal(sha(await readFile(input.path)), input.sha256);
const readOnly = new DatabaseSync(dbPath, { readOnly: true });
try {
  assert.equal(readOnly.prepare('PRAGMA user_version').get()!.user_version, 10);
  const names = readOnly.prepare('SELECT id, name FROM cases ORDER BY id').all();
  assert.deepEqual(
    names.map((row) => ({ ...row })),
    cases.map(({ id, name }) => ({ id, name })),
  );
} finally {
  readOnly.close();
}
const result = {
  format: 'scenario-receipt-v1',
  kind: 'desktop-case-selection',
  passed: true,
  inputs,
  scenarios: [
    {
      id: 'P1-10-VISIBLE-DUPLICATE-CASE-IDENTITY',
      sampleSha256: sha(JSON.stringify(cases)),
      environment: {
        platform: process.platform,
        build: release(),
        architecture: arch(),
        electron: electronVersion,
        mode: 'built-renderer-case-selection',
      },
      target: {
        kind: 'baseline',
        id: 'mailuo-case-selection-renderer',
        sha256: sha(JSON.stringify(inputs.map((input) => input.sha256))),
      },
      passed: true,
    },
  ],
  observed: {
    identicalNames: 4,
    collidingShortIds: 2,
    uniqueNames: 1,
    selectionsVerifiedBySnapshot: 5,
  },
};
await writeFile(join(root, 'receipt.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ passed: true, receipt: relative(repo, join(root, 'receipt.json')) }));
