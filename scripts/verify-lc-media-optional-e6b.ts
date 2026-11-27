/** LC-050/051/052/111/112: fixed CLI, application ports, and independent synthetic oracles. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, open, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { LovelyCarveSession } from '@adapters/lovelycarve';
import { createApplication } from '@application';
import { ocrScanResult, qrScanResult, recognitionBuild } from '@contracts';
import type {
  AppRequest,
  CaseRecord,
  EvidenceRecord,
  NativeMediaLease,
  Preview,
  TaskRecord,
} from '@contracts';
import { AppError } from '@domain/errors';
import { findFile, waitFileTask } from './verify-file-operations';
import { sha256, syntheticFaultEwf, writeMediaFixtures } from './lc-e6b-fixtures';

const repoRoot = resolve('.');
const cliPath = resolve(
  process.env.MAILUO_LC_CLI ?? 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli',
);
await mkdir('.work', { recursive: true });
const root = await mkdtemp(resolve('.work/lc-e6b-native-'));
console.log(root);
const dataRoot = join(root, 'workspace'),
  directRoot = join(root, 'direct'),
  source = join(root, 'source');
await mkdir(directRoot);
await mkdir(source);
const app = await createApplication({ dataRoot, repoRoot, cliPath });
const direct = new LovelyCarveSession(cliPath, {
  cwd: directRoot,
  repoRoot,
  requireV3: true,
  privateTempRoot: directRoot,
  env: { ...process.env, XDG_DATA_HOME: join(directRoot, 'xdg') },
});
const checks: Record<string, unknown> = {};
let passed = false;
let failure: string | undefined;
async function call<T>(request: AppRequest): Promise<T> {
  const result = await app.invoke(request);
  assert(result.ok, JSON.stringify(result));
  return result.data as T;
}
async function refuse(request: unknown, code: string) {
  const result = await app.invoke(request);
  assert(!result.ok, JSON.stringify(result));
  assert.equal(result.error.code, code);
  return { code, message: result.error.message };
}
async function nativeFailure(command: string, args: Record<string, unknown>) {
  try {
    await direct.request(command, args);
  } catch (error) {
    assert(error instanceof AppError);
    return { code: error.code, message: error.message };
  }
  assert.fail(command + ' unexpectedly succeeded');
}
async function absent(path: string) {
  await assert.rejects(access(path), { code: 'ENOENT' });
}

try {
  const build = recognitionBuild.parse(await direct.request('system get'));
  const enabled = process.argv.includes('--optional-build');
  if (enabled) assert(build.qrcode || build.ocr, 'Specify an actual feature-enabled CLI');
  else assert.deepEqual(build, { qrcode: false, ocr: false, ocrCuda: false });
  checks.build = build;
  const { image, media } = await writeMediaFixtures(source);
  const qrImage = join(source, 'qr.png'),
    ocrImage = join(source, 'text.png');
  if (enabled)
    execFileSync(process.env.MAILUO_FIXTURE_PYTHON ?? 'python3', [
      '-c',
      `
import cv2, numpy as np, sys
if sys.argv[3] == 'true':
    qr = cv2.QRCodeEncoder_create().encode('MAILUO-E6B-QR')
    qr = cv2.copyMakeBorder(qr, 4, 4, 4, 4, cv2.BORDER_CONSTANT, value=255)
    assert cv2.imwrite(sys.argv[1], cv2.resize(qr, None, fx=10, fy=10, interpolation=cv2.INTER_NEAREST))
if sys.argv[4] == 'true':
    page = np.full((192, 900, 3), 255, np.uint8)
    cv2.putText(page, 'MAILUO E6B OCR 123', (28, 112), cv2.FONT_HERSHEY_SIMPLEX, 2.2, (0,0,0), 4, cv2.LINE_AA)
    assert cv2.imwrite(sys.argv[2], page)
`,
      qrImage,
      ocrImage,
      String(build.qrcode),
      String(build.ocr),
    ]);
  const large = join(source, 'large.bin');
  const start = 2 ** 32 + 137;
  const marker = Buffer.from('E6-B large-offset range oracle');
  const handle = await open(large, 'wx');
  try {
    await handle.write(marker, 0, marker.length, start);
  } finally {
    await handle.close();
  }
  const known = Buffer.from('E6-B range: a known file in one FAT data sector');
  const sound = join(root, 'sound.E01'),
    damaged = join(root, 'damaged.E01');
  await writeFile(sound, syntheticFaultEwf(known, false));
  await writeFile(damaged, syntheticFaultEwf(known, true));
  const samples = [
    image,
    media,
    large,
    sound,
    damaged,
    ...(build.qrcode ? [qrImage] : []),
    ...(build.ocr ? [ocrImage] : []),
  ];
  const hashes = async () =>
    Object.fromEntries(
      await Promise.all(samples.map(async (path) => [basename(path), await sha256(path)] as const)),
    );
  const before = await hashes();
  const { id: caseId } = await call<CaseRecord>({
    operation: 'cases.create',
    name: 'E6-B synthetic',
  });
  const add = (path: string) =>
    call<EvidenceRecord>({ operation: 'evidence.addNative', caseId, path });
  const { id: evidenceId } = await add(source);
  const { id: imageId } = (await direct.request('images open', { path: source })) as { id: string };
  const file = (name: string) => findFile(app, evidenceId, name);
  async function implicitRange(offset: number, length: number, expected: Buffer) {
    const path = (await file(basename(large))).path;
    const [native, result] = await Promise.all([
      direct.request('files read', { imageId, nodeId: path, offset: BigInt(offset), length }),
      call<Preview>({
        operation: 'files.preview',
        evidenceId,
        path,
        offset: String(offset),
        length,
      }),
    ]);
    assert.deepEqual(result.raw, native);
    assert.equal(result.offset, String(offset));
    assert.equal(result.bytesRead, expected.length);
    assert.equal(result.hex, expected.toString('hex'));
    return { offset: result.offset, length, bytesRead: result.bytesRead };
  }
  checks['LC-050'] = {
    ranges: [
      await implicitRange(start - 2, 12, Buffer.concat([Buffer.alloc(2), marker.subarray(0, 10)])),
      await implicitRange(start + 4, 65536, marker.subarray(4)),
      await implicitRange(start + marker.length, 8, Buffer.alloc(0)),
    ],
    faults: await (async () => {
      const cases = [];
      for (const path of [sound, damaged]) {
        const sample = await add(path);
        const directImage = (await direct.request('images open', { path })) as { id: string };
        const node = await findFile(app, sample.id, 'known.txt');
        const request = {
          operation: 'files.preview',
          evidenceId: sample.id,
          path: node.path,
          offset: '2',
          length: 16,
        } as const;
        const args = { imageId: directImage.id, nodeId: node.path, offset: 2, length: 16 };
        if (path === sound) {
          const result = await call<Preview>(request);
          assert.deepEqual(result.raw, await direct.request('files read', args));
          assert.equal(result.hex, known.subarray(2, 18).toString('hex'));
          cases.push({ file: basename(path), bytesRead: result.bytesRead });
        } else {
          const error = await nativeFailure('files read', args);
          assert.equal(error.code, 'readFaultsDetected');
          assert.deepEqual(await refuse(request, error.code), error);
          cases.push({ file: basename(path), error });
        }
        await call({ operation: 'evidence.closeNative', evidenceId: sample.id });
      }
      return cases;
    })(),
  };
  assert.deepEqual(await call({ operation: 'files.recognitionBuild', evidenceId }), build);
  const wav = await file(basename(media));
  const directId = randomUUID();
  const directPath = (await direct.request('files media create', {
    imageId,
    nodeId: wav.path,
    ext: 'wav',
    taskId: directId,
  })) as string;
  const prepare = () =>
    call<NativeMediaLease>({
      operation: 'files.nativeMediaCreate',
      evidenceId,
      nodeId: wav.path,
      ext: 'wav',
    });
  const release = ({ leaseId }: NativeMediaLease) =>
    call({ operation: 'files.nativeMediaRelease', evidenceId, leaseId });
  const lease = await prepare();
  const second = await prepare();
  assert.notEqual(lease.leaseId, second.leaseId);
  assert.equal(second.path, lease.path, 'same native copy, separate leases');
  assert.match(
    relative(dataRoot, lease.path).split(sep).join('/'),
    /^\.lc-session-[^/]+\/lovelycarve-preview-cache\/[0-9a-f-]+\/[^/]+\.wav$/,
  );
  const original = await readFile(media);
  assert.equal(lease.size, String(original.length));
  assert.deepEqual(await readFile(lease.path), original);
  assert.deepEqual(await readFile(directPath), original);
  assert.equal(await sha256(lease.path), before[basename(media)]);
  assert.equal(await sha256(directPath), before[basename(media)]);
  checks['LC-051'] = { lease, sha256: before[basename(media)], byteEquality: true };
  assert.equal(await direct.request('files media release', { taskId: directId }), null);
  assert.equal(await direct.request('files media release', { taskId: directId }), null);
  await access(directPath); // Fixed CLI unpins but retains the cache entry.
  assert.equal(await release(lease), null);
  await access(second.path);
  assert.equal(await release(second), null);
  await absent(second.path);
  const releaseOp = { operation: 'files.nativeMediaRelease', evidenceId } as const;
  const repeated = await refuse({ ...releaseOp, leaseId: second.leaseId }, 'MEDIA_LEASE_NOT_FOUND');
  const unknown = await refuse({ ...releaseOp, leaseId: randomUUID() }, 'MEDIA_LEASE_NOT_FOUND');
  await refuse({ ...releaseOp, leaseId: '../x' }, 'INVALID_REQUEST');
  assert.equal(
    (
      await call<Preview>({
        operation: 'files.preview',
        evidenceId,
        path: wav.path,
        offset: '0',
        length: 4,
      })
    ).text,
    'RIFF',
  );

  for (const kind of ['qr', 'ocr'] as const) {
    const isQr = kind === 'qr',
      active = isQr ? build.qrcode : build.ocr;
    const path = (await file(basename(active ? (isQr ? qrImage : ocrImage) : image))).path;
    const request = isQr
      ? ({ operation: 'files.qrScan', evidenceId, nodeId: path, expectedCount: 1 } as const)
      : ({ operation: 'files.ocrScan', evidenceId, nodeId: path } as const);
    const cmd = isQr ? 'files qr-codes scan' : 'files ocr scan';
    const args = { imageId, nodeId: path, ...(isQr ? { expectedCount: 1 } : {}) };
    const key = isQr ? 'LC-111' : 'LC-112';
    if (active) {
      const reference = await direct.request(cmd, args);
      const actual = await call(request);
      assert.deepEqual(actual, reference);
      if (isQr)
        assert(qrScanResult.parse(actual).codes.some((hit) => hit.text === 'MAILUO-E6B-QR'));
      else
        assert.match(
          ocrScanResult
            .parse(actual)
            .regions.map((hit) => hit.text)
            .join(' '),
          /E6B.*123/i,
        );
      checks[key] = { feature: 'enabled', actual };
    } else {
      const error = await nativeFailure(cmd, args);
      assert.match(error.message, /未启用.*just build-full/);
      assert.deepEqual(await refuse(request, error.code), error);
      checks[key] = { feature: 'disabled', error };
    }
  }

  const old = await prepare();
  const rich = await call<TaskRecord & { previewId: string }>({
    operation: 'files.richPrepare',
    evidenceId,
    path: wav.path,
  });
  assert.equal((await waitFileTask(app, rich.id)).state, 'succeeded');
  assert.equal((await app.richAsset(rich.previewId, null, 'HEAD')).status, 200);
  await call({ operation: 'evidence.closeNative', evidenceId });
  await absent(old.path);
  assert.equal((await app.richAsset(rich.previewId, null, 'HEAD')).status, 404);
  await file(basename(media));
  const closing = await prepare();
  const task = await call<TaskRecord>({ operation: 'cases.close', caseId });
  assert.equal((await waitFileTask(app, task.id)).state, 'succeeded');
  await absent(closing.path);
  await call({ operation: 'cases.open', caseId });
  await file(basename(media));
  const exiting = await prepare();
  await app.close();
  await absent(exiting.path);
  assert(!(await readdir(dataRoot)).some((name) => name.startsWith('.lc-session-')));
  await direct.close();
  await absent(directPath);
  checks['LC-052'] = {
    directRetainsCopyUntilExit: true,
    finalReleaseDeletesImmediately: true,
    repeated,
    unknown,
    sessionReleaseRevokesNativeAndRich: true,
    caseClose: true,
    applicationClose: true,
  };
  const after = await hashes();
  assert.deepEqual(after, before);
  checks.sourceSha256 = { before, after };
  passed = true;
} catch (error) {
  failure = error instanceof Error ? error.stack : String(error);
  throw error;
} finally {
  await Promise.allSettled([direct.close(), app.close()]);
  await writeFile(
    join(root, 'result.json'),
    JSON.stringify({ passed, cliPath, checks, failure }, null, 2),
  );
}
