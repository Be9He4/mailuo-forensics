import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { ReportFileAdapter } from '@adapters/report-file';
import { standaloneCollectorReceiptSchema } from '@contracts';
import type { BundlePort } from '@domain/ports';
import { AcquisitionService } from '@modules/acquisition/src/service';
import { BundleImportService } from '@modules/acquisition/src/bundle';
import { buildSyntheticCollector } from './collector-fixture';
import { digest } from './bundle-fixture';

let root: string;
let collector: Awaited<ReturnType<typeof buildSyntheticCollector>>;
let validSource: string;
const now = () => '2030-01-02T00:00:00.000Z'; // Deliberately different from field time.
const expectedStart = '2026-11-30T09:00:00.123456789+08:00';
const expectedEnd = '2026-11-30T09:00:01.123456789+08:00';

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'standalone-collector-'));
  collector = await buildSyntheticCollector(join(root, 'kit'));
  validSource = join(root, 'canonical-package');
  const result = await collector.invoke([
    'collect',
    '--out-dir',
    validSource,
    '--days',
    '9',
    '--attachments',
    '--evtx',
  ]);
  expect(result.code, result.stderr).toBe(0);
}, 120_000);
afterAll(async () => {
  if (root) await rm(root, { force: true, recursive: true });
});

const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
function directoryPort(workspace: string): BundlePort {
  return {
    async open(caseId, id, source) {
      const destination = join(workspace, caseId, id);
      return {
        destination,
        issues: [],
        async enumerate() {
          const files = await readdir(source, { recursive: true, withFileTypes: true });
          return Promise.all(
            files
              .filter((d) => d.isFile())
              .map(async (d) => {
                const path = join(d.parentPath, d.name);
                const rel = relative(source, path).split(sep).join('/');
                return {
                  relativePath: rel,
                  nodeId: path,
                  size: String((await readFile(path)).length),
                  readable: true,
                };
              }),
          );
        },
        async copy(file) {
          const target = join(destination, ...file.relativePath.split('/'));
          const original = await readFile(file.nodeId);
          await mkdir(dirname(target), { recursive: true });
          await writeFile(target, original, { flag: 'wx' });
          return { destination: target, sha256: digest(original), bytes: String(original.length) };
        },
        async text(path) {
          return text.decode(await readFile(path));
        },
        async close() {},
      };
    },
  };
}
function services(workspace: string) {
  const repo = new SqliteWorkspaceRepository(workspace);
  const acquisition = new AcquisitionService(repo, new ReportFileAdapter(), randomUUID, now);
  const importer = new BundleImportService(
    repo,
    directoryPort(workspace),
    acquisition,
    randomUUID,
    now,
  );
  return { repo, importer, acquisition };
}

