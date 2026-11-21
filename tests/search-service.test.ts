import { it, expect } from 'vitest';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { SqliteWorkspaceRepository } from '@adapters/sqlite';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LocalDirectoryAdapter } from '@adapters/local-directory';
import { EvidenceService } from '@modules/evidence/src/service';
import { SearchService } from '@modules/search/src/service';
import { TaskService } from '@modules/tasks/src/service';
import type { NativeSearchPort } from '@domain/ports';
it('reports summary-save failure after native completion and leaves interrupted metadata for restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mailuo-search-save-'));
  const source = join(root, 'source'),
    workspace = join(root, 'workspace');
  await mkdir(source);
  await mkdir(workspace);
  const repository = new SqliteWorkspaceRepository(workspace),
    native = new NativeEvidenceAdapter(workspace, 'unused-fixture');
  const now = () => new Date().toISOString();
  const c = randomUUID(),
    e = randomUUID();
  repository.insertCase({ id: c, name: 'synthetic', createdAt: now() });
  const registered = await native.register(source);
  repository.insertEvidence({
    id: e,
    caseId: c,
    name: 'source',
    sourcePath: registered.root,
    sourceFingerprint: registered.sourceFingerprint,
    kind: 'native',
    createdAt: now(),
  });
  const evidence = new EvidenceService(
    repository,
    new LocalDirectoryAdapter(workspace),
    randomUUID,
    now,
    native,
  );
  const tasks = new TaskService(randomUUID, now);
  let committed = false;
  const fixture: NativeSearchPort = {
    async search(_e, run, _signal, progress) {
      progress('1', '2', '建立索引');
      expect(tasks.list()[0].progressUnit).toBe('entries');
      progress('1', '3', '搜索内容');
      expect(tasks.list()[0].progressUnit).toBe('files');
      committed = true;
      return { ...run, state: 'succeeded', summary: { fixture: true } };
    },
    async searchPage() {
      throw new Error('unused');
    },
    async locateSearch() {
      throw new Error('unused');
    },
  };
  const service = new SearchService(repository, evidence, fixture, tasks, randomUUID, now, {});
  const save = repository.saveSearch.bind(repository);
  let calls = 0;
  repository.saveSearch = (record) => {
    if (++calls > 1) throw new Error('synthetic database write failure');
    save(record);
  };
  try {
    const task = service.start(e, 'content', 'x', 'UTF-8');
    await tasks.close();
    expect(committed).toBe(true);
    expect(tasks.list()[0].state).toBe('failed');
    expect(tasks.list()[0].error).toMatch(/摘要保存失败.*原生命中可能已保存/);
    expect(repository.getSearch(task.id)?.state).toBe('running');
  } finally {
    repository.close();
    await native.close();
  }
  const reopened = new SqliteWorkspaceRepository(workspace);
  try {
    expect(reopened.listSearches(e)[0].state).toBe('failed');
    expect(reopened.listSearches(e)[0].error).toMatch(/重启/);
  } finally {
    reopened.close();
    expect(root.startsWith(join(tmpdir(), 'mailuo-search-save-'))).toBe(true);
    await rm(root, { recursive: true, force: true });
  }
});
