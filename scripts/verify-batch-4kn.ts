/** Three algorithms x three source containers through the actual batch API. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createApplication } from '@application';
import { findFile, waitFileTask } from './verify-file-operations';
import { fileSha } from './external-bitlocker';
const matrix = resolve(process.argv[2]);
const root = await mkdtemp(join(tmpdir(), 'mailuo-batch-4kn-'));
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
const invoke = async (operation: string, args: any = {}): Promise<any> => {
  const r = await app.invoke({ operation, ...args } as any);
  assert(r.ok, JSON.stringify(r));
  return r.data;
};
const results: any[] = [];
try {
  const c = await invoke('cases.create', { name: 'Batch full 4Kn matrix' });
  for (const algorithm of ['cbc128', 'xts128', 'xts256']) {
    const oracle = JSON.parse(await readFile(join(matrix, algorithm, 'oracle.json'), 'utf8'));
    for (const container of ['raw', 'fixed', 'dynamic']) {
      const source =
        container === 'raw'
          ? oracle.raw.path
          : container === 'fixed'
            ? oracle.vhdx.path
            : join(matrix, algorithm, 'dynamic.vhdx');
      const original = await fileSha(source);
      const e = await invoke('evidence.addNative', { caseId: c.id, path: source });
      await invoke('bitlocker.select', { evidenceId: e.id, partitionId: 0 });
      const unlocked = await waitFileTask(
        app,
        (
          await invoke('bitlocker.unlock', {
            evidenceId: e.id,
            partitionId: 0,
            recoveryPassword: Array(8).fill('111111').join('-'),
          })
        ).id,
      );
      assert.equal(unlocked.state, 'succeeded');
      for (let n = 0; ; n++) {
        const status = await invoke('bitlocker.status', { evidenceId: e.id });
        if (status.partitions[0].indexState === 'ready') break;
        assert.notEqual(status.partitions[0].indexState, 'failed');
        assert(n < 1200);
        await new Promise((r) => setTimeout(r, 50));
      }
      const nodes = [];
      for (const name of ['large.bin', 'deleted.txt', 'tiny.txt'])
        nodes.push(await findFile(app, e.id, name));
      for (const operation of ['files.batchHash', 'files.batchExport']) {
        const task = await waitFileTask(
          app,
          (
            await invoke(operation, {
              evidenceId: e.id,
              paths: nodes.map((n) => n.path),
              ...(operation === 'files.batchExport' ? { destinationRoot: root } : {}),
            })
          ).id,
        );
        assert.equal(task.state, 'succeeded', JSON.stringify(task));
        assert.equal(task.batch?.succeeded, 3);
        const history = await invoke('files.operations', {
          caseId: c.id,
          evidenceId: e.id,
          pageSize: 100,
        });
        const records = history.items.filter((r: any) => r.batch?.id === task.id);
        assert.equal(records.length, 3);
        if (operation === 'files.batchExport') {
          const manifest = JSON.parse(await readFile(task.batch!.manifest!, 'utf8'));
          assert.equal(manifest.items.length, 3);
          assert(
            manifest.items.every((item: any) => item.historySaved && item.state === 'succeeded'),
          );
          assert(
            !(await readFile(task.batch!.manifest!, 'utf8')).includes(
              Array(8).fill('111111').join('-'),
            ),
          );
        }
        for (const record of records) {
          const reference = oracle.files.find(
            (f: any) => f.inode === record.result.node.path.split(':').pop(),
          );
          assert(reference);
          assert.equal(record.result.sha256, reference.sha256);
          assert.equal(record.context.node.deleted, reference.deleted);
          assert.equal(record.result.node.deleted, reference.deleted);
          assert.equal(record.result.source.view.partition.sectorSize, '4096');
          if (operation === 'files.batchExport') {
            assert.equal(await fileSha(record.destination), reference.sha256);
            assert(record.result.outputVerified);
          }
        }
      }
      assert.equal(await fileSha(source), original);
      await invoke('evidence.closeNative', { evidenceId: e.id });
      results.push({
        algorithm,
        container,
        passed: true,
        files: 3,
        operations: 6,
        sourceUnchanged: true,
      });
    }
  }
  const history = await invoke('files.operations', { caseId: c.id, pageSize: 100 });
  assert.equal(history.total, 54);
  const result = {
    passed: true,
    version,
    root,
    results,
    persistedOperations: 54,
    scope:
      'Actual production batch API and resident CLI; three complete 4Kn algorithms x RAW/fixed/dynamic; ordinary and readable controlled-deletion files',
  };
  await writeFile(`artifacts/batch-${version}-4kn.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  await app.close();
}
