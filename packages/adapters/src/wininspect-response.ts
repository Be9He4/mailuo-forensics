import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { win32 } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  sourceU64,
  wiResponseConfirmedActionSchema,
  wiResponseHostSchema,
  wiWorkerRelativePathSchema,
  wiWorkerSha256Schema,
} from '@contracts';
import { invariant } from '@domain/errors';
import { checkWin32ReparsePoints } from './wininspect-worker-reparse';
import {
  verifyWinInspectWorkerArtifact,
  type WinInspectWorkerArtifact,
} from './wininspect-worker-probe';
import type { CheckReparsePoints } from './wininspect-worker-artifacts';

const descriptor = z.strictObject({
  protocol: z.literal('wininspect-response-json'),
  protocolVersion: z.literal('1.0.0'),
  upstreamCommit: z.literal('525087c48a96967705936ed2de3c736385e69931'),
  subsystem: z.literal('console'),
  platform: z.literal('win32'),
  confirmedActions: z.array(wiResponseConfirmedActionSchema),
  readActions: z.array(z.enum(['sha256', 'blockable-ip', 'quarantine-list'])),
});
const processExec = promisify(execFile);
type ResponseCommand = ['--describe'] | ['inspect'] | ['sha256', string] | ['blockable-ip', string];

export class WinInspectResponseAdapter {
  constructor(
    private readonly artifact: WinInspectWorkerArtifact,
    private readonly protectedRoots: () => readonly string[],
    private readonly checkPath: CheckReparsePoints = checkWin32ReparsePoints,
  ) {}

  private async invoke<T>(args: ResponseCommand, schema: z.ZodType<T>): Promise<T> {
    await this.checkPath(win32.dirname(this.artifact.path), [win32.basename(this.artifact.path)]);
    await verifyWinInspectWorkerArtifact(this.artifact);
    const { stdout } = await processExec(this.artifact.path, args, {
      encoding: 'buffer',
      maxBuffer: 64 * 1024,
      timeout: 15000,
      windowsHide: true,
      shell: false,
    });
    const line = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
      .decode(stdout)
      .replace(/\r?\n$/, '');
    invariant(
      line.length && !/[\r\n]/.test(line),
      'WI_RESPONSE_PROTOCOL',
      '处置程序应返回单行 JSON。',
    );
    return schema.parse(JSON.parse(line));
  }

  describe() {
    return this.invoke(['--describe'], descriptor);
  }

  async inspect() {
    const host = await this.invoke(['inspect'], wiResponseHostSchema);
    invariant(
      host.executableSha256 === this.artifact.sha256,
      'WI_RESPONSE_ARTIFACT',
      '运行中的处置程序摘要与锁定产物不一致。',
    );
    return host;
  }

  blockableIp(ip: string) {
    invariant(ip.length <= 128 && !ip.includes('\0'), 'INVALID_REQUEST', '无效的 IP 文本。');
    return this.invoke(
      ['blockable-ip', ip],
      z.strictObject({
        blockable: z.boolean(),
        normalizedIp: z.ipv4().or(z.ipv6()).nullable(),
      }),
    );
  }

  async hashFile(file: string) {
    invariant(/^[a-z]:\\/i.test(file), 'WI_RESPONSE_PATH', '必须使用盘符绝对路径。');
    const root = win32.parse(file).root;
    const parts = file.slice(root.length).split('\\');
    invariant(
      parts.every(
        (part) => !part.includes('/') && wiWorkerRelativePathSchema.safeParse(part).success,
      ),
      'WI_RESPONSE_PATH',
      '目标包含不安全的路径组件。',
    );
    await this.checkPath(root, parts);
    const target = await realpath(file);
    invariant(!win32.relative(file, target), 'WI_RESPONSE_PATH', '目标经过重解析。');
    const stat = await lstat(target);
    invariant(stat.isFile() && stat.nlink === 1, 'WI_RESPONSE_PATH', '目标必须是单链接普通文件。');
    for (const root of this.protectedRoots()) {
      const protectedRoot = await realpath(root).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return root;
        throw error;
      });
      const relative = win32.relative(protectedRoot, target);
      invariant(
        relative &&
          (win32.isAbsolute(relative) || relative === '..' || relative.startsWith('..\\')),
        'WI_RESPONSE_PATH',
        '目标位于证据、工作区、程序或桌面配置保护范围内。',
      );
    }
    return this.invoke(
      ['sha256', target],
      z.strictObject({
        sha256: wiWorkerSha256Schema,
        sizeBytes: sourceU64,
        volumeSerial: sourceU64,
        fileId: sourceU64,
      }),
    );
  }
}
