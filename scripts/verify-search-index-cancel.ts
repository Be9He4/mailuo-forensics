/** Cancel a real automatic index through the fixed CLI, independently of the app search signal. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { version as systemVersion } from 'node:os';
import { createApplication } from '@application';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { waitFileTask } from './verify-file-operations';

const cli = resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe');
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const cliSha = sha(await readFile(cli));
const searchAdapterPath = 'packages/adapters/src/native-search.ts';
const searchAdapterSha = sha(await readFile(searchAdapterPath));
const pinned = JSON.parse(
  (await readFile('artifacts/csv-0.10.0-baseline-hashes.json', 'utf8')).replace(/^\uFEFF/, ''),
) as { Path: string; Hash: string }[];
assert.equal(cliSha, pinned.find((item) => item.Path === cli)?.Hash.toLowerCase());
const root = await mkdtemp(resolve('.work/search-auto-index-cancel-'));
const source = join(root, 'source'),
  workspace = join(root, 'workspace');
await mkdir(source);
await mkdir(workspace);
const entries = 5000;
for (let start = 0; start < entries; start += 100) {
  await Promise.all(
    Array.from({ length: 100 }, (_, offset) =>
      writeFile(join(source, `empty-${start + offset}.txt`), '', { flag: 'wx' }),
    ),
  );
}
const needle = 'LC_AUTOMATIC_INDEX_CANCEL_ORACLE';
await writeFile(join(source, 'needle.txt'), needle, { flag: 'wx' });

let armed = false;
let cancelledIndex: string | undefined;
let nativeCancelObserved = false;
let manualBuilds = 0;
const adapter = new NativeEvidenceAdapter(workspace, cli, (exe, cwd) => {
  const session = new LovelyCarveSession(exe, { cwd });
  const request = session.request.bind(session);
  session.request = async (command, args = {}) => {
    const reply = await request(command, args);
    if (armed && command === 'tasks list' && !cancelledIndex) {
      const task = (reply as { id: string; status: string }[]).find(
        (entry) => entry.id.startsWith('snapshot:') && ['queued', 'running'].includes(entry.status),
      );
      if (task) {
        cancelledIndex = task.id;
        await request('tasks cancel', { taskId: task.id });
      }
    }
    if (
      command === 'tasks get' &&
      args.taskId === cancelledIndex &&
      (reply as { status: string }).status === 'cancel'
    ) {
      nativeCancelObserved = true;
    }
    if (armed && command === 'indexes create') manualBuilds++;
    return reply;
  };
  return session;
});
const app = await createApplication({
  dataRoot: workspace,
  repoRoot: resolve('.'),
  nativePort: adapter,
});
async function call(operation: string, args: Record<string, unknown> = {}) {
  const result = await app.invoke({ operation, ...args });
  assert(result.ok, result.ok ? '' : result.error.message);
  return result.data as any;
}
try {
  const c = await call('cases.create', { name: 'SYNTHETIC AUTO INDEX CANCEL' });
  const e = await call('evidence.addNative', { caseId: c.id, path: source });
  armed = true;
  const search = await call('searches.start', {
    evidenceId: e.id,
    mode: 'content',
    query: needle,
    encoding: 'UTF-8',
  });
  const terminal = await waitFileTask(app, search.id);
  assert(
    cancelledIndex,
    'The fixed CLI did not expose an active automatic index in the controlled window',
  );
  assert(nativeCancelObserved, 'The real index did not enter cancellation before completing');
  assert.equal(manualBuilds, 1);
  assert.equal(terminal.state, 'succeeded', terminal.error);
  const hits = await call('searches.page', { searchId: search.id });
  assert.equal(hits.items.length, 1);
  assert.equal(hits.items[0].name, 'needle.txt');
  assert.equal(hits.items[0].offset, '0');
} finally {
  await app.close();
}
assert.equal(await readFile(join(source, 'needle.txt'), 'utf8'), needle);
assert.equal(sha(await readFile(cli)), cliSha);
assert.equal(sha(await readFile(searchAdapterPath)), searchAdapterSha);
const result = {
  format: 'scenario-receipt-v1',
  passed: true,
  kind: 'lc-real-automatic-index-cancel',
  scenarios: [
    {
      id: 'P0-02-LC-AUTOMATIC-INDEX-CANCEL',
      sampleSha256: sha(Buffer.from(JSON.stringify({ entries, needle }))),
      environment: {
        platform: process.platform,
        architecture: process.arch,
        system: systemVersion(),
        mode: 'synthetic-real-cli',
      },
      target: { kind: 'baseline', id: 'lovelycarve-cli', sha256: cliSha },
      passed: true,
    },
  ],
  inputs: [
    { path: 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe', sha256: cliSha },
    { path: searchAdapterPath, sha256: searchAdapterSha },
  ],
  automaticIndexCancelledByTest: true,
  realCancelStatusObserved: true,
  manualBuilds,
  callerSearchCancelled: false,
  searchHitVerified: true,
  newCollectionExecuted: false,
};
await writeFile('artifacts/p0-02-lc-automatic-index-cancel.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify({ passed: true, manualBuilds, entries: entries + 1 }));
