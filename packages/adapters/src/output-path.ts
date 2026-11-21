import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep, win32 } from 'node:path';
import type { EvidenceRecord } from '@contracts';
import { invariant } from '@domain/errors';

/** Same output boundary for individual files, batch folders and manifests. */
export async function checkedOutputPath(destination: string, sources: EvidenceRecord[]) {
  invariant(isAbsolute(destination), 'UNSAFE_PATH', '导出目标需要绝对路径');
  invariant(
    process.platform !== 'win32' ||
      (!/^\\\\[.?]\\/.test(destination) &&
        !destination.slice(win32.parse(destination).root.length).includes(':')),
    'UNSAFE_PATH',
    '导出目标需要普通文件路径，不接受设备路径或备用数据流',
  );
  const target = join(await realpath(dirname(destination)), basename(destination));
  for (const source of sources) {
    const root = await realpath(source.sourcePath).catch(() => source.sourcePath);
    const value = relative(root, target);
    invariant(
      !(value === '' || (!isAbsolute(value) && value !== '..' && !value.startsWith(`..${sep}`))),
      'EVIDENCE_WRITE',
      '导出目标不得位于登记的证据源内',
    );
  }
  return target;
}

/** Resolve the selected folder itself, including junctions, before native export. */
export async function checkedOutputDirectory(destination: string, sources: EvidenceRecord[]) {
  const target = dirname(await checkedOutputPath(join(destination, 'recovery-output'), sources));
  invariant((await stat(target)).isDirectory(), 'UNSAFE_PATH', '请选择已存在的导出目录');
  return target;
}
