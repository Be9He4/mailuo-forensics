import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LocalDirectoryAdapter } from '@adapters/local-directory';
import { AppError } from '@domain/errors';
import { EvidenceService } from '@modules/evidence/src/service';
import { BookmarkService } from '@modules/cases/src/bookmarks';
import { SearchService } from '@modules/search/src/service';
import { TaskService } from '@modules/tasks/src/service';
import type { BookmarkFileIdentity, FileRecord, Preview, SourceFingerprint } from '@contracts';

const now = () => '2026-11-18T00:00:00.000Z';
const target = { kind: 'file', nodeId: 'node' } as const;
const file: BookmarkFileIdentity = {
  nodeId: target.nodeId,
  name: 'sample',
  displayPath: '/sample',
  size: '1',
  modifiedAt: now(),
  deleted: false,
};
const node: FileRecord = {
  path: target.nodeId,
  name: file.name,
  kind: 'file',
  readable: true,
  size: file.size,
  modifiedAt: file.modifiedAt,
  deleted: false,
};
const preview: Preview = {
  path: target.nodeId,
  size: '1',
  offset: '0',
  bytesRead: 1,
  hex: '61',
  text: 'a',
  binary: false,
  truncated: false,
};
const fingerprint: SourceFingerprint = {
  path: 'synthetic.img',
  kind: 'file',
  device: 'device',
  fileId: 'original',
  size: '1',
  mtimeNs: '0',
  capturedAt: now(),
  origin: 'registered',
};
let root: string;
let repo: SqliteWorkspaceRepository;
let native: NativeEvidenceAdapter;
let evidence: EvidenceService;
let bookmarks: BookmarkService;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mailuo-bookmarks-unit-'));
  repo = new SqliteWorkspaceRepository(root);
  native = new NativeEvidenceAdapter(root, 'not-started');
  evidence = new EvidenceService(repo, new LocalDirectoryAdapter(root), randomUUID, now, native);
  const searches = new SearchService(
    repo,
    evidence,
    {
      search: async () => {
        throw new Error('unexpected search');
      },
      searchPage: async () => {
        throw new Error('unexpected search page');
      },
      locateSearch: async () => {
        throw new Error('unexpected search location');
      },
    },
    new TaskService(randomUUID, now),
    randomUUID,
    now,
    {},
  );
  bookmarks = new BookmarkService(repo, evidence, searches, native, randomUUID, now);
  for (const caseId of ['first', 'second']) {
    repo.insertCase({ id: caseId, name: caseId, createdAt: now() });
    repo.insertEvidence({
      id: caseId + '-source',
      caseId,
      name: 'Source',
      sourcePath: fingerprint.path,
      sourceFingerprint: fingerprint,
      kind: 'native',
      createdAt: now(),
    });
  }
});
afterEach(() => {
  repo.close();
  rmSync(root, { recursive: true, force: true });
});
const save = (caseId: string, note: string) =>
  bookmarks.save({
    operation: 'bookmarks.save',
    caseId,
    evidenceId: caseId + '-source',
    target,
    note,
  });

it('keeps original notes on duplicate saves and separates identical node IDs by case', async () => {
  vi.spyOn(native, 'bookmarkFile').mockResolvedValue({ file, node, preview });
  const first = await save('first', 'original');
  expect(await save('first', 'replacement')).toEqual(first);
  const second = await save('second', 'other case');
  expect(second.id).not.toBe(first.id);
  expect(bookmarks.list('first')).toEqual([first]);
  expect(bookmarks.list('second')).toEqual([second]);
  await expect(bookmarks.locate('second', 'second-source', first.id)).rejects.toMatchObject({
    code: 'BOOKMARK_NOT_FOUND',
  });
});

it('blocks a changed source before native lookup and keeps the saved bookmark', async () => {
  const lookup = vi.spyOn(native, 'bookmarkFile').mockResolvedValue({ file, node, preview });
  const saved = await save('first', 'keep');
  const source = evidence.require('first-source');
  vi.spyOn(evidence, 'prepared').mockResolvedValue({
    ...source,
    sourceFingerprint: { ...fingerprint, fileId: 'replacement' },
  });
  lookup.mockClear();
  await expect(bookmarks.locate('first', 'first-source', saved.id)).rejects.toMatchObject({
    code: 'BOOKMARK_SOURCE_CHANGED',
  });
  expect(lookup).not.toHaveBeenCalled();
  expect(bookmarks.list('first')).toEqual([saved]);
});

it('passes the saved file identity to the native lookup and preserves a rejected bookmark', async () => {
  const lookup = vi.spyOn(native, 'bookmarkFile').mockResolvedValueOnce({ file, node, preview });
  const saved = await save('first', 'keep');
  lookup.mockRejectedValueOnce(new AppError('BOOKMARK_SOURCE_CHANGED', 'fixture replacement'));
  await expect(bookmarks.locate('first', 'first-source', saved.id)).rejects.toMatchObject({
    code: 'BOOKMARK_SOURCE_CHANGED',
  });
  expect(lookup).toHaveBeenLastCalledWith(
    evidence.require('first-source'),
    file.nodeId,
    saved.file,
  );
  expect(bookmarks.list('first')).toEqual([saved]);
});
