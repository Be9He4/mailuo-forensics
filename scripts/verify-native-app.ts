/** Real engine acceptance through the production application service and SQLite. */
import { mkdtemp, mkdir, writeFile, readFile, rename, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { createApplication, type Application } from '@application';
import { NativeEvidenceAdapter } from '@adapters/native-evidence';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { verifyNativeIos } from './verify-native-ios';
import { verifyFileOperation, verifyLargeAndNtfs } from './verify-file-operations';
import type {
  AppResponse,
  CaseRecord,
  EvidenceRecord,
  FilePage,
  Preview,
  Workspace,
} from '@contracts';

function data<T>(response: AppResponse): T {
  if (!response.ok) throw new Error(`${response.error.code}: ${response.error.message}`);
  return response.data as T;
}
function sha(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}
const root = await mkdtemp(join(tmpdir(), 'mailuo-native-app-'));
const source = join(root, 'evidence');
await mkdir(source);
const known = Buffer.from('MAILUO_NATIVE_APP_ORACLE\r\n电子证据范围读取\r\n');
await writeFile(join(source, 'known.txt'), known);
await mkdir(join(source, 'nested'));
await writeFile(join(source, 'nested', 'inside.txt'), known);

// Independent invented FAT12 superfloppy: 1.44 MiB, two FATs, one root file in cluster 2.
const image = Buffer.alloc(2880 * 512);
image.set([0xeb, 0x3c, 0x90], 0);
image.write('MAILUO  ', 3, 'ascii');
image.writeUInt16LE(512, 11);
image[13] = 1;
image.writeUInt16LE(1, 14);
image[16] = 2;
image.writeUInt16LE(224, 17);
image.writeUInt16LE(2880, 19);
image[21] = 0xf0;
image.writeUInt16LE(9, 22);
image.writeUInt16LE(18, 24);
image.writeUInt16LE(2, 26);
image[38] = 0x29;
image.writeUInt32LE(0x4d41494c, 39);
image.write('MAILUO TEST', 43, 'ascii');
image.write('FAT12   ', 54, 'ascii');
image.set([0x55, 0xaa], 510);
for (const sector of [1, 10]) image.set([0xf0, 0xff, 0xff, 0xff, 0x0f], sector * 512);
const entry = 19 * 512;
image.write('KNOWN   TXT', entry, 'ascii');
image[entry + 11] = 0x20;
image.writeUInt16LE(2, entry + 26);
image.writeUInt32LE(known.length, entry + 28);
known.copy(image, 33 * 512);
const imagePath = join(root, 'synthetic-fat12.img');
await writeFile(imagePath, image);
const cliPath =
  process.env.MAILUO_LC_CLI ??
  resolve(
    'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli' +
      (process.platform === 'win32' ? '.exe' : ''),
  );
const options = { dataRoot: join(root, 'workspace'), repoRoot: resolve('.'), cliPath };
let app: Application | undefined;
const verified: unknown[] = [];
try {
  app = await createApplication(options);
  const caseId = data<CaseRecord>(
    await app.invoke({ operation: 'cases.create', name: '真实原生合成验收' }),
  ).id;
  for (const path of [source, imagePath]) {
    const evidence: EvidenceRecord = data<EvidenceRecord>(
      await app.invoke({ operation: 'evidence.addNative', caseId, path }),
    );
    let found: { path: string } | undefined;
    const queue = [''];
    for (let n = 0; queue.length && n < 20 && !found; n++) {
      const parent = queue.shift()!;
      let cursor: string | null = null;
      for (let page = 0; page < 20; page++) {
        const listing: FilePage = data(
          await app.invoke({
            operation: 'files.list',
            evidenceId: evidence.id,
            path: parent,
            page,
            pageSize: 2,
            cursor,
          }),
        );
        assert(!listing.truncated, 'Synthetic directory must be complete');
        found = listing.items.find((item) => item.name.toLowerCase() === 'known.txt');
        for (const item of listing.items) if (item.kind === 'directory') queue.push(item.path);
        cursor = listing.nextCursor ?? null;
        if (!cursor || found) break;
      }
    }
    assert(found, `Known synthetic file must be enumerated: ${path}`);
    const preview: Preview = data<Preview>(
      await app.invoke({
        operation: 'files.preview',
        evidenceId: evidence.id,
        path: found.path,
        offset: '3',
        length: 17,
      }),
    );
    assert.equal(preview.hex, known.subarray(3, 20).toString('hex'));
    assert.equal(preview.native?.evidenceId, evidence.id);
    assert.equal(preview.native?.sourcePath, path);
    await verifyFileOperation(
      app,
      evidence.id,
      found.path,
      known,
      join(root, path === source ? 'directory-export.bin' : 'fat12-export.bin'),
    );
    data(await app.invoke({ operation: 'evidence.closeNative', evidenceId: evidence.id }));
    data(await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' }));
    verified.push({
      kind: path === source ? 'logical-directory' : 'invented-FAT12-RAW',
      evidenceId: evidence.id,
      knownFileSha256: sha(known),
      rawImageSha256: path === imagePath ? sha(image) : undefined,
    });
  }
  assert.equal(sha(await readFile(imagePath)), sha(image));
  assert.deepEqual(await readFile(join(source, 'known.txt')), known);
  await app.close();
  app = await createApplication(options);
  const workspace = data<Workspace>(await app.invoke({ operation: 'workspace.get' }));
  assert.equal(workspace.evidence.length, 2);
  for (const evidence of workspace.evidence)
    data(await app.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' }));
  const logical = workspace.evidence.find((item) => item.sourcePath === source)!;
  const roots = data<FilePage>(
    await app.invoke({ operation: 'files.list', evidenceId: logical.id, path: '' }),
  );
  const children = data<FilePage>(
    await app.invoke({
      operation: 'files.list',
      evidenceId: logical.id,
      path: roots.items.find((item) => item.kind === 'directory')!.path,
    }),
  );
  const nestedPath = children.items.find((item) => item.name === 'nested')!.path;
  const nested = data<FilePage>(
    await app.invoke({ operation: 'files.list', evidenceId: logical.id, path: nestedPath }),
  );
  const inside = nested.items.find((item) => item.name === 'inside.txt')!;
  await writeFile(join(root, 'workspace', 'inside.txt'), Buffer.alloc(known.length, 0x58));
  await rename(join(source, 'nested'), join(source, 'saved-nested'));
  await symlink(
    join(root, 'workspace'),
    join(source, 'nested'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const escaped = await app.invoke({
    operation: 'files.preview',
    evidenceId: logical.id,
    path: inside.path,
  });
  assert(!escaped.ok, 'Junction replacement must not return bytes from outside the source');
  assert.match(escaped.error.message, /SOURCE_OUTSIDE_ROOT/);
  await rm(join(source, 'nested'));
  await rename(join(source, 'saved-nested'), join(source, 'nested'));
  data(await app.invoke({ operation: 'files.list', evidenceId: logical.id, path: '' }));
  // The engine's stream path must reject the same escape, not just the application preview.
  const direct = new LovelyCarveSession(cliPath, { timeoutMs: 60_000 });
  try {
    const opened = (await direct.request('images open', { path: source })) as { id: string };
    await rename(join(source, 'nested'), join(source, 'saved-nested'));
    await symlink(
      join(root, 'workspace'),
      join(source, 'nested'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await assert.rejects(
      direct.request('files read', { imageId: opened.id, nodeId: inside.path }),
      /SOURCE_OUTSIDE_ROOT/,
    );
  } finally {
    await direct.close();
    await rm(join(source, 'nested'));
    await rename(join(source, 'saved-nested'), join(source, 'nested'));
  }
  // Controlled scheduling around real native requests: root is restored before the
  // adapter's post-read metadata check. Responses and bytes are never fabricated.
  const anchorRoot = join(root, 'root-anchor');
  const anchorSource = join(anchorRoot, 'source');
  const anchorSaved = join(anchorRoot, 'saved-source');
  const anchorOutside = join(anchorRoot, 'outside');
  const anchorWorkspace = join(anchorRoot, 'workspace');
  for (const path of [anchorSource, anchorOutside, anchorWorkspace])
    await mkdir(path, { recursive: true });
  await writeFile(join(anchorSource, 'known.txt'), 'INSIDE!!');
  await writeFile(join(anchorOutside, 'known.txt'), 'OUTSIDE!');
  let swapRoot = false;
  let intercepted!: LovelyCarveSession;
  const nativePort = new NativeEvidenceAdapter(anchorWorkspace, cliPath, (executable, cwd) => {
    const session = new LovelyCarveSession(executable, { cwd, timeoutMs: 60_000 });
    const send = session.request.bind(session);
    session.request = async (command, args = {}) => {
      if (command !== 'files read' || !swapRoot) return send(command, args);
      await rename(anchorSource, anchorSaved);
      await symlink(anchorOutside, anchorSource, process.platform === 'win32' ? 'junction' : 'dir');
      try {
        return await send(command, args);
      } finally {
        await rm(anchorSource);
        await rename(anchorSaved, anchorSource);
      }
    };
    intercepted = session;
    return session;
  });
  const anchorApp = await createApplication({ ...options, dataRoot: anchorWorkspace, nativePort });
  try {
    const c = data<CaseRecord>(
      await anchorApp.invoke({ operation: 'cases.create', name: '根替换合成验收' }),
    );
    const evidence = data<EvidenceRecord>(
      await anchorApp.invoke({ operation: 'evidence.addNative', caseId: c.id, path: anchorSource }),
    );
    for (const mode of ['range', 'stream']) {
      const page = data<FilePage>(
        await anchorApp.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' }),
      );
      const files = data<FilePage>(
        await anchorApp.invoke({
          operation: 'files.list',
          evidenceId: evidence.id,
          path: page.items[0].path,
        }),
      );
      const node = files.items.find((item) => item.name === 'known.txt')!;
      if (mode === 'range') {
        const normal = data<Preview>(
          await anchorApp.invoke({
            operation: 'files.preview',
            evidenceId: evidence.id,
            path: node.path,
          }),
        );
        assert.equal(normal.text, 'INSIDE!!');
      }
      swapRoot = true;
      try {
        if (mode === 'range') {
          const response = await anchorApp.invoke({
            operation: 'files.preview',
            evidenceId: evidence.id,
            path: node.path,
          });
          assert(
            !response.ok,
            'Root replacement between metadata checks must not return outside bytes',
          );
          assert.match(
            response.error.message,
            process.platform === 'win32'
              ? /SOURCE_OUTSIDE_ROOT|EPERM|EBUSY|EACCES/
              : /SOURCE_OUTSIDE_ROOT/,
          );
        } else {
          await assert.rejects(
            intercepted.request('files read', { imageId: node.native!.imageId, nodeId: node.path }),
            process.platform === 'win32'
              ? /SOURCE_OUTSIDE_ROOT|EPERM|EBUSY|EACCES/
              : /SOURCE_OUTSIDE_ROOT/,
          );
        }
      } finally {
        swapRoot = false;
      }
    }
    assert.equal(await readFile(join(anchorSource, 'known.txt'), 'utf8'), 'INSIDE!!');
  } finally {
    await anchorApp.close();
  }
  // Reproduce replacement specifically inside images open, restoring the original
  // path before the adapter's post-open check. Only scheduling is controlled.
  const openingRoot = join(root, 'opening-identity');
  const openingSource = join(openingRoot, 'source');
  const openingOutside = join(openingRoot, 'outside');
  const openingSaved = join(openingRoot, 'saved-source');
  const openingWorkspace = join(openingRoot, 'workspace');
  for (const path of [openingSource, openingOutside, openingWorkspace])
    await mkdir(path, { recursive: true });
  await writeFile(join(openingSource, 'known.txt'), 'INSIDE!!');
  await writeFile(join(openingOutside, 'known.txt'), 'OUTSIDE!');
  let swapOpening = true;
  let rejectedIdentity: unknown;
  const openingPort = new NativeEvidenceAdapter(openingWorkspace, cliPath, (executable, cwd) => {
    const session = new LovelyCarveSession(executable, { cwd, timeoutMs: 60_000 });
    const send = session.request.bind(session);
    session.request = async (command, args = {}) => {
      if (command !== 'images open' || !swapOpening) return send(command, args);
      await rename(openingSource, openingSaved);
      await symlink(
        openingOutside,
        openingSource,
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      try {
        const opened = (await send(command, args)) as { sourceIdentity?: unknown };
        rejectedIdentity = opened.sourceIdentity;
        return opened;
      } finally {
        await rm(openingSource);
        await rename(openingSaved, openingSource);
      }
    };
    return session;
  });
  const openingApp = await createApplication({
    ...options,
    dataRoot: openingWorkspace,
    nativePort: openingPort,
  });
  try {
    const c = data<CaseRecord>(
      await openingApp.invoke({ operation: 'cases.create', name: '打开身份绑定合成验收' }),
    );
    const attempt = await openingApp.invoke({
      operation: 'evidence.addNative',
      caseId: c.id,
      path: openingSource,
    });
    assert(
      !attempt.ok && attempt.error.code === 'SOURCE_CHANGED',
      'Actual outside root opened during images open must not be accepted',
    );
    assert.equal(
      data<Workspace>(await openingApp.invoke({ operation: 'workspace.get' })).evidence.length,
      0,
    );
    assert(rejectedIdentity, 'Real engine must return the actual directory identity');
    // The rejected native session must have released the outside root handle too.
    await rename(openingOutside, openingOutside + '-released');
    await rename(openingOutside + '-released', openingOutside);
    swapOpening = false;
    const evidence = data<EvidenceRecord>(
      await openingApp.invoke({
        operation: 'evidence.addNative',
        caseId: c.id,
        path: openingSource,
      }),
    );
    const page = data<FilePage>(
      await openingApp.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' }),
    );
    const files = data<FilePage>(
      await openingApp.invoke({
        operation: 'files.list',
        evidenceId: evidence.id,
        path: page.items[0].path,
      }),
    );
    const preview = data<Preview>(
      await openingApp.invoke({
        operation: 'files.preview',
        evidenceId: evidence.id,
        path: files.items.find((item) => item.name === 'known.txt')!.path,
      }),
    );
    assert.equal(preview.text, 'INSIDE!!');
    await openingApp.invoke({ operation: 'evidence.closeNative', evidenceId: evidence.id });
    await rename(openingSource, openingSaved);
    await rename(openingSaved, openingSource);
    data(await openingApp.invoke({ operation: 'files.list', evidenceId: evidence.id, path: '' }));
  } finally {
    await openingApp.close();
  }
  const ios = await verifyNativeIos(cliPath, root);
  const fileJobs = await verifyLargeAndNtfs(cliPath, root);
  const imageEvidence = workspace.evidence.find((item) => item.sourcePath === imagePath)!;
  const registeredFingerprint = imageEvidence.sourceFingerprint;
  await app.close();
  const changed = Buffer.from(image);
  changed[33 * 512] ^= 1;
  await writeFile(imagePath, changed);
  app = await createApplication(options);
  const replaced = await app.invoke({
    operation: 'files.list',
    evidenceId: imageEvidence.id,
    path: '',
  });
  assert(
    !replaced.ok && replaced.error.code === 'SOURCE_CHANGED',
    'Restart must not silently accept a changed image',
  );
  assert.deepEqual(
    data<Workspace>(await app.invoke({ operation: 'workspace.get' })).evidence.find(
      (item) => item.id === imageEvidence.id,
    )!.sourceFingerprint,
    registeredFingerprint,
  );
  const result = {
    passed: true,
    platform: process.platform,
    node: process.versions.node,
    cliPath,
    verified,
    ios,
    fileJobs,
    checks: [
      'production application open/list/read',
      'cursor pagination',
      'byte-exact oracle',
      'native provenance',
      'release/reopen',
      'SQLite restart and lazy sessions',
      'synthetic source hashes unchanged',
      'junction replacement blocked before outside bytes are returned',
      'native stream escape blocked',
      'changed image rejected after restart; baseline retained',
      'fixed root anchor rejects replacement between metadata checks for range and stream',
      'images-open replacement rejected against actual root identity, no evidence registered',
      'correct retry reads original bytes; release permits root rename and reopen',
    ],
    limits:
      'Synthetic directory/FAT12, upstream NTFS corpus, plain/encrypted iOS fixtures and a 2 GiB zero file only; not all formats, real-device iOS, or write-monitor acceptance.',
  };
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/native-app-verification.json', JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