describe('standalone collector executable with synthetic protocol peer', () => {
  it('describes the pinned peer and fails closed on wrong pin, invalid options and output conflicts', async () => {
    const desc = await collector.invoke(['--describe']);
    expect(desc.code).toBe(0);
    expect(JSON.parse(desc.stdout).descriptor.capabilities.responseActions).toBe(false);
    const nonempty = join(root, 'not-empty');
    await mkdir(nonempty);
    await writeFile(join(nonempty, 'keep'), 'do not overwrite');
    for (const out of [nonempty, join(root, 'kit'), join(root, 'kit', 'child')]) {
      expect((await collector.invoke(['--out-dir', out])).code).toBe(1);
    }
    expect(await readFile(join(nonempty, 'keep'), 'utf8')).toBe('do not overwrite');
    for (const extra of [
      ['--days', '0'],
      ['--days', '4294967296'],
      ['--evtx'],
      ['--days', '1', '--days', '2'],
      ['--response'],
    ]) {
      expect((await collector.invoke(['--out-dir', join(root, 'invalid'), ...extra])).code).toBe(2);
    }
    expect(await readdir(root)).not.toContain('invalid');
    await writeFile(
      collector.manifest,
      JSON.stringify({
        ...collector.pin,
        worker: { ...collector.pin.worker, sha256: '0'.repeat(64) },
      }),
    );
    try {
      expect(await collector.invoke(['--out-dir', join(root, 'pin-rejected')])).toMatchObject({
        code: 1,
        stderr: expect.stringMatching(/SHA-256 mismatch/),
      });
      expect(await readdir(root)).not.toContain('pin-rejected');
    } finally {
      await writeFile(collector.manifest, JSON.stringify(collector.pin));
    }
  });

  it('publishes its four terminal receipt states and refuses authoritative mismatches', async () => {
    const outcomes = [
      ['complete', 'succeeded', 0, 0],
      ['partial', 'partial', 3, 7],
      ['failed', 'failed', 1, 1],
      ['cancelled', 'cancelled', 130, 1],
      ['wrong-authority', 'failed', 1, 0],
    ] as const;
    for (const [scenario, outcome, code, exitCode] of outcomes) {
      const dir = join(root, 'out-' + scenario);
      await mkdir(dir); // Existing empty directories are valid.
      const result = await collector.invoke(['collect', '--out-dir', dir], scenario);
      expect(result.code, result.stderr).toBe(code);
      const receipt = standaloneCollectorReceiptSchema.parse(JSON.parse(result.stdout));
      expect(receipt).toMatchObject({ outcome, exitCode });
      expect(await readFile(join(dir, 'stderr.log'), 'utf8')).toBe('synthetic stderr\r\n');
      expect(await collector.invoke(['--verify-bundle', dir])).toMatchObject({ code: 0 });
      if (outcome === 'failed' || outcome === 'cancelled') {
        expect(await readdir(dir)).not.toContain('report.json');
        expect(await readdir(dir)).not.toContain('diagnostics.json');
      } else {
        expect(receipt).toMatchObject({ startedAt: expectedStart, finishedAt: expectedEnd });
      }
    }
    expect(
      JSON.parse((await collector.invoke(['--verify-bundle', validSource])).stdout).options,
    ).toEqual({ days: 9, attachments: true, evtx: true });
  });
});

