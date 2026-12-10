/** Real iOS decryptor and application. Oracles are separate plaintext fixtures. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, cp, rm, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { waitFileTask, findFile, verifyFileOperation } from './verify-file-operations';
const root = await mkdtemp(join(tmpdir(), 'mailuo-ios-040-')),
  workspace = join(root, 'workspace');
await mkdir(workspace);
const fixtures = resolve('third-party/LovelyCarve/src-tauri/vendor/ios-backup/tests/data');
const cli = resolve(
  process.env.MAILUO_LC_CLI ?? 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe',
);
const password = 'test-password-1234',
  wrong = 'MAILUO_WRONG_SECRET_040';
const sessions: LovelyCarveSession[] = [];
const application = () =>
  createApplication({
    dataRoot: workspace,
    repoRoot: resolve('.'),
    nativePort: new NativeEvidenceAdapter(workspace, cli, (exe, cwd) => {
      const s = new LovelyCarveSession(exe, { cwd });
      sessions.push(s);
      return s;
    }),
  });
const data = (r: any): any => {
  assert(r.ok, r.ok ? '' : JSON.stringify(r));
  return r.data;
};
async function files(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const x of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, x.name);
    if (x.isDirectory()) out.push(...(await files(p)));
    else out.push(p);
  }
  return out;
}
async function manifest(dir: string) {
  return Object.fromEntries(
    await Promise.all(
      (await files(dir)).map(async (p) => [
        p.slice(dir.length),
        createHash('sha256')
          .update(await readFile(p))
          .digest('hex'),
      ]),
    ),
  );
}
function oracle(dir: string) {
  const db = new DatabaseSync(join(dir, 'Manifest.db'), { readOnly: true });
  try {
    return db
      .prepare('SELECT fileID,domain,relativePath FROM Files WHERE flags=1')
      .all()
      .map((x) => ({
        id:
          typeof x.fileID === 'string'
            ? x.fileID
            : Buffer.from(x.fileID as Uint8Array).toString('utf8'),
        path: String(x.relativePath),
        domain: String(x.domain),
      }));
  } finally {
    db.close();
  }
}
let app = await application();
const checks: string[] = [];
const sources: { path: string; before: Record<string, string> }[] = [];
try {
  const c = data(
    await app.invoke({ operation: 'cases.create', name: 'iOS real-engine synthetic acceptance' }),
  );
  const plain = join(root, 'plain-backup');
  await cp(join(fixtures, 'plain-backup'), plain, { recursive: true });
  const pe = data(await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: plain }));
  const ps = data(await app.invoke({ operation: 'ios.status', evidenceId: pe.id }));
  assert(ps.isIos && !ps.encrypted && !ps.locked);
  const ordinary = join(root, 'ordinary');
  await mkdir(ordinary);
  const oe = data(
    await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: ordinary }),
  );
  assert.equal(data(await app.invoke({ operation: 'ios.status', evidenceId: oe.id })).isIos, false);
  await app.invoke({ operation: 'evidence.closeNative', evidenceId: pe.id });
  await app.invoke({ operation: 'evidence.closeNative', evidenceId: oe.id });
  checks.push('ordinary / plain / encrypted recognition');
  let remembered: any;
  for (const [encrypted, unencrypted] of [
    ['encrypted-backup', 'plain-backup'],
    ['no-size-encrypted', 'plain-backup'],
    ['streaming-encrypted', 'streaming-plain'],
  ]) {
    const source = join(root, encrypted),
      plain = join(root, unencrypted + '-oracle');
    await cp(join(fixtures, encrypted), source, { recursive: true });
    await cp(join(fixtures, unencrypted), plain, { recursive: true });
    sources.push({ path: source, before: await manifest(source) });
    const e = data(
      await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: source }),
    );
    const locked = data(await app.invoke({ operation: 'ios.status', evidenceId: e.id }));
    assert(locked.isIos && locked.encrypted && locked.locked && !locked.childAvailable);
    if (encrypted === 'encrypted-backup') {
      const failed = data(
        await app.invoke({ operation: 'ios.unlock', evidenceId: e.id, password: wrong }),
      );
      const t = await waitFileTask(app, failed.id);
      assert.equal(t.state, 'failed');
      assert.match(t.error!, /密码错误/);
      assert(!data(await app.invoke({ operation: 'ios.status', evidenceId: e.id })).childAvailable);
      data(
        await app.invoke({ operation: 'files.list', evidenceId: e.id, path: '', pageSize: 100 }),
      );
      checks.push('wrong password preserves healthy original session');
    }
    const task = data(await app.invoke({ operation: 'ios.unlock', evidenceId: e.id, password }));
    const done = await waitFileTask(app, task.id);
    assert.equal(done.state, 'succeeded', done.error);
    assert.equal(done.unlockResult!.view.kind, 'ios-unlocked');
    const view = done.unlockResult!.view;
    assert.notEqual(view.imageId, view.parentImageId);
    const repeated = data(
      await app.invoke({ operation: 'ios.unlock', evidenceId: e.id, password }),
    );
    assert.equal((await waitFileTask(app, repeated.id)).unlockResult!.view.id, view.id);
    const listed = oracle(plain);
    let sample: any;
    for (const expected of listed) {
      const bytes = await readFile(join(plain, expected.id.slice(0, 2), expected.id));
      const node = await findFile(app, e.id, expected.path.split('/').pop()!);
      assert.equal(node.size, String(bytes.length));
      assert(node.native?.view);
      assert.equal(node.native.view.kind, 'ios-unlocked');
      assert.equal(node.native.evidenceId, e.id);
      assert.equal(node.native.sourcePath, e.sourcePath);
      for (const offset of [0, Math.floor(bytes.length / 2)]) {
        const length = Math.min(1024, Math.max(1, bytes.length - offset));
        const p = data(
          await app.invoke({
            operation: 'files.preview',
            evidenceId: e.id,
            path: node.path,
            offset: String(offset),
            length,
          }),
        );
        assert.equal(p.hex, bytes.subarray(offset, offset + length).toString('hex'));
      }
      if (!sample || bytes.length > sample.bytes.length) sample = { node, bytes };
    }
    await verifyFileOperation(
      app,
      e.id,
      sample.node.path,
      sample.bytes,
      join(root, encrypted + '-export.bin'),
    );
    const history = data(
      await app.invoke({
        operation: 'files.operations',
        caseId: c.id,
        evidenceId: e.id,
        pageSize: 100,
      }),
    );
    assert(history.items.some((x: any) => x.result?.source.view.kind === 'ios-unlocked'));
    const name = data(
      await app.invoke({
        operation: 'searches.start',
        evidenceId: e.id,
        mode: 'name',
        query: sample.node.name,
        encoding: 'UTF-8',
      }),
    );
    assert.equal((await waitFileTask(app, name.id)).state, 'succeeded');
    const names = data(
      await app.invoke({
        operation: 'searches.page',
        searchId: name.id,
        pageSize: 50,
        cursor: null,
      }),
    );
    assert(names.items.length);
    data(
      await app.invoke({ operation: 'searches.locate', searchId: name.id, hit: names.items[0].id }),
    );
    assert.equal(
      data(await app.invoke({ operation: 'ios.status', evidenceId: e.id })).view.kind,
      'ios-unlocked',
    );
    if (encrypted === 'encrypted-backup') {
      const content = data(
        await app.invoke({
          operation: 'searches.start',
          evidenceId: e.id,
          mode: 'content',
          query: 'BBBB',
          encoding: 'UTF-8',
        }),
      );
      assert.equal((await waitFileTask(app, content.id)).state, 'succeeded');
      const page = data(
        await app.invoke({
          operation: 'searches.page',
          searchId: content.id,
          pageSize: 50,
          cursor: null,
        }),
      );
      assert(page.items.length > 0);
      const hit = page.items[0];
      data(await app.invoke({ operation: 'searches.locate', searchId: content.id, hit: hit.id }));
      const record = data(
        await app.invoke({ operation: 'searches.history', evidenceId: e.id }),
      ).find((x: any) => x.id === content.id);
      assert.equal(record.view.id, view.id);
      data(await app.invoke({ operation: 'ios.view', evidenceId: e.id, view: 'original' }));
      const badView = await app.invoke({
        operation: 'searches.locate',
        searchId: content.id,
        hit: hit.id,
      });
      assert(!badView.ok && badView.error.code === 'IOS_VIEW_REQUIRED');
      data(await app.invoke({ operation: 'ios.view', evidenceId: e.id, view: 'ios-unlocked' }));
      remembered = { e, view, content, hit };
    }
    data(await app.invoke({ operation: 'evidence.closeNative', evidenceId: e.id }));
    assert(data(await app.invoke({ operation: 'ios.status', evidenceId: e.id })).locked);
    data(await app.invoke({ operation: 'evidence.closeNative', evidenceId: e.id }));
    checks.push(
      encrypted +
        ': plaintext oracle range / streaming hash / verified export / filename search / stable view / release',
    );
  }
  const broken = join(root, 'unreadable-manifest');
  await cp(join(fixtures, 'plain-backup'), broken, { recursive: true });
  await cp(join(fixtures, 'unreadable-row.db'), join(broken, 'Manifest.db'));
  const be = data(
    await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: broken }),
  );
  assert(
    data(await app.invoke({ operation: 'files.list', evidenceId: be.id, path: '', pageSize: 100 }))
      .truncated,
  );
  const incomplete = data(
    await app.invoke({
      operation: 'searches.start',
      evidenceId: be.id,
      mode: 'name',
      query: 'absent',
      encoding: 'UTF-8',
    }),
  );
  const incompleteResult = await waitFileTask(app, incomplete.id);
  assert.equal(incompleteResult.state, 'failed');
  assert.match(incompleteResult.error!, /iOS 备份目录或索引不完整/);
  data(await app.invoke({ operation: 'evidence.closeNative', evidenceId: be.id }));
  checks.push('unreadable manifest rows propagate to listing and reject complete search');
  const publicSession = new LovelyCarveSession(cli, { cwd: root });
  try {
    const opened = (await publicSession.request('images open', { path: sources[0].path })) as any;
    const unlocked = (await publicSession.request('ios-backups unlock', {
      imageId: opened.id,
      password,
    })) as any;
    assert(unlocked.id !== opened.id && !unlocked.iosBackup.locked);
    const tasks = (await publicSession.request('tasks list')) as any[];
    assert(!tasks.some((x) => x.kind === 'iosBackupUnlock'));
  } finally {
    await publicSession.close();
  }
  checks.push('original synchronous unlock command remains compatible');
  await app.close();
  app = await application();
  const { e, view, content, hit } = remembered;
  const page = data(
    await app.invoke({
      operation: 'searches.page',
      searchId: content.id,
      pageSize: 50,
      cursor: null,
    }),
  );
  assert(page.items.length > 0);
  const lockedLocate = await app.invoke({
    operation: 'searches.locate',
    searchId: content.id,
    hit: hit.id,
  });
  assert(!lockedLocate.ok && lockedLocate.error.code === 'IOS_VIEW_REQUIRED');
  const task = data(await app.invoke({ operation: 'ios.unlock', evidenceId: e.id, password }));
  assert.equal((await waitFileTask(app, task.id)).unlockResult!.view.id, view.id);
  const location = data(
    await app.invoke({ operation: 'searches.locate', searchId: content.id, hit: hit.id }),
  );
  assert.equal(location.node.native.view.id, view.id);
  checks.push(
    'restart offline content history, locked locate rejection, stable re-unlock and byte-checked history locate',
  );
  for (const s of sources) assert.deepEqual(await manifest(s.path), s.before);
  await app.close();
  for (const p of await files(workspace)) {
    const b = await readFile(p);
    assert(
      !b.includes(Buffer.from(password)) && !b.includes(Buffer.from(wrong)),
      `credential appeared in work file ${p}`,
    );
  }
  for (const session of sessions) {
    const internals = session as unknown as {
      diagnostics: string;
      process?: { spawnargs: string[] };
    };
    assert(!internals.diagnostics.includes(password) && !internals.diagnostics.includes(wrong));
    assert(!internals.process?.spawnargs.some((x) => x.includes(password) || x.includes(wrong)));
  }
  checks.push(
    'source byte manifests unchanged, no test credentials in workspace / diagnostics / spawn arguments',
  );
  console.log(
    JSON.stringify({
      passed: true,
      checks,
      scope:
        'Independent synthetic encrypted/plain fixture pairs; not all iOS versions or real backups.',
    }),
  );
} finally {
  await app.close();
  assert(root.startsWith(join(tmpdir(), 'mailuo-ios-040-')));
  await rm(root, { recursive: true, force: true });
}
