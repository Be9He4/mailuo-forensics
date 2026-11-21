/** Abrupt owned app exit; wait for its actual CLI PID to terminate before reopening. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createApplication } from '@application';
import { NativeEvidenceAdapter } from '../packages/adapters/src/native-evidence';
import { LovelyCarveSession } from '../packages/adapters/src/lovelycarve';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  receiptDir = process.env.MAILUO_CASE_RECEIPT_DIR ?? 'artifacts',
  meta = JSON.parse(await readFile(join(receiptDir, `case-${version}-native.json`), 'utf8')),
  dataRoot = join(meta.root, 'workspace'),
  control = join(meta.root, 'case-crash-control.json'),
  exe = resolve('third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe');
if (process.argv.includes('--child')) {
  const sessions: LovelyCarveSession[] = [];
  const native = new NativeEvidenceAdapter(dataRoot, exe, (exe, cwd) => {
    const s = new LovelyCarveSession(exe, { cwd });
    sessions.push(s);
    return s;
  });
  const app = await createApplication({ dataRoot, repoRoot: resolve('.'), nativePort: native });
  const r = await app.invoke({
    operation: 'cases.nativeOpen',
    caseId: meta.caseId,
    evidenceId: meta.evidenceId,
  });
  assert(r.ok, JSON.stringify(r));
  const pid = (sessions[0] as any).process.pid;
  assert(Number.isSafeInteger(pid));
  await writeFile(control, JSON.stringify({ pid, result: r.data }));
  process.exit(0);
} else {
  execFileSync(process.execPath, [
    '--import',
    'tsx',
    resolve('scripts/verify-case-crash.ts'),
    '--child',
  ]);
  const c = JSON.parse(await readFile(control, 'utf8'));
  let alive = true;
  for (let i = 0; i < 1500 && alive; i++) {
    try {
      process.kill(c.pid, 0);
      await new Promise((r) => setTimeout(r, 20));
    } catch (error) {
      assert.equal((error as any).code, 'ESRCH');
      alive = false;
    }
  }
  assert.equal(alive, false, 'Owned CLI did not terminate after app exit');
  const app = await createApplication({ dataRoot, repoRoot: resolve('.') });
  try {
    const r = await app.invoke({
      operation: 'cases.nativeOpen',
      caseId: meta.caseId,
      evidenceId: meta.evidenceId,
    });
    assert(r.ok, JSON.stringify(r));
    const value = r.data as any;
    assert.equal(value.nativeCaseId, meta.nativeCaseId);
    assert.equal(value.createdAt, meta.createdAt);
  } finally {
    await app.close();
  }
  await writeFile(
    join(receiptDir, `case-${version}-crash.json`),
    JSON.stringify(
      {
        passed: true,
        root: meta.root,
        caseId: meta.caseId,
        nativeCaseId: meta.nativeCaseId,
        createdAt: meta.createdAt,
        ownedAppExitedWithoutClose: true,
        actualCliPidExited: true,
        nativeCaseReopenedWithSameIdentity: true,
        sourceTimePreserved: true,
        newCollectionExecuted: false,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true }));
}
