import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';

const partition = z.object({
  DiskNumber: z.number().int().nonnegative(),
  AccessPaths: z.array(z.string()).nullable(),
});
type Partition = z.infer<typeof partition>;
const exec = promisify(execFile);

export function partitionDisk(path: string, partitions: Partition[]): string | undefined {
  const source = win32.normalize(path).toLowerCase().replace(/\\?$/, '\\');
  let best = '';
  let disk: string | undefined;
  for (const { DiskNumber, AccessPaths } of partitions) {
    for (const access of AccessPaths ?? []) {
      if (!win32.isAbsolute(access)) continue;
      const mount = win32.normalize(access).toLowerCase().replace(/\\?$/, '\\');
      if (!source.startsWith(mount) || mount.length < best.length) continue;
      if (mount.length === best.length) {
        if (disk !== String(DiskNumber)) disk = undefined;
      } else {
        best = mount;
        disk = String(DiskNumber);
      }
    }
  }
  return disk;
}

export class SourceDiskAdapter {
  private partitions?: Promise<Partition[]>;
  private expires = 0;

  async identify(path: string): Promise<string | undefined> {
    if (process.platform !== 'win32') return undefined;
    const source = await realpath(path).catch(() => undefined);
    if (!source) return undefined;
    if (!this.partitions || this.expires <= Date.now()) {
      this.expires = Infinity;
      this.partitions = this.readPartitions().finally(() => {
        this.expires = Date.now() + 5_000;
      });
    }
    return partitionDisk(source, await this.partitions);
  }

  private async readPartitions(): Promise<Partition[]> {
    try {
      const powershell = join(
        process.env.SystemRoot ?? 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      );
      const { stdout } = await exec(
        powershell,
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '$ErrorActionPreference="Stop"; [Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json -Compress -Depth 3 -InputObject @(Get-Partition | Select-Object DiskNumber,AccessPaths)',
        ],
        { windowsHide: true, timeout: 5_000, encoding: 'utf8' },
      );
      return z.array(partition).parse(JSON.parse(stdout.replace(/^\uFEFF/, '')));
    } catch {
      return [];
    }
  }
}
