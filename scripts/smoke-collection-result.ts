import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  live = JSON.parse(await readFile(`artifacts/collection-${version}-live-desktop.json`, 'utf8')),
  env = {
    ...process.env,
    MAILUO_DATA_ROOT: resolve('.work', live.privateRunId, 'workspace'),
  } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [resolve('.')], env });
try {
  const page = await app.firstWindow();
  await page.getByRole('button', { name: '现场采集', exact: true }).click();
  await page.locator('.collection-card').first().click();
  await page.getByRole('button', { name: '查看本次报告', exact: true }).click();
  await page.getByRole('heading', { name: '主机与概览', exact: true }).waitFor();
  await writeFile(
    `artifacts/collection-${version}-result-link.json`,
    JSON.stringify(
      {
        passed: true,
        checks: ['existing real worker result opens structured report through current release UI'],
        newCollectionExecuted: false,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} finally {
  await app.close();
}
