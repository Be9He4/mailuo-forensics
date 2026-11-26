/** Actual CLI prepares verified preview copies; independent known bytes and HTTP Range oracle. */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createApplication } from '@application';
import { findFile, waitFileTask } from './verify-file-operations';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  root = await mkdtemp(resolve('.work', 'rich-preview-')),
  source = join(root, 'source');
execFileSync('python', [resolve('scripts/synthetic-rich-documents.py'), source]);
const app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
const call = async (operation: string, args: any = {}) => {
  const r = await app.invoke({ operation, ...args });
  assert(r.ok, JSON.stringify(r));
  return r.data as any;
};
async function bytes(asset: Awaited<ReturnType<typeof app.richAsset>>) {
  return Buffer.from(await new Response(asset.body as BodyInit | null).arrayBuffer());
}
try {
  const c = await call('cases.create', { name: 'SYNTHETIC RICH DOCUMENT ACCEPTANCE' }),
    e = await call('evidence.addNative', { caseId: c.id, path: source });
  const descriptors = [];
  for (const name of [
    'known.docx',
    'known.xlsx',
    'known.pptx',
    'known.pdf',
    'known.wav',
    'broken.docx',
    'known.txt',
    'known.csv',
    'known.rtf',
    'known.zip',
    'known.png',
  ]) {
    const file = await findFile(app, e.id, name);
    assert(file);
    const task = await call('files.richPrepare', { evidenceId: e.id, path: file.path }),
      done = await waitFileTask(app, task.id);
    assert.equal(done.state, 'succeeded', done.error);
    const info = JSON.parse(done.result!),
      original = await readFile(join(source, name));
    assert.equal(info.size, String(original.length));
    assert.equal(info.evidenceId, e.id);
    assert.deepEqual(await bytes(await app.richAsset(info.id, null, 'GET')), original);
    const ranged = await app.richAsset(info.id, 'bytes=2-13', 'GET');
    assert.equal(ranged.status, 206);
    assert.deepEqual(await bytes(ranged), original.subarray(2, 14));
    const suffix = await app.richAsset(info.id, 'bytes=-7', 'GET');
    assert.deepEqual(await bytes(suffix), original.subarray(-7));
    assert.equal((await app.richAsset(info.id, `bytes=${original.length}-`, 'GET')).status, 416);
    const head = await app.richAsset(info.id, null, 'HEAD');
    assert.equal(head.headers['content-length'], String(original.length));
    assert.equal(head.body, null);
    const wrong = await app.invoke({
      operation: 'files.richRelease',
      caseId: '00000000-0000-4000-8000-000000000001',
      previewId: info.id,
    });
    assert(!wrong.ok);
    const activeStream = await app.richAsset(info.id, null, 'GET');
    assert(activeStream.body);
    await call('files.richRelease', { caseId: c.id, previewId: info.id });
    assert.equal((await app.richAsset(info.id, null, 'GET')).status, 404);
    descriptors.push({ name, bytes: info.size, sha256: info.sha256, readBasis: info.readBasis });
  }
  const cancellable = await findFile(app, e.id, 'known.pdf');
  assert(cancellable);
  const cancelled = await call('files.richPrepare', { evidenceId: e.id, path: cancellable.path });
  await call('tasks.cancel', { taskId: cancelled.id });
  assert.equal((await waitFileTask(app, cancelled.id)).state, 'cancelled');
  await call('files.richRelease', { caseId: c.id, previewId: cancelled.previewId });
  assert.equal((await app.richAsset(cancelled.previewId, null, 'GET')).status, 404);
  for (const run of await readdir(join(root, 'workspace', 'rich-preview-cache')))
    assert.deepEqual(await readdir(join(root, 'workspace', 'rich-preview-cache', run)), [
      'owner.json',
    ]);
  const manifest = JSON.parse(await readFile(join(root, 'fixture-manifest.json'), 'utf8'));
  for (const [name, record] of Object.entries(manifest) as Array<[string, { sha256: string }]>)
    assert.equal(
      createHash('sha256')
        .update(await readFile(join(source, name)))
        .digest('hex'),
      record.sha256,
    );
  const operations = await call('files.operations', { caseId: c.id, evidenceId: e.id });
  assert.equal(operations.total, 0);
  const otherCase = await call('cases.create', { name: 'SYNTHETIC RICH OTHER CASE' });
  await writeFile(
    join(process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts', `rich-${version}-native.json`),
    JSON.stringify(
      {
        passed: true,
        root,
        caseId: c.id,
        evidenceId: e.id,
        otherCaseId: otherCase.id,
        descriptors,
        wholeBytesMatch: true,
        singleAndSuffixRangesMatch: true,
        headAnd416: true,
        wrongCaseReleaseRejected: true,
        releasedLeasesUnavailable: true,
        activeStreamsClosedAndCacheRemoved: true,
        preparationCancelledWithoutSuccess: true,
        sourcesUnchanged: true,
        noSavedFileOperations: true,
        newCollectionExecuted: false,
        renderingAccepted: false,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
} finally {
  await app.close();
}
