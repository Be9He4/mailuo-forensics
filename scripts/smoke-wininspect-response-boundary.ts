/** Exercise the production bridge with a synthetic offline report. No live action is dispatched. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import type { AppRequest, AppResponse } from '@contracts';
import { syntheticReport } from '../tests/report-fixture';

const run = await mkdtemp(resolve(process.argv[2] ?? '.work', 'desktop-boundary-'));
const report = join(run, 'synthetic-report.json');
await writeFile(report, JSON.stringify(syntheticReport()), { flag: 'wx' });
const digest = async () =>
  createHash('sha256')
    .update(await readFile(report))
    .digest('hex');
const before = await digest();
const env = { ...process.env, MAILUO_DATA_ROOT: join(run, 'workspace') };
delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
delete (env as NodeJS.ProcessEnv).MAILUO_DEV_URL;
const app = await electron.launch({
  args: [resolve('.'), '--user-data-dir=' + join(run, 'profile')],
  env,
});
const pageErrors: string[] = [];
let version: string | undefined;
try {
  version = await app.evaluate(() => process.versions.electron);
  assert.equal(version, '45.0.0');
  const page = await app.firstWindow();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.getByRole('heading', { name: '未打开案件' }).waitFor();
  const invoke = (request: object) =>
    page.evaluate((input) => window.mailuo!.invoke(input), request as AppRequest);
  const data = <T>(response: AppResponse): T => {
    assert(response.ok, JSON.stringify(response));
    return response.data as T;
  };
  const { id: caseId } = data<{ id: string }>(
    await invoke({ operation: 'cases.create', name: 'VM-3 合成只读案件' }),
  );
  const { id: reportId } = data<{ id: string }>(
    await invoke({ operation: 'acquisition.import', caseId, path: report }),
  );
  data(await invoke({ operation: 'acquisition.summary', caseId, reportId }));
  for (const input of [
    { operation: 'response.killProcess', pid: '101' },
    { operation: 'response.revealInExplorer', path: report },
    { operation: 'response.openRegedit', location: 'HKCU\\Software\\VM3Fixture' },
    { operation: 'response.preflight', mode: 'live-response', action: 'kill_process' },
    { operation: 'response.execute' },
  ]) {
    const response = await invoke({ ...input, caseId, reportId });
    assert(!response.ok);
    assert.equal(response.error.code, 'WI_RESPONSE_MODE_FORBIDDEN');
  }
  assert.deepEqual(pageErrors, []);
} finally {
  await app.close();
}
const after = await digest();
assert.equal(after, before);
const result = {
  passed: true,
  version,
  pageErrors,
  reportSha256Before: before,
  reportSha256After: after,
};
await writeFile(join(run, 'result.json'), JSON.stringify(result, null, 2));
console.log(join(run, 'result.json'));
