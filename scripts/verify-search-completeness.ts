import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createApplication } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { waitFileTask } from './verify-file-operations';
const root = await mkdtemp(join(tmpdir(), 'mailuo-audit-cap-')),
  source = join(root, 'source'),
  work = join(root, 'work');
await mkdir(source);
await mkdir(work);
const py = `import tarfile,zlib,sys\np=sys.argv[1]\nc=zlib.compressobj(1)\nwith open(p,'wb') as f:\n f.write(b'ANDROID BACKUP\\n5\\n1\\nnone\\n')\n for i in range(250001):\n  n='f%06d'%i if i<250000 else 'zzAuditNeedle.txt'\n  t=tarfile.TarInfo(n);t.size=0;t.mode=0o644\n  f.write(c.compress(t.tobuf(format=tarfile.USTAR_FORMAT)))\n f.write(c.compress(bytes(1024)));f.write(c.flush())\nprint('invented backup: 250001 empty files, final zzAuditNeedle.txt')`;
const made = spawnSync('python', ['-c', py, join(source, 'synthetic.ab')], { encoding: 'utf8' });
assert.equal(made.status, 0, made.stderr);
console.log(made.stdout.trim());

const exe = resolve(process.env.MAILUO_LC_CLI ?? 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe');
const oldExe = resolve(process.env.MAILUO_PREVIOUS_LC_CLI ?? 'artifacts/cli-0.3.1/lovelycarve-cli.exe');
let live: LovelyCarveSession | undefined;
const application = (path: string) =>
  createApplication({
    dataRoot: work,
    repoRoot: resolve('.'),
    nativePort: new NativeEvidenceAdapter(work, path, (exe, cwd) => {
      const s = new LovelyCarveSession(exe, { cwd, timeoutMs: 180000 });
      live = s;
      return s;
    }),
  });
let app = await application(oldExe);
const data = (v: any) => {
  assert(v.ok, JSON.stringify(v));
  return v.data;
};
try {
  const c = data(
    await app.invoke({ operation: 'cases.create', name: 'Completeness compatibility synthetic' }),
  );
  const e = data(await app.invoke({ operation: 'evidence.addNative', caseId: c.id, path: source }));
  const t = data(
    await app.invoke({
      operation: 'searches.start',
      evidenceId: e.id,
      mode: 'name',
      query: 'zzAuditNeedle',
      encoding: 'UTF-8',
    }),
  );
  assert.equal((await waitFileTask(app, t.id)).state, 'succeeded');
  const oldPage = data(
    await app.invoke({ operation: 'searches.page', searchId: t.id, pageSize: 50, cursor: null }),
  );
  assert.equal(oldPage.items.length, 0);
  assert.equal(oldPage.partial, false);
  const before = (await live!.request('indexes list')) as any[];
  assert(before.every((x) => !x.truncated));
  await app.close();
  app = await application(exe);
  const listing = data(
    await app.invoke({ operation: 'files.list', evidenceId: e.id, path: '', pageSize: 100 }),
  );
  assert.equal(listing.truncated, true);
  for (const mode of ['name', 'content'] as const) {
    const task = data(
      await app.invoke({
        operation: 'searches.start',
        evidenceId: e.id,
        mode,
        query: 'zzAuditNeedle',
        encoding: 'UTF-8',
      }),
    );
    const terminal = await waitFileTask(app, task.id);
    assert.equal(terminal.state, 'failed');
    assert.match(terminal.error!, /目录条目达到读取上限，索引不完整/);
    const page = data(
      await app.invoke({
        operation: 'searches.page',
        searchId: task.id,
        pageSize: 50,
        cursor: null,
      }),
    );
    assert.equal(page.partial, true);
  }
  const after = (await live!.request('indexes list')) as any[];
  assert(after.length > 0 && after.every((x) => x.truncated));
  assert(
    after.every((x) => !before.some((y) => x.builtAt === y.builtAt)),
    'old indexes must be rebuilt',
  );
  const ws = data(await app.invoke({ operation: 'workspace.get' }));
  const reopened = ws.evidence.find((x: any) => x.id === e.id);
  assert.deepEqual(reopened.sourceFingerprint, e.sourceFingerprint);
  console.log(
    JSON.stringify({
      passed: true,
      sourceFiles: 250001,
      oldVersionReproducedFalseComplete: true,
      oldIndexesRebuilt: true,
      listingTruncated: true,
      nameAndContentRejected: true,
      sourceFingerprintAndIdPreserved: true,
    }),
  );
} finally {
  await app.close();
  assert(root.startsWith(join(tmpdir(), 'mailuo-audit-cap-')));
  await rm(root, { recursive: true, force: true });
}
