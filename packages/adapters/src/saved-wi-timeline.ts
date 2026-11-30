import { createHash } from 'node:crypto';
import { lstat, open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  wiDerivedAnalysis,
  wiOfflineAnalysisFile,
  wiOfflineBinding,
  wiOfflineBindingFile,
  type AcquisitionRecord,
  type WiDerivedAnalysis,
} from '@contracts';
import { invariant } from '@domain/errors';
import { parseLosslessJson } from '@domain/json';
import {
  checkedWorkerDirectory,
  sameWorkerFile,
  workerReadFlags,
} from './wininspect-worker-artifacts';
import { checkWin32ReparsePoints } from './wininspect-worker-reparse';

const check = process.platform === 'win32' ? checkWin32ReparsePoints : undefined;
const decode = (bytes: Buffer) =>
  parseLosslessJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes), true);

async function readArtifact(root: string, name: string, max: bigint) {
  const path = join(root, name);
  const before = await lstat(path, { bigint: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return undefined;
    throw e;
  });
  if (!before) return;
  invariant(
    before.isFile() && before.nlink === 1n && before.size <= max,
    'WI_OFFLINE_ARTIFACT',
    '保存的 W3 产物不是受支持的普通文件',
  );
  await check?.(root, [name]);
  const handle = await open(path, workerReadFlags);
  try {
    const identity = await handle.stat({ bigint: true });
    invariant(
      sameWorkerFile(identity, before) && identity.size === before.size && identity.nlink === 1n,
      'WI_OFFLINE_ARTIFACT',
      '保存的 W3 产物已替换',
    );
    const bytes = Buffer.alloc(Number(before.size));
    for (let at = 0; at < bytes.length; ) {
      const { bytesRead } = await handle.read(bytes, at, bytes.length - at, at);
      invariant(bytesRead > 0, 'WI_OFFLINE_ARTIFACT', '保存的 W3 产物读取不完整');
      at += bytesRead;
    }
    const after = await lstat(path, { bigint: true });
    invariant(
      sameWorkerFile(before, after) &&
        after.size === before.size &&
        after.mtimeNs === before.mtimeNs,
      'WI_OFFLINE_ARTIFACT',
      '保存的 W3 产物读取期间发生变化',
    );
    return bytes;
  } finally {
    await handle.close();
  }
}

/** A new W3 run is bound to an import. A legacy run can be attributed only to a unique digest. */
export async function savedWiTimelines(
  root: string,
  caseId: string,
  reports: readonly AcquisitionRecord[],
  onlyName?: string,
) {
  const runs: { name: string; reportId: string; sha256: string; analysis: WiDerivedAnalysis }[] =
    [];
  let unreadable = 0,
    ambiguous = 0;
  const local = new Map(reports.filter((r) => r.caseId === caseId).map((r) => [r.id, r]));
  if (local.size === 0) return { runs, unreadable, ambiguous };
  const byDigest = new Map<string, AcquisitionRecord[]>();
  for (const report of reports) {
    const match = byDigest.get(report.sha256);
    if (match) match.push(report);
    else byDigest.set(report.sha256, [report]);
  }
  const workspace = await checkedWorkerDirectory(root, check);
  const names = onlyName ? [onlyName] : (await readdir(root)).sort();
  for (const name of names) {
    if (!/^wi-offline-[a-z\d]{6}$/i.test(name)) continue;
    const dir = join(root, name);
    try {
      const parent = await checkedWorkerDirectory(dir, check);
      const bindingBytes = await readArtifact(dir, wiOfflineBindingFile, 4096n);
      const binding = bindingBytes ? wiOfflineBinding.parse(decode(bindingBytes)) : undefined;
      if (binding && (binding.caseId !== caseId || !local.has(binding.reportId))) continue;
      const bytes = await readArtifact(dir, wiOfflineAnalysisFile, 32n * 1024n * 1024n);
      if (!bytes && !binding) continue;
      invariant(
        bytes &&
          sameWorkerFile(parent, await checkedWorkerDirectory(dir, check)) &&
          sameWorkerFile(workspace, await checkedWorkerDirectory(root, check)),
        'WI_OFFLINE_ARTIFACT',
        '保存的 W3 运行已移除或目录已替换',
      );
      const analysis = wiDerivedAnalysis.parse(decode(bytes));
      const matches = byDigest.get(analysis.sourceReportSha256) ?? [];
      if (binding) {
        invariant(
          binding.sourceReportSha256 === analysis.sourceReportSha256 &&
            local.get(binding.reportId)?.sha256 === analysis.sourceReportSha256,
          'WI_OFFLINE_ARTIFACT',
          'W3 产物不匹配此报告',
        );
      } else {
        if (!matches.some((r) => r.caseId === caseId)) continue;
        if (matches.length !== 1) {
          ambiguous++;
          continue;
        }
      }
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      invariant(
        !binding || binding.artifactSha256 === sha256,
        'WI_OFFLINE_ARTIFACT',
        'W3 产物与保存时摘要不同',
      );
      runs.push({ name, reportId: binding?.reportId ?? matches[0].id, sha256, analysis });
    } catch {
      // An unreadable legacy artifact cannot be assigned to a particular report.
      unreadable++;
    }
  }
  return { runs, unreadable, ambiguous };
}
