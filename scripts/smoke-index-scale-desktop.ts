/** Measure visible search results on the already verified, disposable million-file fixture. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { release } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { _electron as electron, type Locator } from 'playwright';

type MeasuredWindow = Window & { indexScaleMeasurement?: Promise<number> };

const run = await realpath(process.argv[2] ?? '');
assert.equal(dirname(run), await realpath('.work'));
assert.match(basename(run), /^index-scale-/);
const receiptPath = process.argv[3] ?? 'artifacts/p0-09-index-scale-1000000.json';
assert(process.argv.length <= 4);
const reference = JSON.parse(await readFile(receiptPath, 'utf8'));
const indexReceipt = JSON.parse(await readFile(join(run, 'index-scale-receipt.json'), 'utf8'));
assert.equal(indexReceipt.passed, true);
for (const field of ['fixture', 'inputs', 'scenarios'])
  assert.deepEqual(indexReceipt[field], reference[field]);
assert.equal(indexReceipt.fixture.files, 1_000_000);
const cli = 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe';
const dataRoot = join(run, 'workspace');
const image = join(run, 'fixture.img');
const paths = (await readdir(join(dataRoot, 'native-cases'), { recursive: true })).filter((name) =>
  /^index-.+\.db$/.test(basename(name)),
);
assert.equal(paths.length, 1);
const index = join(dataRoot, 'native-cases', paths[0]);
async function shaFile(path: string) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}
const previousInputs = indexReceipt.inputs as { path: string; sha256: string }[];
const inputs = [
  ...previousInputs,
  ...(await Promise.all(
    [receiptPath, 'scripts/smoke-index-scale-desktop.ts'].map(async (path) => ({
      path,
      sha256: await shaFile(path),
    })),
  )),
];
for (const input of inputs) assert.equal(await shaFile(input.path), input.sha256);
assert.equal(await shaFile(image), indexReceipt.fixture.sha256);
const indexTime = (await stat(index, { bigint: true })).mtimeNs;
const env = { ...process.env, MAILUO_DATA_ROOT: dataRoot, MAILUO_LC_CLI: resolve(cli) } as Record<
  string,
  string
>;
delete env.ELECTRON_RUN_AS_NODE;
delete env.MAILUO_DEV_URL;
delete env.MAILUO_REPO_ROOT;
const desktop = await electron.launch({ args: [resolve('.')], env });
let result;
try {
  const view = await desktop.firstWindow();
  const errors: string[] = [];
  view.on('pageerror', (error) => errors.push(error.message));
  await view.getByRole('button', { name: '检材分析', exact: true }).click();
  const panel = view.getByRole('region', { name: '原生检材搜索' });
  const input = panel.getByLabel('搜索关键词');
  const warmBroad = { query: 'S0', first: 'S0000000.DAT', count: 50 };
  const warmNarrow = { query: 'S099999', first: 'S0999990.DAT', count: 10 };
  async function measure(button: Locator, firstName: string, count: number) {
    await button.evaluate(
      (element, expected) => {
        const panel = element.closest('.search-panel')!;
        (window as MeasuredWindow).indexScaleMeasurement = new Promise((resolve) => {
          element.addEventListener(
            'click',
            () => {
              const clicked = performance.now();
              const observer = new MutationObserver(() => {
                const rows = panel.querySelectorAll('tbody tr');
                if (
                  rows.length !== expected.count ||
                  !rows[0]?.firstElementChild?.textContent?.includes(expected.firstName)
                )
                  return;
                observer.disconnect();
                clearTimeout(timeout);
                requestAnimationFrame(() => resolve(performance.now() - clicked));
              });
              const timeout = setTimeout(() => {
                observer.disconnect();
                resolve(-1);
              }, 30_000);
              observer.observe(panel, { childList: true, subtree: true, characterData: true });
            },
            { once: true, capture: true },
          );
        });
      },
      { firstName, count },
    );
    await button.click();
    const elapsed = await view.evaluate(() => (window as MeasuredWindow).indexScaleMeasurement!);
    assert(elapsed >= 0, `Expected ${count} rows beginning with ${firstName}`);
    return elapsed;
  }
  async function search(spec: typeof warmBroad) {
    await input.fill(spec.query);
    return measure(
      panel.getByRole('button', { name: '搜索', exact: true }),
      spec.first,
      spec.count,
    );
  }
  await search(warmBroad);
  const filterTimes = [];
  for (let n = 0; n < 20; n++) filterTimes.push(await search(n % 2 === 0 ? warmNarrow : warmBroad));
  const pageTimes = [];
  for (let n = 0; n < 20; n++) {
    const next = n % 2 === 0;
    pageTimes.push(
      await measure(
        panel.getByRole('button', { name: next ? '下一页命中' : '上一页命中', exact: true }),
        next ? 'S0000050.DAT' : warmBroad.first,
        50,
      ),
    );
  }
  const p95 = (samples: number[]) =>
    Number(samples.sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1].toFixed(2));
  const timings = {
    filteringP95Ms: p95(filterTimes),
    pagingP95Ms: p95(pageTimes),
    samplesPerGroup: 20,
  };
  const engineVersion = await desktop.evaluate(() => process.versions.electron);
  const base = indexReceipt.scenarios[0];
  assert.equal(engineVersion, base.environment.electron);
  assert.deepEqual(errors, []);
  const interactionP95TargetMs = 300;
  const allMeasuredP95BelowTarget =
    timings.filteringP95Ms < interactionP95TargetMs && timings.pagingP95Ms < interactionP95TargetMs;
  const verified = ['VISIBLE-RESULTS'];
  if (allMeasuredP95BelowTarget) verified.push('INTERACTION-P95');
  result = {
    format: 'scenario-receipt-v1',
    kind: 'native-fat32-index-scale-visible-results',
    passed: true,
    inputs,
    scenarios: verified.map((name) => ({
      id: `P0-09-FAT32-1000000-${name}`,
      sampleSha256: base.sampleSha256,
      environment: {
        platform: process.platform,
        build: release(),
        architecture: process.arch,
        electron: engineVersion,
        mode: 'production-electron-search-panel-synthetic-fat32',
      },
      target: base.target,
      passed: true,
    })),
    timings,
    measurement: 'renderer-click-to-first-animation-frame-with-expected-results',
    interactionP95TargetMs,
    allMeasuredP95BelowTarget,
  };
} finally {
  await desktop.close();
}
assert.equal((await stat(index, { bigint: true })).mtimeNs, indexTime);
assert.equal(await shaFile(image), indexReceipt.fixture.sha256);
for (const input of inputs) assert.equal(await shaFile(input.path), input.sha256);
const output = join(await mkdtemp(resolve('.work/index-ui-')), 'index-scale-visible-results.json');
await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ ...result.timings, passed: true, output }));
