/** Fresh owned synthetic case -> actual native CLI -> frozen delivery -> independent SQLite audit. No host collection. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createApplication } from '@application';
import { syntheticFat12 } from './synthetic-fat12';
import { makeBundle } from '../tests/bundle-fixture';
import { waitFileTask, findFile } from './verify-file-operations';
import { auditDelivery } from './audit-delivery';
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const root = await mkdtemp(resolve('.work', `delivery-${version}-synthetic-`));
const source = join(root, 'source'),
  output = join(root, 'output');
await mkdir(source);
await mkdir(output);
await mkdir(join(source, 'nested'));
await writeFile(join(source, 'known.txt'), 'SYNTHETIC DELIVERY 中文');
await writeFile(join(source, 'nested', 'child.txt'), 'child');
const raw = join(root, 'synthetic.img'),
  rawBytes = syntheticFat12([Buffer.from('DELIVERY_FAT12')]);
await writeFile(raw, rawBytes);
await makeBundle(join(root, 'package'));
const app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
const call = async (operation: string, args: any = {}): Promise<any> => {
  const r = await app.invoke({ operation, ...args });
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
try {
  const c = await call('cases.create', { name: '交付摘要合成串联验收 <script>路径原样</script>' });
  const dir = await call('evidence.addNative', { caseId: c.id, path: source }),
    image = await call('evidence.addNative', { caseId: c.id, path: raw });
  const file = await findFile(app, dir.id, 'known.txt');
  assert(file);
  const jobs = [
    ['files.hash', { evidenceId: dir.id, path: file.path }],
    [
      'files.export',
      { evidenceId: dir.id, path: file.path, destination: join(output, 'known.txt') },
    ],
    ['files.batchExport', { evidenceId: dir.id, paths: [file.path], destinationRoot: output }],
    ['files.exportDirectory', { evidenceId: dir.id, path: '', destinationRoot: output }],
    ['evidence.hash', { evidenceId: image.id, scope: 'source-file' }],
    ['evidence.hash', { evidenceId: image.id, scope: 'logical-disk' }],
    ['searches.start', { evidenceId: dir.id, mode: 'name', query: 'known' }],
    ['acquisition.importBundle', { caseId: c.id, path: join(root, 'package') }],
  ] as const;
  for (const [operation, args] of jobs) {
    const task = await waitFileTask(app, (await call(operation, args)).id);
    assert.equal(task.state, 'succeeded', JSON.stringify(task));
  }
  await call('acquisition.import', { caseId: c.id, path: join(root, 'package', 'report.json') });
  const before = await call('delivery.prepare', { caseId: c.id });
  const currentFile = await findFile(app, dir.id, 'known.txt');
  await call('files.hash', { evidenceId: dir.id, path: currentFile.path }).then((t) =>
    waitFileTask(app, t.id),
  );
  const frozenTask = await waitFileTask(
    app,
    (
      await call('delivery.export', {
        caseId: c.id,
        snapshotId: before.snapshotId,
        destination: output,
      })
    ).id,
  );
  assert.equal(frozenTask.state, 'succeeded');
  const frozen = JSON.parse(
    await readFile(join(JSON.parse(frozenTask.result!).directory, 'summary.json'), 'utf8'),
  );
  assert.equal(frozen.counts.fileOperations, before.counts.fileOperations);
  const fresh = await call('delivery.prepare', { caseId: c.id });
  assert.equal(fresh.counts.fileOperations, before.counts.fileOperations + 1);
  const old = await app.invoke({
    operation: 'delivery.page',
    caseId: c.id,
    snapshotId: before.snapshotId,
    section: 'case',
  });
  assert(!old.ok && old.error.code === 'DELIVERY_EXPIRED');
  const exported = await waitFileTask(
    app,
    (
      await call('delivery.export', {
        caseId: c.id,
        snapshotId: fresh.snapshotId,
        destination: output,
      })
    ).id,
  );
  assert.equal(exported.state, 'succeeded');
  const directory = JSON.parse(exported.result!).directory;
  const audit = await auditDelivery(join(root, 'workspace', 'workspace.sqlite'), directory);
  const summary = JSON.parse(await readFile(join(directory, 'summary.json'), 'utf8'));
  for (const section of ['physicalHashes', 'logicalHashes'])
    assert.equal(
      summary.sections[section][0].data.result.sha256,
      createHash('sha256').update(rawBytes).digest('hex'),
    );
  assert.deepEqual(await readFile(raw), rawBytes);
  await writeFile(
    `artifacts/delivery-${version}-synthetic.json`,
    JSON.stringify(
      {
        passed: true,
        root,
        caseId: c.id,
        output: directory,
        audit,
        checks: [
          'real resident CLI register/list/file hash/export/batch/directory/two whole-evidence hash scopes/search/bundle and standalone report',
          'preview snapshot frozen across later file history; refresh includes it; old ID expires',
          'independent read-only SQLite record SHA/source/count/state and output manifest audit',
          'source image unchanged',
        ],
        newHostCollectionExecuted: false,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, records: audit.records }));
} finally {
  await app.close();
}
