import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { createApplication } from '../packages/application/src/index.ts';
const root = await mkdtemp(join(tmpdir(), 'mailuo-review-ui020-'));
const source = join(root, 'source');
await mkdir(source);
await writeFile(join(source, 'known.txt'), 'SYNTHETIC REVIEW UI');
const otherSource = join(root, 'source-other');
await mkdir(otherSource);
await writeFile(join(otherSource, 'other.txt'), 'OTHER SYNTHETIC SOURCE');
const app = await createApplication({
  dataRoot: join(root, 'workspace'),
  repoRoot: resolve('.'),
  cliPath: resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'),
});
const data = (r: any): any => {
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
const c = data(await app.invoke({ operation: 'cases.create', name: 'Synthetic UI Review' }));
const e = data(await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: source }));
data(await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: otherSource }));
const vite = await createServer({ server: { port: 5178, strictPort: true } });
await vite.listen();
const browser = await chromium.launch({ channel: 'msedge', headless: true });
let heldKind: 'success' | 'failure' | undefined,
  closeReached!: () => void,
  releaseReply = () => {};
let reply: Promise<void>;
let deferListing = false,
  listingReached = () => {},
  releaseListing = () => {};
let listingReply: Promise<void>;
function holdNext(kind: 'success' | 'failure') {
  heldKind = kind;
  reply = new Promise<void>((r) => (releaseReply = r));
  return new Promise<void>((r) => (closeReached = r));
}
try {
  const page = await browser.newPage({ viewport: { width: 1520, height: 1000 } });
  await page.exposeFunction('reviewInvoke', async (request: any) => {
    if (heldKind && request.operation === 'evidence.closeNative') {
      const kind = heldKind;
      heldKind = undefined;
      const result =
        kind === 'success'
          ? await app.invoke(request)
          : {
              ok: false,
              error: { code: 'TEST_CLOSE_FAILURE', message: 'synthetic delayed close failure' },
            };
      closeReached();
      await reply;
      return result;
    }
    const result = await app.invoke(request);
    if (deferListing && request.operation === 'files.list') {
      deferListing = false;
      listingReached();
      await listingReply;
    }
    return result;
  });
  page.on('pageerror', (error) => console.log('pageerror', error.message));
  await page.addInitScript(`window.mailuo = { invoke:request=>window.reviewInvoke(request),
      chooseDirectory:async()=>null, chooseReport:async()=>null,
      chooseEvidenceFile:async()=>null, chooseExportFile:async()=>null };`);
  await page.goto('http://127.0.0.1:5178', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '检材分析', exact: true }).click();
  await page.locator('tbody tr').first().waitFor();
  for (const kind of ['success', 'failure'] as const) {
    const reached = holdNext(kind);
    await page.getByRole('button', { name: '释放会话', exact: true }).click();
    await reached;
    assert.equal(
      await page.getByRole('button', { name: '重新打开', exact: true }).isDisabled(),
      true,
    );
    assert.equal(
      await page.getByRole('button', { name: '释放会话', exact: true }).isDisabled(),
      true,
    );
    await page.getByRole('main').getByRole('button', { name: 'source-other', exact: true }).click();
    await page.locator('tbody tr').first().waitFor();
    const loading = new Promise<void>((r) => (listingReached = r));
    listingReply = new Promise<void>((r) => (releaseListing = r));
    deferListing = true;
    await page.getByRole('main').getByRole('button', { name: 'source', exact: true }).click();
    await loading;
    releaseReply();
    await page.waitForTimeout(150);
    assert.equal(
      await page.getByRole('button', { name: '重新打开', exact: true }).isDisabled(),
      true,
    );
    releaseListing();
    await page.locator('tbody tr').first().waitFor();
    assert.equal(await page.locator('tbody tr').count(), 1);
    assert.equal(
      await page
        .getByText('原生会话已释放，点击重新打开恢复浏览；检材登记保留。', { exact: true })
        .count(),
      0,
    );
    assert.equal(await page.getByText(/synthetic delayed close failure/).count(), 0);
    assert.equal(
      await page.getByRole('button', { name: '重新打开', exact: true }).isEnabled(),
      true,
    );
  }
  const failed = holdNext('failure');
  await page.getByRole('button', { name: '释放会话', exact: true }).click();
  await failed;
  releaseReply();
  await page.getByText(/synthetic delayed close failure/).waitFor();
  assert.equal(await page.getByRole('button', { name: '重新打开', exact: true }).isEnabled(), true);
  await page.getByRole('button', { name: '释放会话', exact: true }).click();
  await page
    .getByText('原生会话已释放，点击重新打开恢复浏览；检材登记保留。', { exact: true })
    .waitFor();
  await page.getByRole('button', { name: '重新打开', exact: true }).click();
  await page.locator('tbody tr').first().waitFor();
  const backend = data(await app.invoke({ operation: 'files.list', evidenceId: e.id, path: '' }));
  const result = {
    passed: true,
    scenario: 'late release success/failure cannot clear a newer same-evidence UI',
    controlsDisabledDuringRelease: true,
    switchAwayAndBackRetainsListing: true,
    oldSuccessAndFailureIgnored: true,
    newerLoadBusyRetained: true,
    currentFailureVisible: true,
    normalReleaseReopen: true,
    backendStillBrowsable: backend.items.length > 0,
    scope:
      'Current Vue and real app/CLI in Edge; only response timing and close error are controlled fixtures.',
  };
  await writeFile(resolve('artifacts/release-ui-0.2.1.json'), JSON.stringify(result, null, 2));
  await page.screenshot({ path: 'artifacts/release-ui-0.2.1.png' });
  console.log(JSON.stringify(result));
} finally {
  releaseReply();
  releaseListing();
  await browser.close();
  await vite.close();
  await app.close();
  assert(root.startsWith(join(tmpdir(), 'mailuo-review-ui020-')));
  await rm(root, { recursive: true, force: true });
}
