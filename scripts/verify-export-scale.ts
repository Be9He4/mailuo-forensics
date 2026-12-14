/** Storage and serialization benchmark only. No native reads: every synthetic operation is explicitly a failure. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { BatchOutputAdapter } from '@adapters/batch-output';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { ExportLedger } from '@modules/evidence/src/export-ledger';
import { createApplication } from '@application';
import type { BatchResult, EvidenceRecord, AppRequest } from '@contracts';

const root = await mkdtemp(join(tmpdir(), 'mailuo-scale-'));
const baseline = JSON.parse(await readFile('baseline.lock.json', 'utf8'));
const dir = join(root, 'workspace');
const createdAt = new Date().toISOString();
const evidence: EvidenceRecord = {
  id: randomUUID(),
  caseId: randomUUID(),
  sourcePath: join(root, 'fixture'),
  name: 'fixture',
  kind: 'native',
  createdAt,
};
const repo = new SqliteWorkspaceRepository(dir);
const output = new BatchOutputAdapter();
const usage = () => ({
  peakRSSMiB: process.resourceUsage().maxRSS / 1024,
  heapMiB: Math.round(process.memoryUsage().heapUsed / 1048576),
});
async function run(total: number) {
  const id = randomUUID();
  const start = performance.now();
  const ledger = new ExportLedger(repo.exports, id, evidence.id, baseline);
  for (let index = 0; index < total; index++)
    ledger.add('items', { index, state: 'not-started', nodeId: String(index) });
  ledger.flush();
  const completed = total === 10000 ? 5001 : total;
  for (let index = 0; index < completed; index++) {
    repo.insertFileOperation({
      caseId: evidence.caseId,
      evidenceId: evidence.id,
      id: randomUUID(),
      nodeId: String(index),
      sourcePath: evidence.sourcePath,
      displayPath: 'fixture/' + index,
      mode: 'export',
      state: 'failed',
      error: 'synthetic storage benchmark',
      startedAt: createdAt,
      finishedAt: createdAt,
      baseline,
      batch: { id, index, total },
    });
  }
  const result: BatchResult = {
    state: completed < total ? 'cancelled' : 'failed',
    items: [],
    completed,
    total,
    succeeded: 0,
    failed: completed,
    cancelled: 0,
  };
  ledger.finish(result);
  const write = performance.now();
  const header = { batchId: id, ...result };
  const manifest = await output.manifest(
    await output.prepare(root, id, []),
    { ...header, formatVersion: '2.0', baseline },
    [],
    ledger.sections(false, false),
  );
  const elapsed = performance.now() - write;
  const bytes = (await stat(manifest)).size;
  const pageStart = performance.now();
  const latencies: number[] = [];
  for (let page = 0; page < total / 100; page++) {
    const before = performance.now();
    const data = repo.exports.history(evidence, {
      operation: 'exports.items',
      id,
      evidenceId: evidence.id,
      section: 'items',
      page,
      pageSize: 100,
    });
    latencies.push(performance.now() - before);
    assert('items' in data && data.items.length === 100 && data.total === total);
    for (const [i, item] of data.items.entries()) {
      assert('index' in item && item.index === page * 100 + i);
      assert.equal(item.state, item.index < completed ? 'failed' : 'not-started');
    }
  }
  latencies.sort((a, b) => a - b);
  const metrics = {
    p95PageMs: latencies[Math.ceil(latencies.length * 0.95) - 1],
    total,
    bytes,
    saveMs: Math.round(write - start),
    streamMs: Math.round(elapsed),
    pagesMs: Math.round(performance.now() - pageStart),
    ...usage(),
  };
  if (total === 1000) {
    const old = await output.manifest(
      await output.prepare(root, randomUUID(), []),
      header,
      [],
      ledger.sections(true, false),
    );
    console.log({ legacyBytes: (await stat(old)).size });
    const v2 = JSON.parse(await readFile(manifest, 'utf8'));
    const v1 = JSON.parse(await readFile(old, 'utf8'));
    assert.equal(v2.formatVersion, '2.0');
    for (const item of v2.items) {
      assert.equal(item.operation.baselineRef, 'root');
      delete item.operation.baselineRef;
      item.operation.baseline = v2.baseline;
    }
    assert.deepEqual(v2.items, v1.items);
  }
  console.log(metrics);
}
try {
  try {
    repo.insertCase({ id: evidence.caseId, name: 'synthetic', createdAt });
    repo.insertEvidence(evidence);
    for (const total of [10000, 20000, 100000, 1000]) await run(total);
    for (let i = 0; i < 100; i++) {
      const caseId = i === 0 ? evidence.caseId : randomUUID();
      if (i !== 0) repo.insertCase({ id: caseId, name: '合成案件 ' + i, createdAt });
      for (let j = 0; j < (i === 0 ? 49 : 50); j++) {
        const name = 'synthetic-' + j + '.raw',
          sourcePath = join(root, 'synthetic', caseId, name);
        repo.insertEvidence({
          id: randomUUID(),
          caseId,
          name,
          kind: 'native',
          sourcePath,
          createdAt,
          sourceFingerprint: {
            path: sourcePath,
            kind: 'file',
            device: '0',
            fileId: String(i * 50 + j),
            size: '1073741824',
            mtimeNs: '1234567890123456789',
            capturedAt: createdAt,
            origin: 'registered',
          },
        });
      }
    }
  } finally {
    repo.close();
  }
  const app = await createApplication({ repoRoot: resolve('.'), dataRoot: dir });
  try {
    // Include one real lifecycle task in both responses, with no source reads.
    const close = await app.invoke({ operation: 'cases.close', caseId: evidence.caseId });
    assert(close.ok);
    for (const request of [
      { operation: 'workspace.get', includeStatic: false, taskDetails: false },
      { operation: 'workspace.cases' },
      { operation: 'workspace.caseData', caseId: evidence.caseId },
      { operation: 'tasks.list' },
    ] satisfies AppRequest[]) {
      const times: number[] = [];
      let size = 0;
      for (let i = 0; i < 25; i++) {
        const start = performance.now();
        const result = await app.invoke(request);
        if (i >= 5) times.push(performance.now() - start);
        assert(result.ok);
        if (i === 0) size = Buffer.byteLength(JSON.stringify(result.data));
      }
      times.sort((a, b) => a - b);
      console.log(request.operation, {
        size,
        medianMs: (times[9] + times[10]) / 2,
        p95Ms: times[18],
      });
    }
  } finally {
    await app.close();
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
