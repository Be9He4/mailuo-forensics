import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtemp, mkdir, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { parseBundleManifest, bundlePath } from '../packages/modules/acquisition/src/manifest';
import { BundleImportService } from '../packages/modules/acquisition/src/bundle';
import { AcquisitionService } from '../packages/modules/acquisition/src/service';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import type { BundlePort, BundleSession } from '@domain/ports';
import { syntheticReport } from './report-fixture';
import { digest } from './bundle-fixture';
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function fixture(
  options: {
    missingManifest?: boolean;
    badWarnings?: boolean;
    copyFailure?: boolean;
    warnings?: string[];
    enumIssue?: boolean;
  } = {},
) {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-bundle-unit-'));
  roots.push(root);
  const repo = new SqliteWorkspaceRepository(root);
  const caseId = randomUUID();
  repo.insertCase({ id: caseId, name: 'Synthetic', createdAt: 'now' });
  const bytes = new Map<string, string>([
    ['report.json', JSON.stringify(syntheticReport())],
    [
      'export_warnings.json',
      options.badWarnings ? 'null' : JSON.stringify({ warnings: options.warnings ?? [] }),
    ],
    ['inside.txt', 'synthetic bytes'],
  ]);
  const manifest =
    '文件\t大小\tSHA256\n' +
    [...bytes].map(([p, b]) => `${p}\t${Buffer.byteLength(b)}\t${digest(b)}`).join('\n');
  if (!options.missingManifest) bytes.set('manifest_sha256.txt', manifest);
  const close = vi.fn(async () => {}),
    copy = vi.fn(async (file: any, signal: AbortSignal) => {
      if (signal.aborted) throw new Error('cancelled');
      if (options.copyFailure && file.relativePath === 'inside.txt')
        throw new Error('controlled copy failure');
      const b = bytes.get(file.relativePath)!;
      return {
        destination: file.relativePath,
        bytes: String(Buffer.byteLength(b)),
        sha256: digest(b),
      };
    });
  const session: BundleSession = {
    destination: 'synthetic-output',
    issues: options.enumIssue ? ['nested enumeration failed'] : [],
    enumerate: async () =>
      [...bytes].map(([p, b]) => ({
        relativePath: p,
        nodeId: p,
        size: String(Buffer.byteLength(b)),
        readable: true,
      })),
    copy,
    text: async (p) => bytes.get(p)!,
    close,
  };
  const io: BundlePort = { open: async () => session };
  const reports = new AcquisitionService(
    repo,
    { read: async (p) => ({ raw: bytes.get(p)!, name: p, sha256: digest(bytes.get(p)!) }) },
    randomUUID,
    () => new Date().toISOString(),
  );
  const service = new BundleImportService(repo, io, reports, randomUUID, () =>
    new Date().toISOString(),
  );
  return { repo, root, caseId, service, copy, close, bytes };
}
describe('bundle manifest and import outcomes', () => {
  it('reads BOM/CRLF, preserves huge decimal sizes, and normalizes relative Windows separators', () => {
    const parsed = parseBundleManifest(
      '\uFEFFheading\r\n文件\t大小\tSHA256\r\n中文\\a.txt\t18446744073709551615\t' +
        'A'.repeat(64) +
        '\r\n',
    );
    expect(parsed.issues).toEqual([]);
    expect(parsed.entries[0]).toMatchObject({
      key: '中文/a.txt',
      size: '18446744073709551615',
      sha256: 'a'.repeat(64),
    });
  });
  it('records malformed and case-insensitive duplicate entries instead of picking a winner', () => {
    const p = parseBundleManifest(
      '文件\t大小\tSHA256\na.txt\t0\t' +
        '0'.repeat(64) +
        '\nA.txt\t0\t' +
        '0'.repeat(64) +
        '\n../out\t1\t\nempty\t2\t\n',
    );
    expect(p.entries).toHaveLength(4);
    expect(p.entries.every((e) => e.error)).toBe(true);
  });
  it('refuses paths outside the source or Windows stream/device names', () => {
    for (const p of [
      '../x',
      'a/../x',
      'C:\\x',
      '/x',
      '\\\\host\\x',
      'a:b',
      'a//b',
      'NUL.txt',
      'a.',
      'x\u0000y',
    ])
      expect(() => bundlePath(p), p).toThrow();
    expect(bundlePath('正常/文件.txt')).toBe('正常/文件.txt');
  });
  it('keeps the valid report if manifest is missing, marks imported files unlisted', async () => {
    const f = await fixture({ missingManifest: true });
    try {
      const result = await f.service.run(
        f.service.create(f.caseId, 'synthetic'),
        new AbortController().signal,
        () => {},
      );
      expect(result.state).toBe('partial');
      expect(result.reportId).toBeTruthy();
      expect(result.manifestState).toBe('missing');
      expect(f.repo.listAttachments(f.caseId, result.id, 0, 100, 'unlisted').total).toBe(3);
      expect(f.close).toHaveBeenCalledTimes(1);
    } finally {
      f.repo.close();
    }
  });
  it('separates native warnings and malformed warning files from manifest verification', async () => {
    for (const options of [
      { warnings: ['reported by native'] },
      { badWarnings: true },
      { enumIssue: true },
    ]) {
      const f = await fixture(options);
      try {
        const result = await f.service.run(
          f.service.create(f.caseId, 'synthetic'),
          new AbortController().signal,
          () => {},
        );
        expect(result.state).toBe('partial');
        expect(result.manifestState).toBe('verified');
        expect(result.reportId).toBeTruthy();
      } finally {
        f.repo.close();
      }
    }
  });
  it('records copy failure without retrying and retains the valid report', async () => {
    const f = await fixture({ copyFailure: true });
    try {
      const result = await f.service.run(
        f.service.create(f.caseId, 'synthetic'),
        new AbortController().signal,
        () => {},
      );
      expect(result.state).toBe('partial');
      expect(result.reportId).toBeTruthy();
      expect(f.copy.mock.calls.filter(([file]) => file.relativePath === 'inside.txt')).toHaveLength(
        1,
      );
      expect(f.repo.listAttachments(f.caseId, result.id, 0, 100, 'failed').total).toBe(1);
    } finally {
      f.repo.close();
    }
  });
  it('preserves readable files with malformed or duplicate expectations and checks a listed manifest itself', async () => {
    for (const mode of ['bad-hash', 'duplicate', 'manifest-self']) {
      const f = await fixture();
      try {
        let manifest = f.bytes.get('manifest_sha256.txt')!;
        if (mode === 'bad-hash')
          manifest = manifest.replace(/inside\.txt\t[^\n]+/, 'inside.txt\tbad-size\t');
        if (mode === 'duplicate') manifest += '\ninside.txt\t15\t' + '0'.repeat(64);
        if (mode === 'manifest-self') manifest += '\nmanifest_sha256.txt\t0\t' + '0'.repeat(64);
        f.bytes.set('manifest_sha256.txt', manifest);
        const result = await f.service.run(
          f.service.create(f.caseId, 'synthetic'),
          new AbortController().signal,
          () => {},
        );
        expect(result.state).toBe('partial');
        const row = f.repo
          .listAttachments(f.caseId, result.id, 0, 100, 'mismatch')
          .items.find(
            (x) =>
              x.relativePath === (mode === 'manifest-self' ? 'manifest_sha256.txt' : 'inside.txt'),
          );
        expect(row?.destination).toBeTruthy();
        expect(row?.actualSha256).toBeTruthy();
        if (mode === 'duplicate') expect(row?.expectedSha256).toBeNull();
      } finally {
        f.repo.close();
      }
    }
  });
  it('cancels without publishing full success and releases the owned session', async () => {
    const f = await fixture();
    try {
      const signal = new AbortController();
      signal.abort();
      const r = await f.service.run(
        f.service.create(f.caseId, 'synthetic'),
        signal.signal,
        () => {},
      );
      expect(r.state).toBe('cancelled');
      expect(f.copy).not.toHaveBeenCalled();
      expect(f.close).toHaveBeenCalledTimes(1);
    } finally {
      f.repo.close();
    }
  });
});
describe('schema v6 migration and recovery', () => {
  it('backs up committed v5 WAL and preserves reports, then marks unfinished imports interrupted', async () => {
    const f = await fixture();
    const pending = f.service.create(f.caseId, 'synthetic');
    f.repo.close();
    const writer = new DatabaseSync(join(f.root, 'workspace.sqlite'));
    writer.exec(
      'DROP TABLE task_runs;DROP TABLE collection_jobs;DROP TABLE acquisition_runs;DROP TABLE acquisition_attachments;DROP TABLE acquisition_bundles;ALTER TABLE cases DROP COLUMN archivedAt;ALTER TABLE evidence DROP COLUMN detachedAt;PRAGMA user_version=5;PRAGMA journal_mode=WAL;PRAGMA wal_autocheckpoint=0;',
    );
    writer
      .prepare('INSERT INTO acquisitions VALUES(?,?,?,?)')
      .run('old', f.caseId, JSON.stringify({ id: 'old', caseId: f.caseId }), 'EXACT OLD RAW');
    let migrated: SqliteWorkspaceRepository | undefined;
    try {
      migrated = new SqliteWorkspaceRepository(f.root);
      expect(writer.prepare('PRAGMA user_version').get()?.user_version).toBe(10);
      const backups = (await readdir(f.root)).filter((n) => n.startsWith('workspace.v5-backup-'));
      expect(backups).toHaveLength(1);
      const snapshot = new DatabaseSync(join(f.root, backups[0]), { readOnly: true });
      try {
        expect(snapshot.prepare('SELECT raw FROM acquisitions').get()?.raw).toBe('EXACT OLD RAW');
        expect(snapshot.prepare('PRAGMA user_version').get()?.user_version).toBe(5);
      } finally {
        snapshot.close();
      }
      migrated.saveBundle(pending);
      migrated.close();
      migrated = new SqliteWorkspaceRepository(f.root);
      expect(migrated.getBundle(f.caseId, pending.id)?.state).toBe('interrupted');
      expect(
        (await readdir(f.root)).filter((n) => n.startsWith('workspace.v5-backup-')),
      ).toHaveLength(1);
    } finally {
      migrated?.close();
      writer.close();
    }
  });
  it('rolls back schema v5 transaction when a new index conflicts', async () => {
    const f = await fixture();
    f.repo.close();
    const writer = new DatabaseSync(join(f.root, 'workspace.sqlite'));
    try {
      writer.exec(
        'DROP TABLE task_runs;DROP TABLE collection_jobs;DROP TABLE acquisition_runs;DROP TABLE acquisition_attachments;DROP TABLE acquisition_bundles;PRAGMA user_version=5;CREATE INDEX acquisition_bundles_report ON cases(name);',
      );
      expect(() => new SqliteWorkspaceRepository(f.root)).toThrow();
      expect(writer.prepare('PRAGMA user_version').get()?.user_version).toBe(5);
      expect(
        writer.prepare("SELECT name FROM sqlite_master WHERE name='acquisition_bundles'").get(),
      ).toBeUndefined();
    } finally {
      writer.close();
    }
  });
});
