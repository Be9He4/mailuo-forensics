import { lstat, mkdtemp, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, parse, relative, sep, win32 } from 'node:path';
import type { EvidenceRecord, NativeMountRequest } from '@contracts';
import type { MountPathPolicy, NativeEvidencePort } from '@domain/ports';
import { invariant } from '@domain/errors';

function within(root: string, path: string) {
  const child = relative(root, path);
  return !child || (child !== '..' && !child.startsWith('..' + sep) && !isAbsolute(child));
}

function localDirectory(path: string) {
  invariant(isAbsolute(path), 'MOUNT_PATH_UNSAFE', '请选择已存在的本地绝对路径');
  if (process.platform === 'win32') {
    invariant(
      /^[a-z]:[\\/]/i.test(path) && !path.slice(win32.parse(path).root.length).includes(':'),
      'MOUNT_PATH_UNSAFE',
      '不接受网络、设备路径或备用数据流',
    );
  }
}

async function ordinaryDirectory(path: string) {
  localDirectory(path);
  const stat = await lstat(path);
  invariant(
    stat.isDirectory() && !stat.isSymbolicLink(),
    'MOUNT_PATH_UNSAFE',
    '挂载点不得使用链接或联接',
  );
  const physical = await realpath(path);
  localDirectory(physical);
  return physical;
}

export class WindowsMountService {
  constructor(
    private readonly native: Pick<NativeEvidencePort, 'physicalDisks' | 'mounts'>,
    private readonly protectedRoots: readonly string[],
    private readonly sources: () => EvidenceRecord[],
  ) {}

  disks() {
    invariant(this.native.physicalDisks, 'UNSUPPORTED_OPERATION', '物理磁盘枚举接口不可用');
    return this.native.physicalDisks();
  }

  run(record: EvidenceRecord, request: NativeMountRequest) {
    invariant(
      record.kind === 'native' && !record.detachedAt && this.native.mounts,
      'UNSUPPORTED_OPERATION',
      '请先打开已登记的原生检材',
    );
    return this.native.mounts(record, request, this.paths);
  }

  private async outsideProtected(path: string) {
    for (const source of this.sources()) {
      const canonical = await realpath(source.sourcePath).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return source.sourcePath;
        throw error;
      });
      invariant(
        !within(source.sourcePath, path) && !within(canonical, path),
        'EVIDENCE_WRITE',
        '挂载点不得位于已登记证据源内',
      );
    }
    for (const root of this.protectedRoots) {
      invariant(
        !within(root, path) && !within(await realpath(root), path),
        'MOUNT_WORKSPACE_OVERLAP',
        '挂载点不得位于工作区、程序目录或应用配置目录内',
      );
    }
  }

  readonly paths: MountPathPolicy = {
    reserveRoot: async (root, name) => {
      invariant(
        !!name.trim() &&
          // oxlint-disable-next-line no-control-regex -- Match the exact forbidden control-byte range.
          !/[<>:"/\\|?*\x00-\x1f]/.test(name) &&
          !/^[ .]|[ .]$/.test(name) &&
          !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(name),
        'MOUNT_PATH_UNSAFE',
        '文件夹名称只能是普通目录名，不接受路径、设备名或首尾空格和点',
      );
      localDirectory(root);
      await this.outsideProtected(root);
      const physical = await ordinaryDirectory(root);
      await this.outsideProtected(physical);
      invariant(
        physical !== parse(physical).root,
        'MOUNT_PATH_UNSAFE',
        '请选专用目录，不要选整个磁盘根目录',
      );
      // Native can reuse existing image/name subdirectories. Give it a fresh
      // private namespace so pre-existing junctions and names cannot collide.
      const reserved = await mkdtemp(join(physical, 'mailuo-mount-'));
      await this.outsideProtected(await ordinaryDirectory(reserved));
      return reserved;
    },
    acceptFolder: async (root, folder) => {
      const physical = await ordinaryDirectory(folder);
      invariant(
        root !== physical && within(root, physical),
        'MOUNT_PATH_UNSAFE',
        '原生挂载点未落在本次专用目录内',
      );
      await this.outsideProtected(physical);
    },
    checkFolder: async (folder) => {
      const physical = await ordinaryDirectory(folder);
      invariant(relative(physical, folder) === '', 'MOUNT_PATH_UNSAFE', '挂载目录实际位置已变化');
      await this.outsideProtected(physical);
      invariant((await readdir(physical)).length === 0, 'MOUNT_PATH_NOT_EMPTY', '挂载目录必须为空');
    },
  };
}
