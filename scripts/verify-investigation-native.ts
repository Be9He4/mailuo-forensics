/** Real pinned LovelyCarve CLI; no user evidence or test peer. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type {
  AppRequest,
  CaseRecord,
  CaseBookmark,
  EvidenceRecord,
  InvestigationDocument,
  InvestigationLanding,
  SearchHit,
  SearchPage,
  TaskRecord,
  TimelinePage,
} from '@contracts';
import { createApplication } from '@application';
import { waitFileTask } from './verify-file-operations';

const root = await mkdtemp(join(tmpdir(), 'mailuo-ex03-native-'));
const image = join(root, 'synthetic-ntfs.img');
await cp('third-party/LovelyCarve/src-tauri/vendor/ntfs/testdata/testfs1', image);
const hash = async () =>
  createHash('sha256')
    .update(await readFile(image))
    .digest('hex');
const original = await hash();
const options = { dataRoot: join(root, 'workspace'), repoRoot: resolve('.') };
let app = await createApplication(options);
async function call<T>(request: AppRequest) {
  const response = await app.invoke(request);
  assert(response.ok, response.ok ? '' : JSON.stringify(response.error));
  return response.data as T;
}
async function task(request: AppRequest) {
  const { id } = await call<TaskRecord>(request);
  const result = await waitFileTask(app, id);
  assert.equal(result.state, 'succeeded', result.error);
  return id;
}
try {
  const { id: caseId } = await call<CaseRecord>({ operation: 'cases.create', name: 'EX03 NTFS' });
  const { id: evidenceId } = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId,
    path: image,
  });
  await task({ operation: 'timeline.build', evidenceId });
  const events = await call<TimelinePage>({
    operation: 'timeline.page',
    evidenceId,
    filter: { kind: 'file' },
    page: 0,
    pageSize: 100,
  });
  const event = events.items.find((x) => x.content.includes('/1000-bytes-file'));
  assert(event?.nodeId);
  const add = (
    target: Extract<AppRequest, { operation: 'investigation.change' }>['change'] & { kind: 'add' },
  ) => call<InvestigationDocument>({ operation: 'investigation.change', caseId, change: target });
  await add({
    kind: 'add',
    target: {
      kind: 'timeline-event',
      evidenceId,
      eventId: event.id,
      eventKind: event.kind,
      epochSeconds: event.epochSeconds,
    },
  });
  const searchId = await task({
    operation: 'searches.start',
    evidenceId,
    mode: 'name',
    query: '1000-bytes-file',
    encoding: 'UTF-8',
  });
  const page = await call<SearchPage>({
    operation: 'searches.page',
    searchId,
    cursor: null,
    pageSize: 30,
  });
  const hit = page.items.find((x) => x.nodeId === event.nodeId);
  assert(hit);
  await add({ kind: 'add', target: { kind: 'search-hit', evidenceId, searchId, hit: hit.id } });
  await add({ kind: 'add', target: { kind: 'file', evidenceId, nodeId: hit.nodeId } });
  const bookmark = await call<CaseBookmark>({
    operation: 'bookmarks.save',
    caseId,
    evidenceId,
    target: { kind: 'file', nodeId: hit.nodeId },
    note: '',
  });
  await add({ kind: 'add', target: { kind: 'bookmark', evidenceId, bookmarkId: bookmark.id } });
  const source = join(root, 'synthetic-folder');
  const content = 'prefix\nEX03-EXACT-MATCH\nend';
  await mkdir(source);
  await writeFile(join(source, 'match.txt'), content);
  const folder = await call<EvidenceRecord>({
    operation: 'evidence.addNative',
    caseId,
    path: source,
  });
  const contentId = await task({
    operation: 'searches.start',
    evidenceId: folder.id,
    mode: 'content',
    query: 'EX03-EXACT-MATCH',
    encoding: 'UTF-8',
  });
  const contentPage = await call<SearchPage>({
    operation: 'searches.page',
    searchId: contentId,
    cursor: null,
    pageSize: 30,
  });
  const contentHit = contentPage.items.find((item) => item.name === 'match.txt');
  assert(contentHit);
  assert.equal(contentHit.offset, '7');
  const { items } = await add({
    kind: 'add',
    target: { kind: 'search-hit', evidenceId: folder.id, searchId: contentId, hit: contentHit.id },
  });

  await app.close();
  app = await createApplication(options);
  for (const item of items) {
    const landing = await call<InvestigationLanding>({
      operation: 'investigation.locate',
      caseId,
      itemId: item.id,
    });
    if (landing.kind === 'search-hit') {
      const expected: SearchHit = landing.evidenceId === folder.id ? contentHit : hit;
      assert.equal(landing.hit.node.path, expected.nodeId);
      assert.equal(landing.hit.matchOffset, expected.offset);
      assert.equal(landing.hit.matchLength, expected.length);
    } else if (landing.kind === 'timeline-event') {
      assert.deepEqual(landing.event, event);
    } else if (landing.kind === 'file') {
      assert.equal(landing.node.path, hit.nodeId);
      assert.equal(landing.node.size, '1000');
      assert.equal(landing.preview?.bytesRead, 1000);
    } else assert.fail('unexpected native source kind');
  }
  assert.equal(await hash(), original);
  assert.equal(await readFile(join(source, 'match.txt'), 'utf8'), content);
  console.log(
    'EX03 pinned CLI: reopened exact NTFS timeline event, name/content hits, file and bookmark; source SHA-256 unchanged.',
  );
} finally {
  await app.close();
  await rm(root, { recursive: true, force: true });
}
