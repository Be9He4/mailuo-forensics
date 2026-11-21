/** Abrupt exit of our own synthetic app process, then real CLI restart/recovery. */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createApplication } from '@application';
import { findFile, waitFileTask } from './verify-file-operations';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const parent = JSON.parse(await readFile(`artifacts/rich-${version}-native.json`, 'utf8'));
const root = process.argv[2] ?? (await mkdtemp(resolve('.work', 'rich-crash-')));
const dataRoot = join(root, 'workspace'),
  cache = join(dataRoot, 'rich-preview-cache');
if (!process.argv.includes('--child')) {
  execFileSync(process.execPath, [
    '--import',
    'tsx',
    resolve('scripts/verify-rich-cache-restart.ts'),
    root,
    '--child',
  ]);
  const before = await readdir(cache);
  assert.equal(before.length, 1);
  const copy = (await readdir(join(cache, before[0]))).find((f) => f.endsWith('.preview'));
  assert(copy);
  assert.deepEqual(
    await readFile(join(cache, before[0], copy)),
    await readFile(join(parent.root, 'source', 'known.docx')),
  );
  const app = await createApplication({ dataRoot, repoRoot: resolve('.') });
  try {
    const workspace = await app.invoke({ operation: 'workspace.get' });
    assert(workspace.ok);
    const e = (workspace.data as any).evidence[0],
      file = await findFile(app, e.id, 'known.docx');
    assert(file);
    const task = await app.invoke({
      operation: 'files.richPrepare',
      evidenceId: e.id,
      path: file.path,
    });
    assert(task.ok);
    const done = await waitFileTask(app, (task.data as any).id);
    assert.equal(done.state, 'succeeded', done.error);
    assert(!(await readdir(cache)).includes(before[0]));
    const info = JSON.parse(done.result!);
    assert.deepEqual(
      await new Response((await app.richAsset(info.id, null, 'GET')).body as BodyInit)
        .arrayBuffer()
        .then((b) => Buffer.from(b)),
      await readFile(join(parent.root, 'source', 'known.docx')),
    );
  } finally {
    await app.close();
  }
  assert.deepEqual(await readdir(cache), []);
  await writeFile(
    `artifacts/rich-${version}-cache-restart.json`,
    JSON.stringify(
      {
        passed: true,
        root,
        abruptOwnedProcessExit: true,
        oldCopyBytesVerified: true,
        staleRunRemoved: true,
        newCopyReadVerified: true,
        normalCloseRemovedRun: true,
        newCollectionExecuted: false,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} else {
  const app = await createApplication({ dataRoot, repoRoot: resolve('.') });
  const c = await app.invoke({ operation: 'cases.create', name: 'SYNTHETIC PREVIEW CRASH' });
  assert(c.ok);
  const e = await app.invoke({
    operation: 'evidence.addNative',
    caseId: (c.data as any).id,
    path: join(parent.root, 'source'),
  });
  assert(e.ok);
  const file = await findFile(app, (e.data as any).id, 'known.docx');
  assert(file);
  const task = await app.invoke({
    operation: 'files.richPrepare',
    evidenceId: (e.data as any).id,
    path: file.path,
  });
  assert(task.ok);
  assert.equal((await waitFileTask(app, (task.data as any).id)).state, 'succeeded');
  // Deliberately omit app.close: verifies restart handling of a real leftover copy.
  process.exit(0);
}