describe('collector package → AcquisitionService and existing SQLite', () => {
  it('binds raw report, native manifest, exact times and sidecar; survives reopen', async () => {
    const workspace = join(root, 'db');
    const caseId = randomUUID();
    let db = services(workspace);
    try {
      db.repo.insertCase({ id: caseId, name: '合成现场', createdAt: now() });
      const record = db.importer.create(caseId, validSource);
      const imported = await db.importer.run(record, new AbortController().signal, () => {});
      expect(imported).toMatchObject({ state: 'complete', manifestState: 'verified' });
      const source = await readFile(join(validSource, 'report.json'));
      expect(db.acquisition.reader.raw(caseId, imported.reportId!)).toMatchObject({
        raw: source.toString('utf8'),
        record: {
          started: expectedStart,
          finished: expectedEnd,
          importedAt: now(),
          sha256: digest(source),
        },
      });
      expect(
        db.repo
          .listAttachments(caseId, record.id, 0, 30, 'verified')
          .items.map(({ relativePath }) => relativePath),
      ).toEqual(
        expect.arrayContaining([
          'report.json',
          'diagnostics.json',
          'worker-manifest_sha256.txt',
          'evidence/中文 空格.txt',
          'evtx/System.evtx',
        ]),
      );
      db.repo.close();
      db = services(workspace);
      const loaded = db.importer.get(caseId, record.id);
      expect(loaded.run).toMatchObject({
        origin: 'standalone',
        collectorReceipt: {
          startedAt: expectedStart,
          finishedAt: expectedEnd,
          options: { days: 9 },
        },
        diagnostics: { sources: [{ sourceId: 'synthetic', recordCount: '18446744073709551615' }] },
      });
      expect(db.acquisition.get(caseId, imported.reportId!).report.processes).toEqual([
        { pid: 42, name: 'synthetic', memory_kb: '18446744073709551615' },
      ]);
    } finally {
      db.repo.close();
    }
  });
  it('does not import tampered report, sidecar, native attachment or missing receipt', async () => {
    const { cp } = await import('node:fs/promises');
    const db = services(join(root, 'reject-db'));
    const caseId = randomUUID();
    try {
      db.repo.insertCase({ id: caseId, name: '合成', createdAt: now() });
      for (const [i, name] of [
        'report.json',
        'diagnostics.json',
        'evidence/中文 空格.txt',
        'collector-receipt.json',
      ].entries()) {
        const dir = join(root, 'tampered-' + i);
        await cp(validSource, dir, { recursive: true });
        const path = join(dir, name);
        if (name === 'collector-receipt.json') await unlink(path);
        else await writeFile(path, 'tampered');
        expect(await collector.invoke(['--verify-bundle', dir])).toMatchObject({ code: 1 });
        const bad = await db.importer.run(
          db.importer.create(caseId, dir),
          new AbortController().signal,
          () => {},
        );
        expect(bad).toMatchObject({ state: 'failed', manifestState: 'failed' });
        expect(bad.reportId).toBeUndefined();
        expect(bad.issues.length).toBeGreaterThan(0);
      }
      const missing = join(root, 'missing-diagnostics');
      await cp(validSource, missing, { recursive: true });
      await unlink(join(missing, 'diagnostics.json'));
      expect(await collector.invoke(['--verify-bundle', missing])).toMatchObject({ code: 1 });
      const missingRecord = await db.importer.run(
        db.importer.create(caseId, missing),
        new AbortController().signal,
        () => {},
      );
      expect(missingRecord).toMatchObject({ state: 'failed' });
      expect(
        db.repo.listAttachments(caseId, missingRecord.id, 0, 20, 'missing').items,
      ).toMatchObject([{ relativePath: 'diagnostics.json' }]);

      // Recompute the outer manifest and receipt to simulate a coherent edit that
      // still disagrees with the Worker authority recorded in stdout.
      const forged = join(root, 'forged-authority');
      await cp(validSource, forged, { recursive: true });
      const modified = (await readFile(join(forged, 'report.json'), 'utf8')).replace(
        'synthetic"',
        'substituted"',
      );
      const receiptPath = join(forged, 'collector-receipt.json');
      const receipt = standaloneCollectorReceiptSchema.parse(
        JSON.parse(await readFile(receiptPath, 'utf8')),
      );
      const reportRef = receipt.artifacts.find((item) => item.relativePath === 'report.json')!;
      const prior = `report.json\t${reportRef.sizeBytes}\t${reportRef.sha256}`;
      Object.assign(reportRef, {
        sizeBytes: String(Buffer.byteLength(modified)),
        sha256: digest(modified),
      });
      const manifestPath = join(forged, 'manifest_sha256.txt');
      const manifest = (await readFile(manifestPath, 'utf8')).replace(
        prior,
        `report.json\t${reportRef.sizeBytes}\t${reportRef.sha256}`,
      );
      Object.assign(
        receipt.artifacts.find((item) => item.relativePath === 'manifest_sha256.txt')!,
        { sizeBytes: String(Buffer.byteLength(manifest)), sha256: digest(manifest) },
      );
      await writeFile(join(forged, 'report.json'), modified);
      await writeFile(manifestPath, manifest);
      await writeFile(receiptPath, JSON.stringify(receipt));
      expect(await collector.invoke(['--verify-bundle', forged])).toMatchObject({
        code: 1,
        stderr: expect.stringMatching(/does not match authoritative/),
      });
      const forgedRecord = await db.importer.run(
        db.importer.create(caseId, forged),
        new AbortController().signal,
        () => {},
      );
      expect(forgedRecord.issues.join('')).toMatch(/Worker 权威摘要不一致/);
      const failed = join(root, 'not-importable');
      expect((await collector.invoke(['--out-dir', failed], 'failed')).code).toBe(1);
      const record = await db.importer.run(
        db.importer.create(caseId, failed),
        new AbortController().signal,
        () => {},
      );
      expect(record.state).toBe('failed');
      expect(record.issues.join('')).toMatch(/未发布可导入报告/);
      expect(db.repo.listAcquisitions()).toEqual([]);
    } finally {
      db.repo.close();
    }
  });
});
