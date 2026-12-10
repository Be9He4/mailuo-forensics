/** Fixed VHDX: independent full logical oracle, actual CLI and app identity. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, stat, cp, appendFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { createApplication } from '@application';
import { fileSha } from './external-bitlocker';
import { waitFileTask } from './verify-file-operations';

const fourKn = process.argv.includes('--4kn');
const dynamic = process.argv.includes('--dynamic');
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
await mkdir(resolve('.work'), { recursive: true });
const root = await mkdtemp(resolve('.work/bitlocker-vhdx-'));
execFileSync('python', [
  resolve(fourKn ? 'scripts/synthetic-bitlocker-4kn.py' : 'scripts/synthetic-bitlocker-vhdx.py'),
  join(root, 'fixture'),
  ...(dynamic ? ['--container', 'dynamic'] : []),
]);
const source = join(root, 'fixture/encrypted.vhdx');
const generated = JSON.parse(
  await readFile(join(root, fourKn ? 'fixture/oracle.json' : 'fixture/vhdx.json'), 'utf8'),
);
const fixture = fourKn
  ? {
      ...generated.fixture,
      physicalBytes: generated.vhdx.bytes,
      virtualBytes: generated.raw.bytes,
      sourceSha256: generated.vhdx.sha256,
    }
  : generated;
const raw = await readFile(join(root, 'fixture/encrypted.img'));
const plain = await readFile(join(root, 'fixture/plain-ntfs.img'));
const cli = new LovelyCarveSession(
  resolve(
    process.env.MAILUO_LC_CLI ??
      'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe',
  ),
  { cwd: root, timeoutMs: 300000 },
);
const checks: string[] = [];
const password = (n: number) =>
  Array(8)
    .fill(String(111111 * n))
    .join('-');
try {
  const image = (await cli.request('images open', { path: source })) as any;
  assert.equal(image.sourceFormat.toLowerCase(), 'vhdx');
  assert.equal(String(image.sizeBytes), fixture.virtualBytes);
  assert.equal(String(image.sectorSize), fourKn ? '4096' : '512');
  assert.equal(String(image.onDiskBytes), fixture.physicalBytes);
  const st = await stat(source, { bigint: true });
  const expectedFingerprint = {
    size: String(st.size),
    mtimeNs: String(st.mtimeNs),
    device: String(st.dev),
    fileId: String(st.ino),
  };
  for (const [i, p] of image.partitions.entries()) {
    const taskId = randomUUID();
    await cli.request('bitlocker jobs create', {
      imageId: image.id,
      partitionId: p.id,
      recoveryPassword: password(i + 1),
      expectedFingerprint,
      taskId,
    });
    for (let n = 0; ; n++) {
      const t = (await cli.request('tasks get', { taskId })) as any;
      if (t.status === 'success') break;
      assert(['queued', 'running'].includes(t.status), JSON.stringify(t));
      assert(n < 1000, 'unlock deadline');
      await new Promise((r) => setTimeout(r, 50));
    }
    const destination = join(root, `decrypted-${i}.img`);
    assert.equal(
      String(
        await cli.request('bitlocker export', {
          imageId: image.id,
          partitionId: p.id,
          taskId: randomUUID(),
          destination,
        }),
      ),
      fixture.virtualBytes,
    );
    const decoded = await readFile(destination);
    const base = Number(p.startLba) * Number(image.sectorSize);
    assert.deepEqual(
      decoded.subarray(base, base + plain.length),
      plain,
      'complete independent NTFS plaintext',
    );
    for (const offset of [509, 4093, (1 << 20) - 517]) {
      assert.deepEqual(
        decoded.subarray(base + offset, base + offset + 8205),
        plain.subarray(offset, offset + 8205),
      );
    }
    const end = base + Number(p.lengthLba) * Number(image.sectorSize);
    assert.deepEqual(decoded.subarray(end), raw.subarray(end), 'bytes beyond selected partition');
  }
  checks.push(
    'independent libvhdi logical stream; every XTS128 partition complete NTFS plaintext; cross-BAT and unaligned sector windows; virtual export length',
  );
  await assert.rejects(
    cli.request('images open', {
      path: resolve(
        'third-party/LovelyCarve/src-tauri/vendor/vhdx/tests/data/fat-differential.vhdx',
      ),
    }),
    /parent/i,
  );
  checks.push('differencing source without explicit parent rejected');
  const broken = Buffer.from(await readFile(source));
  broken.fill(0, 64 * 1024, 192 * 1024);
  const brokenPath = join(root, 'broken-header.vhdx');
  await writeFile(brokenPath, broken);
  await assert.rejects(cli.request('images open', { path: brokenPath }));
  const truncatedPath = join(root, 'truncated-payload.vhdx');
  await writeFile(truncatedPath, (await readFile(source)).subarray(0, 4 * 1024 * 1024));
  const truncated = (await cli.request('images open', { path: truncatedPath })) as any;
  await assert.rejects(
    cli.request('images export', {
      imageId: truncated.id,
      destination: join(root, 'truncated-export.img'),
      mode: 'source',
      readFaultPolicy: 'strict',
      taskId: randomUUID(),
    }),
  );
  checks.push('invalid headers and allocated BAT payload beyond truncated source rejected');
} finally {
  await cli.close();
}

const copy = join(root, 'changed.vhdx');
await cp(source, copy);
let app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
const invoke = async (operation: string, args: any = {}) => {
  const r = await app.invoke({ operation, ...args } as any);
  assert(r.ok, JSON.stringify(r));
  return r.data as any;
};
try {
  const c = await invoke('cases.create', { name: 'VHDX source identity' });
  const v = await invoke('evidence.addNative', { caseId: c.id, path: copy });
  const r = await invoke('evidence.addNative', {
    caseId: c.id,
    path: join(root, 'fixture/encrypted.img'),
  });
  assert.notEqual(v.id, r.id);
  assert.equal(v.sourceFingerprint.size, fixture.physicalBytes);
  assert.notEqual(v.sourceFingerprint.size, fixture.virtualBytes);
  const args = { evidenceId: v.id };
  assert((await invoke('bitlocker.status', args)).supported);
  await invoke('bitlocker.select', { ...args, partitionId: 0 });
  const t = await invoke('bitlocker.unlock', {
    ...args,
    partitionId: 0,
    recoveryPassword: password(1),
  });
  assert.equal((await waitFileTask(app, t.id)).state, 'succeeded');
  await invoke('evidence.closeNative', args);
  assert((await invoke('bitlocker.status', args)).partitions[0].locked);
  await invoke('evidence.closeNative', args);
  await app.close();
  await appendFile(copy, Buffer.from([0]));
  app = await createApplication({ dataRoot: join(root, 'workspace'), repoRoot: resolve('.') });
  const changed = await app.invoke({ operation: 'bitlocker.status', ...args });
  assert(!changed.ok && changed.error.code === 'SOURCE_CHANGED', JSON.stringify(changed));
  const w = await invoke('workspace.get');
  assert.deepEqual(
    w.evidence.find((e: any) => e.id === v.id).sourceFingerprint,
    v.sourceFingerprint,
  );
  checks.push(
    'container physical fingerprint; RAW/VHDX evidence separation; release relocks; changed container rejected after app restart with baseline preserved',
  );
} finally {
  await app.close();
}
assert.equal(await fileSha(source), fixture.sourceSha256);
const report = {
  passed: true,
  version,
  root,
  fixture,
  checks,
  scope: `Owned ${dynamic ? 'dynamic' : 'fixed'} VHDX, complete NTFS/${fourKn ? '4096' : '512'}, XTS128; source copy only modified`,
};
await writeFile(
  resolve(
    `artifacts/bitlocker-${version}${fourKn ? '-4kn' : ''}-${dynamic ? 'dynamic' : 'fixed'}-vhdx.json`,
  ),
  JSON.stringify(report, null, 2),
);
console.log(JSON.stringify(report));
