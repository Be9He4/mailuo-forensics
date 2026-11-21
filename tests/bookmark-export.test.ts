import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createApplication, type Application } from '@application';
import { seedBookmarkHandoff } from './fixtures/bookmark-handoff';

let root: string;
let app: Application;
let fixture: Awaited<ReturnType<typeof seedBookmarkHandoff>>;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mailuo-bookmark-export-'));
  fixture = await seedBookmarkHandoff(root);
  app = await createApplication({
    repoRoot: resolve('.'),
    dataRoot: fixture.dataRoot,
    cliPath: join(root, 'engine-not-installed'),
  });
});
afterEach(async () => {
  await app?.close();
  await rm(root, { recursive: true, force: true });
});
const exportList = (destination: string, bookmarkIds = [fixture.selected.id]) =>
  app.invoke({ operation: 'bookmarks.export', caseId: fixture.caseId, destination, bookmarkIds });

it('exports only the selected bookmark, as literal UTF-8, even after the source was detached', async () => {
  const destination = join(root, 'handoff.html');
  const reply = await exportList(destination, [fixture.selected.id, fixture.selected.id]);
  expect(reply).toMatchObject({ ok: true, data: { count: 1 } });
  const html = await readFile(destination, 'utf8');
  expect(html).toContain(
    '第一行：复核文件\n第二行：&lt;img src=x onerror=alert(1)&gt; &amp; 原样保留',
  );
  expect(html).toContain('交接演示 &lt;案件&gt;');
  expect(html).toContain('已移除登记 · 历史引用');
  expect(html).toContain('未重新核验原文件');
  expect(html).toContain(fixture.selected.id);
  expect(html).not.toContain(fixture.omitted.id);
  expect(html).not.toContain(fixture.foreign.id);
  expect(html).not.toContain(fixture.sourcePath);
  expect(html).not.toMatch(/<img|<script/);
});

it('rejects the entire selection when it includes a foreign or deleted bookmark', async () => {
  const destination = join(root, 'handoff.html');
  await expect(
    app.invoke({
      operation: 'bookmarks.remove',
      caseId: fixture.caseId,
      bookmarkId: fixture.omitted.id,
    }),
  ).resolves.toMatchObject({ ok: true });
  for (const missing of [fixture.foreign.id, fixture.omitted.id]) {
    await expect(exportList(destination, [fixture.selected.id, missing])).resolves.toMatchObject({
      ok: false,
      error: { code: 'BOOKMARK_SELECTION_CHANGED' },
    });
  }
  await expect(readFile(destination)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('rejects evidence destinations and existing output without changing either', async () => {
  const existing = join(root, 'existing.html');
  await writeFile(existing, 'original');
  await expect(exportList(existing)).resolves.toMatchObject({
    ok: false,
    error: { code: 'BOOKMARK_EXPORT_EXISTS' },
  });
  await expect(exportList(join(fixture.sourcePath, 'write.html'))).resolves.toMatchObject({
    ok: false,
    error: { code: 'EVIDENCE_WRITE' },
  });
  await expect(exportList(join(root, 'invalid.exe'))).resolves.toMatchObject({
    ok: false,
    error: { code: 'BOOKMARK_EXPORT_FORMAT' },
  });
  expect(await readdir(fixture.sourcePath)).toEqual(['sample.txt']);
  expect(await readFile(existing, 'utf8')).toBe('original');
});

it('keeps archived bookmarks readable but does not allow export', async () => {
  const destination = join(root, randomUUID() + '.html');
  await expect(
    app.invoke({ operation: 'cases.archive', caseId: fixture.caseId }),
  ).resolves.toMatchObject({ ok: true });
  await expect(
    app.invoke({ operation: 'bookmarks.list', caseId: fixture.caseId }),
  ).resolves.toMatchObject({
    ok: true,
    data: expect.arrayContaining([expect.objectContaining({ id: fixture.selected.id })]),
  });
  await expect(exportList(destination)).resolves.toMatchObject({
    ok: false,
    error: { code: 'CASE_ARCHIVED' },
  });
  await expect(readFile(destination)).rejects.toMatchObject({ code: 'ENOENT' });
});
